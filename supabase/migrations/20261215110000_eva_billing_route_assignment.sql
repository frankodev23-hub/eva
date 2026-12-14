begin;
set local lock_timeout='2s';

create table private.eva_billing_assignment_rollback(signature text primary key, definition text not null);
revoke all on private.eva_billing_assignment_rollback from public,anon,authenticated,service_role;
insert into private.eva_billing_assignment_rollback
select signature,pg_get_functiondef(signature::regprocedure)
from unnest(array['private.eva_sync_route_publication()','public.eva_logistics_routes(uuid,date)']) signature;

alter table private.eva_route_dispatch alter column driver_id drop not null;
alter table private.eva_route_dispatch add constraint eva_route_pending_resource
  check (driver_id is not null or resource_id is not null);

create table if not exists private.eva_route_notices(
  id bigint generated always as identity primary key,
  company_id uuid not null, recipient uuid not null, day date not null, sheet_id text not null,
  route text not null, stops integer not null, event text not null,
  created_at timestamptz not null default clock_timestamp(), read_at timestamptz
);
create index if not exists eva_route_notices_recipient_idx on private.eva_route_notices(company_id,recipient,id desc);
revoke all on private.eva_route_notices from public,anon,authenticated,service_role;

create function private.eva_route_documents_at(c uuid, sheet jsonb, allowed text[])
returns boolean language sql stable set search_path='' as $$
  select cardinality(allowed)>0 and not exists(
    select from jsonb_array_elements(sheet->'rows') stop
    where stop->>'kind' in ('INVOICE','CREDIT') and not exists(
      select from public.customers x where x.company_id=c and x.location_key=any(allowed)
        and x.internal_id=coalesce(
          case when stop->>'kind'='INVOICE' then
            (select i.payload->>'customer_id' from eva_sync.invoices i
             where (i.company_id,i.internal_id,i.payload->>'document_number')=(c,stop->>'invoiceId',stop->>'document'))
          else
            (select i.payload->>'customer_id' from eva_sync.credit_memos i
             where (i.company_id,i.internal_id,i.payload->>'document_number')=(c,stop->>'invoiceId',stop->>'document')) end,
          (select h.document->>'customerId' from public.eva_transaction_archive h
           where (h.company_id,h.kind,h.record_id,h.document->>'number')=(c,lower(stop->>'kind'),stop->>'invoiceId',stop->>'document')))
    )
  )
$$;

