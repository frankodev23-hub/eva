begin;
set local lock_timeout='2s';

create table private.eva_driver_operations_rollback (name text primary key, definition text not null);
revoke all on private.eva_driver_operations_rollback from public,anon,authenticated,service_role;
insert into private.eva_driver_operations_rollback
select signature,pg_get_functiondef(signature::regprocedure)
from unnest(array['public.driver_delivery_stops(uuid,date)','private.assigned_driver_customers(uuid,date)',
  'private.assigned_driver_stop_customer(uuid,date,text,text)','public.driver_route_dates(uuid,date,date)',
  'public.eva_delivery_detail(uuid,date,text)']) signature;
insert into private.eva_driver_operations_rollback
select polname,format('DROP POLICY %1$I ON public.billing_route_folders; CREATE POLICY %1$I ON public.billing_route_folders AS %2$s FOR %3$s TO %4$s%5$s%6$s',
  polname,case when polpermissive then 'PERMISSIVE' else 'RESTRICTIVE' end,
  case polcmd when 'r' then 'SELECT' when 'a' then 'INSERT' when 'w' then 'UPDATE' when 'd' then 'DELETE' else 'ALL' end,
  (select string_agg(case when role_id=0 then 'PUBLIC' else quote_ident(pg_get_userbyid(role_id)) end,',')
    from unnest(polroles) role_id),
  coalesce(' USING ('||pg_get_expr(polqual,polrelid)||')',''),
  coalesce(' WITH CHECK ('||pg_get_expr(polwithcheck,polrelid)||')',''))
from pg_policy where polrelid='public.billing_route_folders'::regclass
  and polname in ('billing_route_folders_read','billing_route_folders_insert','billing_route_folders_update','billing_route_folders_delete');

create table private.eva_route_dispatch (
  company_id uuid not null, day date not null, sheet_id text not null, driver_id uuid not null,
  primary key (company_id,day,sheet_id)
);
create table private.eva_route_activity (
  id bigint generated always as identity primary key, company_id uuid not null, day date not null,
  sheet_id text not null, row_key text, actor_id uuid, driver_id uuid, followup_id uuid,
  kind text not null, details jsonb not null, recorded_at timestamptz not null default clock_timestamp()
);
create index eva_route_activity_by_stop on private.eva_route_activity(company_id,day,sheet_id,row_key,id desc);
create unique index eva_route_activity_followup on private.eva_route_activity(followup_id) where followup_id is not null;
revoke all on private.eva_route_dispatch,private.eva_route_activity from public,anon,authenticated,service_role;

create function private.eva_dispatch_member(c uuid,u uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.company_members m join public.company_roles r
    on r.company_id=m.company_id and (r.id=m.role_id or r.id=any(m.additional_role_ids))
    where m.company_id=c and m.user_id=u and m.active
      and private.followup_name_key(r.name) in ('despacho','despachos','dispatch'))
$$;

create function private.eva_dispatch_scope(c uuid,sheets jsonb)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((select p.access_level in ('owner','admin') or (
    (p.billing or private.eva_dispatch_member(c,auth.uid())) and cardinality(p.locations)>0
    and not exists(
      select from jsonb_array_elements(sheets) sh
      cross join lateral jsonb_array_elements(coalesce(sh->'rows','[]')) stop
      where stop->>'kind' in ('INVOICE','CREDIT') and not exists(
        select from public.customers customer
        where customer.company_id=c and customer.location_key=any(p.locations)
          and customer.internal_id=case when stop->>'kind'='INVOICE' then
            (select i.payload->>'customer_id' from eva_sync.invoices i where i.company_id=c
              and i.internal_id=stop->>'invoiceId' and i.payload->>'document_number'=stop->>'document')
          else (select i.payload->>'customer_id' from eva_sync.credit_memos i where i.company_id=c
              and i.internal_id=stop->>'invoiceId' and i.payload->>'document_number'=stop->>'document') end
      )
    )) from private.eva_employee_permissions(c,auth.uid()) p),false)
$$;

revoke all on function private.eva_dispatch_member(uuid,uuid),private.eva_dispatch_scope(uuid,jsonb) from public,anon,authenticated;
grant execute on function private.eva_dispatch_scope(uuid,jsonb) to authenticated;

alter policy billing_route_folders_read on public.billing_route_folders using (private.eva_dispatch_scope(company_id,sheets));
alter policy billing_route_folders_insert on public.billing_route_folders with check (
  created_by=auth.uid() and private.billing_access(company_id) and private.eva_dispatch_scope(company_id,sheets));