create function private.eva_queue_route_notice(c uuid,u uuid,d date,s jsonb,event_kind text)
returns void language sql set search_path='' as $$
  insert into private.eva_route_notices(company_id,recipient,day,sheet_id,route,stops,event)
  select c,u,d,s->>'id',left(coalesce(nullif(s#>>'{header,route}',''),'Ruta'),120),
    (select count(*)::integer from jsonb_array_elements(s->'rows') stop where stop->>'kind'='INVOICE'),event_kind
  where u is not null
$$;

create or replace function private.eva_sync_route_publication()
returns trigger language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare before_sheets jsonb:='[]'; after_sheets jsonb:='[]'; prior jsonb; revised jsonb;
  publication private.eva_route_dispatch%rowtype; resource public.route_catalog%rowtype;
  old_day date; new_day date; key text; c uuid; target_user uuid; target_locations text[];
  structural boolean; driver_changed boolean; complete boolean;
  business_day date:=(now() at time zone 'America/New_York')::date;
begin
  if tg_op<>'INSERT' then before_sheets:=old.sheets; c:=old.company_id; end if;
  if tg_op<>'DELETE' then after_sheets:=new.sheets; c:=new.company_id; end if;
  if tg_op='UPDATE' then
    if old.company_id is distinct from new.company_id then raise exception 'No se puede transferir la carpeta entre empresas.'; end if;
    if (old.sheets,old.route_date) is not distinct from (new.sheets,new.route_date) then return new; end if;
  end if;
  if exists(select from jsonb_array_elements(after_sheets) s group by s->>'id' having count(*)>1) then
    raise exception 'La carpeta tiene identificadores de hoja duplicados.';
  end if;
  for key in select value->>'id' from jsonb_array_elements(before_sheets)
    union select value->>'id' from jsonb_array_elements(after_sheets)
  loop
    if nullif(key,'') is null then continue; end if;
    select value into prior from jsonb_array_elements(before_sheets) where value->>'id'=key;
    select value into revised from jsonb_array_elements(after_sheets) where value->>'id'=key;
    old_day:=case when prior is not null then coalesce(old.route_date,private.legacy_route_date(prior#>>'{header,date}')) end;
    new_day:=case when revised is not null then coalesce(new.route_date,private.legacy_route_date(revised#>>'{header,date}')) end;
    if (prior,old_day) is not distinct from (revised,new_day) then continue; end if;
    select a.* into publication from private.eva_route_dispatch a
      where (a.company_id,a.day,a.sheet_id)=(c,old_day,key) for update;
    driver_changed:=(prior#>>'{header,driver}') is distinct from (revised#>>'{header,driver}');
    structural:=driver_changed or old_day is distinct from new_day or (prior->'rows') is distinct from (revised->'rows');
    if publication.sheet_id is not null and structural
      and (old_day<business_day or private.eva_route_has_operations(c,old_day,key)) then
      raise exception 'La ruta tiene historial o actividad. Conserva esta hoja y prepara otra para las paradas pendientes.';
    end if;
    complete:=coalesce(new_day>=business_day and nullif(revised#>>'{header,driver}','') is not null
      and exists(select from jsonb_array_elements(revised->'rows') stop where stop->>'kind'='INVOICE'
        and nullif(stop->>'key','') is not null and nullif(stop->>'invoiceId','') is not null),false);
    if not complete and publication.sheet_id is null then continue; end if;
    if private.eva_dispatch_scope(c,jsonb_build_array(prior,revised)) is not true then
      raise exception 'Hoja fuera de tu alcance operativo.' using errcode='42501';
    end if;
    if publication.sheet_id is not null and not structural then
      if old_day>=business_day then perform private.eva_queue_route_notice(c,publication.driver_id,old_day,revised,'updated'); end if;
      continue;
    end if;
    if not complete then
      perform private.eva_queue_route_notice(c,publication.driver_id,old_day,prior,'cancelled');
      delete from private.eva_route_dispatch a where (a.company_id,a.day,a.sheet_id)=(c,old_day,key);
      continue;
    end if;
    select r.* into strict resource from public.route_catalog r
    where r.company_id=c and r.kind='driver' and r.resource_active and (
      case when publication.resource_id is not null and not driver_changed then r.resource_id=publication.resource_id
        else r.label=revised#>>'{header,driver}' end);
    if not private.eva_route_documents_at(c,revised,array[private.location_key(resource.territory)]) then
      raise exception 'Los documentos deben corresponder a la locación del conductor.';
    end if;
    select a.user_id,p.locations into target_user,target_locations
    from public.driver_route_assignments a cross join lateral private.eva_employee_permissions(c,a.user_id) p
    where (a.company_id,a.resource_id)=(c,resource.resource_id)
      and private.eva_has_driver_role(c,a.user_id) and private.location_key(resource.territory)=any(p.locations);
    if target_user is not null and not private.eva_route_documents_at(c,revised,target_locations) then
      raise exception 'Las paradas quedan fuera de las locaciones de la cuenta.';
    end if;
    if publication.sheet_id is null then
      insert into private.eva_route_dispatch(company_id,day,sheet_id,driver_id,resource_id,driver_label)
        values(c,new_day,key,target_user,resource.resource_id,resource.label);
    else
      if publication.driver_id is distinct from target_user then
        perform private.eva_queue_route_notice(c,publication.driver_id,old_day,prior,'reassigned');
      end if;
      update private.eva_route_dispatch a set day=new_day,driver_id=target_user,resource_id=resource.resource_id,driver_label=resource.label
      where (a.company_id,a.day,a.sheet_id)=(c,old_day,key);
    end if;
    perform private.eva_queue_route_notice(c,target_user,new_day,revised,
      case when publication.sheet_id is null or publication.driver_id is distinct from target_user then 'assigned' else 'updated' end);
  end loop;
  if tg_op='DELETE' then return old; end if;
  return new;
exception when no_data_found or too_many_rows then
  raise exception 'Selecciona un conductor activo y único del catálogo.';
end $$;

drop trigger eva_sync_route_publication on public.billing_route_folders;
create trigger eva_sync_route_publication after insert or update or delete on public.billing_route_folders
for each row execute function private.eva_sync_route_publication();

create function private.eva_attach_pending_routes()
returns trigger language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare current_route record;
begin
  if new.resource_id is null or not private.eva_has_driver_role(new.company_id,new.user_id) then return new; end if;
  for current_route in select a.day,a.sheet_id,f.sheet
    from private.eva_route_dispatch a
    join private.delivery_sheets f on (f.company_id,f.route_day,f.sheet->>'id')=(a.company_id,a.day,a.sheet_id)
    join public.route_catalog r on (r.company_id,r.resource_id)=(a.company_id,a.resource_id)
    cross join lateral private.eva_employee_permissions(new.company_id,new.user_id) p
    where (a.company_id,a.resource_id)=(new.company_id,new.resource_id) and a.driver_id is distinct from new.user_id
      and a.day >= (now() at time zone 'America/New_York')::date
      and r.resource_active and private.location_key(r.territory)=any(p.locations)
      and private.eva_route_documents_at(a.company_id,f.sheet,p.locations)
      and not private.eva_route_has_operations(a.company_id,a.day,a.sheet_id)
    for update of a
  loop
    update private.eva_route_dispatch a set driver_id=new.user_id,driver_label=new.route_label
      where (a.company_id,a.day,a.sheet_id)=(new.company_id,current_route.day,current_route.sheet_id);
    perform private.eva_queue_route_notice(new.company_id,new.user_id,current_route.day,current_route.sheet,'assigned');
  end loop;
  return new;
end $$;
create trigger eva_attach_pending_routes after insert or update of resource_id on public.driver_route_assignments
for each row execute function private.eva_attach_pending_routes();

create function public.eva_route_notices(c uuid)
returns table(id bigint,day date,route text,stops integer,event text,created_at timestamptz,read_at timestamptz)
language sql stable security definer set search_path='' as $$
  select n.id,n.day,n.route,n.stops,n.event,n.created_at,n.read_at from private.eva_route_notices n
  where (n.company_id,n.recipient)=(c,auth.uid()) and private.eva_has_driver_role(c,auth.uid())
    and exists(select from private.eva_employee_permissions(c,auth.uid()))
  order by n.id desc limit 40
$$;

create function public.eva_read_route_notice(c uuid, notice_id bigint)
returns void language sql security definer set search_path='' as $$
  update private.eva_route_notices set read_at=coalesce(read_at,clock_timestamp())
  where (company_id,recipient,id)=(c,auth.uid(),notice_id) and private.eva_has_driver_role(c,auth.uid())
    and exists(select from private.eva_employee_permissions(c,auth.uid()))
$$;

revoke all on function private.eva_route_documents_at(uuid,jsonb,text[]),private.eva_queue_route_notice(uuid,uuid,date,jsonb,text),
  private.eva_attach_pending_routes(),public.eva_route_notices(uuid),public.eva_read_route_notice(uuid,bigint)
  from public,anon,authenticated,service_role;
grant execute on function public.eva_route_notices(uuid),public.eva_read_route_notice(uuid,bigint) to authenticated;

do $$
declare ddl text; prior text:='when assigned.driver_id is not null or nullif(f.sheet#>>''{header,driver}'','''') is not null then ''assigned''';
begin
  select definition into strict ddl from private.eva_billing_assignment_rollback where signature='public.eva_logistics_routes(uuid,date)';
  if strpos(ddl,prior)=0 then raise exception 'Definición inesperada de seguimiento operativo.'; end if;
  execute replace(ddl,prior,'when assigned.sheet_id is not null and assigned.driver_id is null then ''pending_account''
    when assigned.driver_id is not null then ''assigned''');
end $$;

create function public.eva_capture_status(c uuid)
returns table(source text,accepted_at timestamptz,validated_at timestamptz,run_status text,changes numeric,closed_through date)
language sql stable security definer set search_path='' as $$
  select x.source,p.published_at,validated.finished_at,recent.status,
    coalesce(p.result->>'changed_or_reversioned',p.result->>'changed')::numeric,h.last_closed_day
  from (values ('invoices'),('creditMemos'),('payments'),('paymentApplications'),('unappliedPayments'),
    ('customers'),('customerBalances'),('openInvoices'),('openCreditMemos')) x(source)
  left join eva_sync.publication_pilot p on (p.company_id,p.source)=(c,x.source)
  left join eva_sync.recovery_pilot h on (h.company_id,h.source)=(c,x.source)
  left join lateral (select r.status from eva_sync.sync_runs r where (r.company_id,r.source)=(c,x.source)
    order by r.started_at desc,r.id desc limit 1) recent on true
  left join lateral (select r.finished_at from eva_sync.sync_runs r where (r.company_id,r.source,r.status)=(c,x.source,'validated')
    order by r.started_at desc,r.id desc limit 1) validated on true
  where private.company_access(c) is not null
$$;

create table if not exists private.eva_sales_rep_contacts(
  company_id uuid not null, rep_id text not null, phone text, alternate_phone text, email text,
  primary key(company_id,rep_id)
);
revoke all on private.eva_sales_rep_contacts from public,anon,authenticated,service_role;

create function public.eva_save_rep_contact(c uuid, rep text, primary_phone text, secondary_phone text, contact_email text)
returns void language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
begin
  if private.is_location_admin(c) is not true or not exists(select from eva_sync.invoices i where i.company_id=c and i.payload->>'sales_rep_id'=rep) then
    raise exception 'Vendedor fuera de tu alcance.' using errcode='42501';
  end if;
  if length(coalesce(primary_phone,''))>40 or length(coalesce(secondary_phone,''))>40 or length(coalesce(contact_email,''))>254
    or (nullif(btrim(contact_email),'') is not null and btrim(contact_email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
  then raise exception 'Revisa los datos de contacto.'; end if;
  insert into private.eva_sales_rep_contacts values(c,rep,nullif(btrim(primary_phone),''),nullif(btrim(secondary_phone),''),nullif(btrim(contact_email),''))
  on conflict(company_id,rep_id) do update set phone=excluded.phone,alternate_phone=excluded.alternate_phone,email=excluded.email;
end $$;

create function public.eva_commercial_rep_directory(c uuid)
returns table(rep_id text,seller text,linked integer,customers integer,locations text[],delivery_routes jsonb,phone text,alternate_phone text,email text)
language sql stable security definer set search_path='' set statement_timeout='2s' as $$
  with access as (select 1 where private.is_location_admin(c)),
  reps as materialized (
    select distinct on (i.payload->>'sales_rep_id') i.payload->>'sales_rep_id' rep_id,
      i.payload->>'sales_rep' seller
    from access cross join eva_sync.invoices i where i.company_id=c
      and nullif(i.payload->>'sales_rep_id','') is not null and nullif(i.payload->>'sales_rep','') is not null
    order by i.payload->>'sales_rep_id',i.internal_id desc
  ), identity_counts as (
    select private.location_key(r.seller) seller_key,count(*) n from reps r group by 1
  ), portfolio as (
    select x.sales_rep_key,count(*)::integer customers,
      array_agg(distinct x.fields->>'Customer Location') filter(where x.fields->>'Customer Location' is not null) locations
    from access cross join public.customers x where x.company_id=c group by 1
  ), scheduled as (
    select i.payload->>'sales_rep_id' rep_id,f.route_day,f.sheet->>'id' sheet_id,
      f.sheet#>>'{header,route}' route,count(distinct stop->>'key') stops
    from access cross join private.delivery_sheets f
    cross join lateral jsonb_array_elements(f.sheet->'rows') stop
    join eva_sync.invoices i on (i.company_id,i.internal_id,i.payload->>'document_number')=(f.company_id,stop->>'invoiceId',stop->>'document')
    where f.company_id=c and stop->>'kind'='INVOICE'
      and f.route_day between (now() at time zone 'America/New_York')::date-14 and (now() at time zone 'America/New_York')::date+14
    group by 1,2,3,4
  ), arranged as (
    select s.rep_id,jsonb_agg(jsonb_build_object('day',s.route_day,'route',s.route,'stops',s.stops) order by s.route_day,s.sheet_id) routes
      from scheduled s group by s.rep_id
  )
  select r.rep_id,r.seller,
    (select count(*)::integer from public.company_members m where m.company_id=c and m.active and keys.n=1
      and private.location_key(m.sales_rep)=keys.seller_key),
    coalesce(p.customers,0),coalesce(p.locations,'{}'),coalesce(a.routes,'[]'),contact.phone,contact.alternate_phone,contact.email
  from reps r join identity_counts keys on keys.seller_key=private.location_key(r.seller)
  left join portfolio p on p.sales_rep_key=keys.seller_key and keys.n=1
  left join arranged a on a.rep_id=r.rep_id
  left join private.eva_sales_rep_contacts contact on (contact.company_id,contact.rep_id)=(c,r.rep_id)
  order by r.seller,r.rep_id
$$;

create function public.eva_driver_rep_contact(c uuid,d date,s text,r text)
returns table(seller text,phone text,alternate_phone text,email text)
language sql stable security definer set search_path='' as $$
  select coalesce(i.payload->>'sales_rep',legacy.seller),coalesce(contact.phone,legacy.phone),contact.alternate_phone,contact.email
  from public.driver_delivery_stops(c,d) access
  join private.delivery_sheets f on (f.company_id,f.route_day,f.sheet->>'id')=(c,d,s)
  join lateral jsonb_array_elements(f.sheet->'rows') stop on stop->>'key'=r
  left join eva_sync.invoices i on (i.company_id,i.internal_id,i.payload->>'document_number')=(c,stop->>'invoiceId',stop->>'document')
  left join private.eva_sales_rep_contacts contact on (contact.company_id,contact.rep_id)=(c,i.payload->>'sales_rep_id')
  left join lateral public.driver_stop_seller(c,d,s,r) legacy on true
  where (access.sheet_id,access.row_key)=(s,r)
$$;

revoke all on function public.eva_capture_status(uuid),public.eva_commercial_rep_directory(uuid),public.eva_save_rep_contact(uuid,text,text,text,text),
  public.eva_driver_rep_contact(uuid,date,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.eva_capture_status(uuid),public.eva_commercial_rep_directory(uuid),public.eva_save_rep_contact(uuid,text,text,text,text),
  public.eva_driver_rep_contact(uuid,date,text,text) to authenticated;
commit;