alter policy billing_route_folders_update on public.billing_route_folders
  using (private.billing_access(company_id) and private.eva_dispatch_scope(company_id,sheets))
  with check (private.billing_access(company_id) and private.eva_dispatch_scope(company_id,sheets));
alter policy billing_route_folders_delete on public.billing_route_folders
  using (private.billing_access(company_id) and private.eva_dispatch_scope(company_id,sheets));

create function private.eva_driver_followup_recipients(c uuid, customer text)
returns table(user_id uuid, receives_calendar boolean, receives_sales boolean)
language sql stable security definer set search_path='' as $$
  select m.user_id,p.collections,s.seller
  from public.customers x join public.company_members m on m.company_id=x.company_id and m.active
  cross join lateral private.eva_employee_permissions(c,m.user_id) p
  cross join lateral (select p.sales_rep_key=x.sales_rep_key and exists(
    select from public.company_roles r where r.company_id=c and (r.id=m.role_id or r.id=any(m.additional_role_ids))
      and private.role_assignment(r.name)='sales'
  ) seller) s
  where (x.company_id,x.internal_id)=(c,customer) and (
    p.access_level in ('owner','admin') or (x.location_key=any(p.locations) and
      (p.collections or p.billing or private.eva_dispatch_member(c,m.user_id)
        or s.seller))
  )
$$;
create function private.eva_driver_notice_allowed(c uuid,f uuid,customer text,legacy_allowed boolean)
returns boolean language sql stable security definer set search_path='' as $$
  select case when exists(select from private.eva_route_activity a where (a.company_id,a.followup_id)=(c,f))
    then exists(select from private.eva_driver_followup_recipients(c,customer) r where r.user_id=auth.uid())
    else legacy_allowed end
$$;
revoke all on function private.eva_driver_followup_recipients(uuid,text),
  private.eva_driver_notice_allowed(uuid,uuid,text,boolean) from public,anon,authenticated,service_role;

do $$
declare patch record; ddl text;
begin
  for patch in select * from (values
    ('public.customer_notifications_inbox(uuid,boolean)','private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key)',
      'private.eva_driver_notice_allowed(f.company_id,f.id,f.internal_id,private.can_read_customer(c.company_id,c.location_key,c.sales_rep_key))'),
    ('public.complete_customer_notification(uuid,uuid)','private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key)',
      'private.eva_driver_notice_allowed(f.company_id,f.id,f.internal_id,private.can_read_customer(c.company_id,c.location_key,c.sales_rep_key))'),
    ('private.can_read_shared_followup(uuid)','private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key)',
      'private.eva_driver_notice_allowed(f.company_id,f.id,f.internal_id,private.can_read_customer(c.company_id,c.location_key,c.sales_rep_key))'),
    ('private.eva_notification_visible(uuid,uuid)','private.eva_employee_customer_access(target_company,f.internal_id,auth.uid())',
      'private.eva_driver_notice_allowed(f.company_id,f.id,f.internal_id,private.eva_employee_customer_access(target_company,f.internal_id,auth.uid()))'),
    ('public.record_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text)',
      'or payment in (''pending'',''unpaid'') then raise exception',
      'then raise exception'),
    ('public.record_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text)',
      'if content is not null or payment in (''pending'',''unpaid'') then',
      'if content is not null then')
  ) p(signature,anchor,replacement) loop
    ddl:=pg_get_functiondef(patch.signature::regprocedure);
    insert into private.eva_driver_operations_rollback values(patch.signature,ddl) on conflict do nothing;
    if strpos(ddl,patch.anchor)=0 then raise exception 'Definición de avisos inesperada: %',patch.signature; end if;
    execute replace(ddl,patch.anchor,patch.replacement);
  end loop;
  ddl:=pg_get_functiondef('public.record_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text)'::regprocedure);
  if strpos(ddl,'select note_id,target_company,m.user_id from public.company_members m')=0
    or strpos(ddl,'get diagnostics sent = row_count;')=0 then raise exception 'Distribución de entregas inesperada'; end if;
  ddl:=substring(ddl for strpos(ddl,'select note_id,target_company,m.user_id from public.company_members m')-1)
    || $routing$
      select note_id,target_company,r.user_id
      from private.eva_driver_followup_recipients(target_company,customer) r
      cross join lateral private.eva_employee_permissions(target_company,r.user_id) p
      where r.user_id<>auth.uid() and (
        (notify_seller and r.receives_sales) or (notify_collections and p.collections)
        or p.billing or p.access_level in ('owner','admin') or private.eva_dispatch_member(target_company,r.user_id)
      );
      insert into private.eva_route_activity(company_id,day,sheet_id,row_key,actor_id,driver_id,followup_id,kind,details)
        values(target_company,target_day,target_sheet,target_row,auth.uid(),auth.uid(),note_id,'delivery_notice','{}');
    $routing$ || substring(ddl from strpos(ddl,'get diagnostics sent = row_count;'));
  execute ddl;
end $$;
revoke execute on function public.record_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text) from public,anon,authenticated;

create function private.eva_driver_route_matches(c uuid,d date,s text,linked text,sheet_driver text,u uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((select a.driver_id=u from private.eva_route_dispatch a
    where (a.company_id,a.day,a.sheet_id)=(c,d,s)),private.driver_sheet_matches(c,linked,sheet_driver))
$$;
revoke all on function private.eva_driver_route_matches(uuid,date,text,text,text,uuid) from public,anon,authenticated;

-- Keep every existing driver reader and writer on the same authorization predicate.
do $patch$
declare f regprocedure; definition text; original text; replacement text;
begin
  select r.definition into strict definition from private.eva_driver_operations_rollback r
    where r.name='public.eva_delivery_detail(uuid,date,text)';
  original:='v.workspace=''driver'' and exists(select 1 from public.driver_delivery_stops';
  if strpos(definition,original)=0 then raise exception 'Unexpected delivery details RPC'; end if;
  execute replace(definition,original,'exists(select 1 from public.driver_delivery_stops');
  foreach f in array array['public.driver_delivery_stops(uuid,date)'::regprocedure,
    'private.assigned_driver_customers(uuid,date)'::regprocedure,
    'private.assigned_driver_stop_customer(uuid,date,text,text)'::regprocedure,
    'public.driver_route_dates(uuid,date,date)'::regprocedure] loop
    definition:=pg_get_functiondef(f);
    if f='public.driver_route_dates(uuid,date,date)'::regprocedure then
      original:='private.driver_sheet_matches(f.company_id,a.route_label,f.sheet#>>''{header,driver}'')';
      replacement:='private.eva_driver_route_matches(f.company_id,f.route_day,f.sheet->>''id'',a.route_label,f.sheet#>>''{header,driver}'',a.user_id)';
      definition:=replace(definition,'private.field_workspace(target_company)=''driver''',
        'exists(select from public.company_members m join public.company_roles r on r.company_id=m.company_id and (r.id=m.role_id or r.id=any(m.additional_role_ids)) where m.company_id=f.company_id and m.user_id=a.user_id and m.active and private.role_assignment(r.name)=''driver'')');
    else
      original:='private.driver_sheet_matches(a.company_id,a.route_label,sheet#>>''{header,driver}'')';
      replacement:='private.eva_driver_route_matches(a.company_id,f.route_day,sheet->>''id'',a.route_label,sheet#>>''{header,driver}'',a.user_id)';
    end if;
    if strpos(definition,original)=0 then raise exception 'Unexpected driver RPC %',f; end if;
    execute replace(definition,original,replacement);
  end loop;
end
$patch$;

create function public.eva_dispatch_candidates(c uuid,d date)
returns jsonb language sql stable security definer set search_path='' as $$
  with scope as (select 1 where private.eva_dispatch_scope(c,'[]')),
  routes as (
    select f.sheet->>'id' id,f.sheet#>>'{header,route}' label,a.driver_id, progress.stops,progress.recorded,
      progress.delivered,progress.partial,progress.failed
    from scope cross join private.delivery_sheets f
    left join private.eva_route_dispatch a on (a.company_id,a.day,a.sheet_id)=(f.company_id,f.route_day,f.sheet->>'id')
    cross join lateral (
      select count(*) stops,count(result.outcome) recorded,count(*) filter(where result.outcome='delivered') delivered,
        count(*) filter(where result.outcome='partial') partial,count(*) filter(where result.outcome='failed') failed
      from jsonb_array_elements(f.sheet->'rows') r
      left join lateral (
        select d.outcome from public.driver_delivery_results d
        where (d.company_id,d.delivery_day,d.sheet_id,d.row_key,d.invoice)=
          (f.company_id,f.route_day,f.sheet->>'id',r->>'key',r->>'document')
        order by d.updated_at desc,d.driver_id limit 1
      ) result on true
      where r->>'kind'='INVOICE'
    ) progress
    where f.company_id=c and f.route_day=d and private.eva_dispatch_scope(c,jsonb_build_array(f.sheet))
  ), drivers as (
    select a.user_id,a.route_label label
    from scope cross join public.driver_route_assignments a
    join public.company_members m on (m.company_id,m.user_id)=(a.company_id,a.user_id)
    where a.company_id=c and m.active and exists(select from public.company_roles r where r.company_id=c
      and (r.id=m.role_id or r.id=any(m.additional_role_ids)) and private.role_assignment(r.name)='driver')
  )
  select jsonb_build_object('routes',coalesce((select jsonb_agg(r order by r.label,r.id) from routes r),'[]'),
    'drivers',coalesce((select jsonb_agg(a order by a.label,a.user_id) from drivers a),'[]')) from scope
$$;

create function public.eva_dispatch_assign(c uuid,d date,s text,driver uuid,request_id uuid)
returns integer language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare sheet jsonb; folder uuid; prior uuid; result integer;
begin
  if not private.eva_dispatch_scope(c,'[]') then
    raise exception 'Ruta o conductor fuera de tu alcance.' using errcode='42501';
  end if;
  select f.id,f.sheet into folder,sheet from private.delivery_sheets f
    where (f.company_id,f.route_day,f.sheet->>'id')=(c,d,s);
  if folder is null or not private.eva_dispatch_scope(c,jsonb_build_array(sheet)) then
    raise exception 'Ruta o conductor fuera de tu alcance.' using errcode='42501';
  end if;
  perform 1 from public.billing_route_folders f where f.id=folder for update;
  select f.sheet into strict sheet from private.delivery_sheets f
    where (f.company_id,f.route_day,f.sheet->>'id')=(c,d,s);
  if not private.eva_dispatch_scope(c,jsonb_build_array(sheet)) or
    not exists(select from jsonb_array_elements(sheet->'rows') stop where stop->>'kind'='INVOICE') or
    not exists(select from public.driver_route_assignments a join public.company_members m using(company_id,user_id)
      where (a.company_id,a.user_id)=(c,driver) and m.active and exists(select from public.company_roles r
        where r.company_id=c and (r.id=m.role_id or r.id=any(m.additional_role_ids)) and private.role_assignment(r.name)='driver')) then
    raise exception 'Ruta o conductor fuera de tu alcance.' using errcode='42501';
  end if;
  result:=private.eva_claim_event(c,request_id,jsonb_build_array('route_assignment',d,s,driver));
  if result is not null then return result; end if;
  select a.driver_id into prior from private.eva_route_dispatch a where (a.company_id,a.day,a.sheet_id)=(c,d,s);
  if prior is distinct from driver then
    insert into private.eva_route_dispatch values(c,d,s,driver)
      on conflict(company_id,day,sheet_id) do update set driver_id=excluded.driver_id;
    insert into private.eva_route_activity(company_id,day,sheet_id,actor_id,driver_id,kind,details)
      values(c,d,s,auth.uid(),driver,'assigned',jsonb_build_object('previous_driver',prior));
  end if;
  return private.eva_finish_event(c,request_id,1);
end $$;

create function public.eva_driver_activity(c uuid,d date)
returns table(sheet_id text,row_key text,kind text,details jsonb,recorded_at timestamptz)
language sql stable security definer set search_path='' as $$
  select a.sheet_id,a.row_key,a.kind,a.details,a.recorded_at
  from private.eva_route_activity a
  where a.company_id=c and a.day=d and a.driver_id=auth.uid() and a.kind<>'delivery_notice'
    and exists(select from public.driver_delivery_stops(c,d) s where s.sheet_id=a.sheet_id and s.row_key=a.row_key)
  order by a.id desc limit 500
$$;

create function public.eva_driver_event(c uuid,d date,s text,r text,action text,notes text,due timestamptz,request_id uuid)
returns integer language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare stop record; customer text; note uuid; assignee uuid; activity_id bigint; sent integer:=0; saved integer; label text;
begin
  if action is null or action not in ('en_route','rescheduled','promise','issue','return') or length(coalesce(notes,''))>2000
    or (action in ('promise','rescheduled') and (due is null or due<=clock_timestamp()))
    or (action in ('issue','return') and nullif(btrim(notes),'') is null) then raise exception 'Datos del evento inválidos'; end if;
  perform 1 from public.billing_route_folders f where f.company_id=c and f.id in
    (select sh.id from private.delivery_sheets sh where sh.company_id=c and sh.route_day=d and sh.sheet->>'id'=s) for update;
  select * into stop from public.driver_delivery_stops(c,d) x where x.sheet_id=s and x.row_key=r;
  if not found then raise exception 'Parada fuera de tu ruta' using errcode='42501'; end if;
  saved:=private.eva_claim_event(c,request_id,jsonb_build_array('driver_event',d,s,r,action,notes,due));
  if saved is not null then return saved; end if;
  if action in ('en_route','rescheduled') and stop.outcome='delivered' then raise exception 'La entrega ya está registrada'; end if;
  customer:=(select x.customer_id from private.assigned_driver_stop_customer(c,d,s,r) x);
  if action='promise' and customer is null then raise exception 'Falta vincular un cliente único a esta parada'; end if;
  insert into private.eva_route_activity(company_id,day,sheet_id,row_key,actor_id,driver_id,kind,details)
    values(c,d,s,r,auth.uid(),auth.uid(),action,
      jsonb_build_object('customer_id',customer,'invoice',stop.invoice,'notes',notes,'due',due))
    returning id into activity_id;
  if customer is not null and action<>'en_route' then
    label:=case action when 'promise' then 'Promesa de pago' when 'rescheduled' then 'Entrega reprogramada'
      when 'return' then 'Devolución informada' else 'Incidencia de entrega' end;
    if due is not null then
      select r.user_id into assignee from private.eva_driver_followup_recipients(c,customer) r
      cross join lateral private.eva_employee_permissions(c,r.user_id) p
      where r.user_id<>auth.uid() and r.receives_calendar
      order by (p.access_level in ('owner','admin')),r.user_id limit 1;
    end if;
    insert into public.customer_followups(company_id,internal_id,body,shared_notification,kind,due_at,assignee_id)
      values(c,customer,concat_ws(' · ',label,stop.invoice,nullif(btrim(notes),'')),true,
        case when assignee is not null then 'activity' else 'note' end,
        case when assignee is not null then due end,assignee) returning id into note;
    update private.eva_route_activity set followup_id=note where id=activity_id;
    insert into public.customer_notifications(followup_id,company_id,recipient_id,due_at)
    select note,c,r.user_id,due from private.eva_driver_followup_recipients(c,customer) r
      where r.user_id<>auth.uid();
    get diagnostics sent=row_count;
  end if;
  return private.eva_finish_event(c,request_id,sent);
end $$;

create function private.eva_guard_delivery()
returns trigger language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
begin
  perform 1 from public.billing_route_folders f where f.company_id=new.company_id and f.id in (
    select sh.id from private.delivery_sheets sh where sh.company_id=new.company_id
      and sh.route_day=new.delivery_day and sh.sheet->>'id'=new.sheet_id
  ) for update;
  if new.driver_id is distinct from auth.uid() or not exists(
    select from public.driver_delivery_stops(new.company_id,new.delivery_day) s
    where (s.sheet_id,s.row_key)=(new.sheet_id,new.row_key)
  ) then raise exception 'Parada fuera de tu ruta' using errcode='42501'; end if;
  if exists(select from public.driver_delivery_results r
    where (r.company_id,r.delivery_day,r.sheet_id,r.row_key)=(new.company_id,new.delivery_day,new.sheet_id,new.row_key)
      and r.driver_id<>new.driver_id and (r.outcome='delivered' or coalesce(r.amount,0)>0)
  ) then raise exception 'La parada ya tiene una entrega o un cobro de otro conductor'; end if;
  return new;
end $$;
create trigger eva_guard_delivery before insert or update on public.driver_delivery_results
  for each row execute function private.eva_guard_delivery();

create function private.eva_audit_delivery()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and to_jsonb(old)-'updated_at' = to_jsonb(new)-'updated_at' then return new; end if;
  insert into private.eva_route_activity(company_id,day,sheet_id,row_key,actor_id,driver_id,kind,details)
  values(new.company_id,new.delivery_day,new.sheet_id,new.row_key,auth.uid(),new.driver_id,'delivery',
    jsonb_build_object('invoice',new.invoice,'outcome',new.outcome,'payment',new.payment,'amount',new.amount,
      'returned',new.returned,'complaint',new.complaint,'notes',new.notes,'receipt_name',new.receipt_name));
  return new;
end $$;
create trigger eva_audit_delivery after insert or update on public.driver_delivery_results
  for each row execute function private.eva_audit_delivery();
revoke all on function private.eva_guard_delivery(),private.eva_audit_delivery(),public.eva_dispatch_candidates(uuid,date),
  public.eva_dispatch_assign(uuid,date,text,uuid,uuid),public.eva_driver_activity(uuid,date),
  public.eva_driver_event(uuid,date,text,text,text,text,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.eva_dispatch_candidates(uuid,date),public.eva_dispatch_assign(uuid,date,text,uuid,uuid),
  public.eva_driver_activity(uuid,date),public.eva_driver_event(uuid,date,text,text,text,text,timestamptz,uuid) to authenticated;
commit;
