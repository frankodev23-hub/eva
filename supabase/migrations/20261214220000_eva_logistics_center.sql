begin;
set local lock_timeout='2s';

alter table public.route_catalog
  add column resource_id uuid not null default gen_random_uuid(),
  add column display_name text,
  add column resource_active boolean not null default true,
  add column plate text,
  add column usual_driver_id uuid;
alter table public.route_catalog
  add constraint route_catalog_resource_id unique(company_id,resource_id),
  add constraint route_catalog_usual_driver_fk foreign key(company_id,usual_driver_id)
    references public.route_catalog(company_id,resource_id);
create unique index eva_logistics_unique_plate on public.route_catalog(company_id,upper(regexp_replace(plate,'[[:space:]-]+','','g')))
  where kind='vehicle' and plate is not null;
alter table public.driver_route_assignments add column resource_id uuid;
alter table public.driver_route_assignments add constraint driver_assignment_resource_fk
  foreign key(company_id,resource_id) references public.route_catalog(company_id,resource_id);
create unique index eva_driver_resource_one_link on public.driver_route_assignments(company_id,resource_id) where resource_id is not null;
update public.driver_route_assignments a set resource_id=(
  select c.resource_id from public.route_catalog c where (c.company_id,c.kind,c.label)=(a.company_id,'driver',a.route_label) limit 1
) where (select count(*) from public.route_catalog c where (c.company_id,c.kind,c.label)=(a.company_id,'driver',a.route_label))=1;
alter table private.eva_route_dispatch add column resource_id uuid,add column driver_label text;
alter table private.eva_route_dispatch add constraint eva_dispatch_resource_fk foreign key(company_id,resource_id)
  references public.route_catalog(company_id,resource_id);
update private.eva_route_dispatch d set resource_id=a.resource_id,driver_label=a.route_label
from public.driver_route_assignments a where (a.company_id,a.user_id)=(d.company_id,d.driver_id);

create function private.eva_logistics_location(c uuid,loc text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from private.eva_employee_permissions(c,auth.uid()) p
    where p.access_level in ('owner','admin')
      or ((p.billing or private.eva_dispatch_member(c,auth.uid())) and private.location_key(loc)=any(p.locations)))
$$;
revoke all on function private.eva_logistics_location(uuid,text) from public,anon,authenticated,service_role;

create function public.eva_logistics_catalog(c uuid)
returns table(id uuid,kind text,label text,name text,location text,active boolean,plate text,usual_driver uuid,employee uuid,ambiguous boolean)
language sql stable security definer set search_path='' as $$
  select r.resource_id,r.kind,r.label,coalesce(r.display_name,r.label),r.territory,r.resource_active,r.plate,r.usual_driver_id,
    case when private.is_location_admin(c) then link.user_id end,
    r.kind='driver' and exists(select from public.route_catalog other where other.company_id=c and other.kind='driver'
      and other.resource_id<>r.resource_id and private.location_key(other.label)=private.location_key(r.label))
  from public.route_catalog r
  left join public.driver_route_assignments link on r.kind='driver' and (link.company_id,link.resource_id)=(c,r.resource_id)
  where r.company_id=c and r.kind in ('driver','vehicle') and private.eva_logistics_location(c,r.territory)
  order by r.kind,coalesce(r.display_name,r.label),r.territory,r.resource_id
$$;

create function public.eva_logistics_picker(c uuid)
returns table(kind text,label text,territory text,display_name text)
language sql stable security definer set search_path='' as $$
  select r.kind,r.label,r.territory,r.label from public.list_route_catalog_by_territory(c) r where r.kind in ('route','seller')
  union all
  select r.kind,r.label,r.territory,coalesce(r.display_name,r.label)
  from public.route_catalog r where r.company_id=c and r.kind in ('driver','vehicle')
    and r.resource_active and private.eva_logistics_location(c,r.territory)
$$;

create function public.eva_save_logistics_resource(c uuid, resource uuid, resource_kind text, resource_name text,
  location text, enabled boolean, vehicle_plate text, customary_driver uuid, linked_employee uuid)
returns uuid language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare current_row public.route_catalog%rowtype; ref text; employee_locations text[]; previous_employee uuid;
begin
  resource_name:=btrim(resource_name);
  location:=nullif(btrim(location),'');
  vehicle_plate:=nullif(upper(btrim(vehicle_plate)),'');
  if resource_kind not in ('driver','vehicle') or resource_name is null or length(resource_name) not between 1 and 120
    or location is null or length(location)>120 or enabled is null or length(coalesce(vehicle_plate,''))>24
    or (resource_kind='driver' and (vehicle_plate is not null or customary_driver is not null))
    or (resource_kind='vehicle' and linked_employee is not null)
  then raise exception 'Datos de logística inválidos'; end if;
  if not private.eva_logistics_location(c,location) or not private.is_location_admin(c)
  then raise exception 'Sin permiso para administrar este registro' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(c::text||':logistics',0));
  if resource is not null then
    select * into current_row from public.route_catalog r
    where (r.company_id,r.resource_id,r.kind)=(c,resource,resource_kind) for update;
    if not found or not private.eva_logistics_location(c,current_row.territory) then
      raise exception 'Registro fuera de tu alcance' using errcode='42501';
    end if;
  end if;
  if exists(select from public.route_catalog r where r.company_id=c and r.kind=resource_kind
    and r.resource_id is distinct from resource and private.location_key(coalesce(r.display_name,r.label))=private.location_key(resource_name)
    and (resource_kind='driver' or private.location_key(r.territory)=private.location_key(location)))
  then raise exception 'Ya existe un registro con ese nombre'; end if;
  if customary_driver is not null and not exists(select from public.route_catalog r
    where (r.company_id,r.resource_id,r.kind)=(c,customary_driver,'driver') and r.resource_active
      and private.location_key(r.territory)=private.location_key(location))
  then raise exception 'El conductor habitual debe estar activo en la misma locación'; end if;
  ref:=coalesce(current_row.label,resource_name);
  if resource_kind='driver' then
    if exists(select from public.route_catalog r where r.company_id=c and r.kind='driver'
      and r.resource_id is distinct from resource and private.location_key(r.label)=private.location_key(ref))
    then raise exception 'La referencia histórica coincide con más de un conductor'; end if;
    select a.user_id into previous_employee from public.driver_route_assignments a
    where a.company_id=c and a.route_label=ref for update;
    if linked_employee is distinct from previous_employee and exists(select from public.company_invitations i
      where i.company_id=c and i.driver_label=ref and i.expires_at>now())
    then raise exception 'Este conductor está reservado en una invitación vigente'; end if;
    if linked_employee is not null and (linked_employee is distinct from previous_employee
      or private.location_key(location) is distinct from private.location_key(current_row.territory)) then
      select p.locations into employee_locations from private.eva_employee_permissions(c,linked_employee) p;
      if not coalesce(private.location_key(location)=any(employee_locations),false)
        or not exists(select from public.company_members m join public.company_roles r
          on r.company_id=m.company_id and (r.id=m.role_id or r.id=any(m.additional_role_ids))
          where (m.company_id,m.user_id)=(c,linked_employee) and m.active and private.role_assignment(r.name)='driver')
      then raise exception 'El empleado debe estar activo, tener el rol Conductor y contar con esta locación'; end if;
      if exists(select from public.driver_route_assignments a where (a.company_id,a.user_id)=(c,linked_employee)
        and a.route_label<>ref) then raise exception 'El empleado ya está vinculado a otro conductor'; end if;
    end if;
  end if;
  if resource is null then
    insert into public.route_catalog(company_id,kind,label,territory,display_name,resource_active,plate,usual_driver_id)
    values(c,resource_kind,ref,location,resource_name,enabled,vehicle_plate,customary_driver)
    returning resource_id into resource;
  else
    update public.route_catalog r set territory=location,display_name=resource_name,resource_active=enabled,
      plate=vehicle_plate,usual_driver_id=customary_driver where (r.company_id,r.resource_id)=(c,resource);
  end if;
  if resource_kind='driver' then
    if previous_employee is distinct from linked_employee and previous_employee is not null then
      insert into private.eva_route_dispatch(company_id,day,sheet_id,driver_id,resource_id,driver_label)
      select c,f.route_day,f.sheet->>'id',previous_employee,resource,ref from private.delivery_sheets f
      where f.company_id=c and f.route_day<(now() at time zone 'America/New_York')::date
        and f.sheet#>>'{header,driver}'=ref and nullif(f.sheet->>'id','') is not null
      on conflict(company_id,day,sheet_id) do nothing;
      delete from public.driver_route_assignments a where (a.company_id,a.user_id,a.route_label)=(c,previous_employee,ref);
    end if;
    if linked_employee is not null and linked_employee is distinct from previous_employee then
      perform private.set_team_driver(c,linked_employee,ref);
      update public.driver_route_assignments a set resource_id=resource where (a.company_id,a.user_id)=(c,linked_employee);
    end if;
  end if;
  return resource;
end $$;

create table private.eva_logistics_rollback(signature text primary key,definition text not null);
revoke all on private.eva_logistics_rollback from public,anon,authenticated,service_role;
insert into private.eva_logistics_rollback
select sig,pg_get_functiondef(sig::regprocedure)
from unnest(array['private.eva_driver_route_matches(uuid,date,text,text,text,uuid)',
  'public.eva_dispatch_assign(uuid,date,text,uuid,uuid)','public.eva_dispatch_candidates(uuid,date)',
  'private.set_team_driver(uuid,uuid,text)','public.edit_catalog_vehicle(uuid,text,text,text,text)']) sig;

create function private.eva_driver_link_enabled(c uuid,u uuid,legacy_label text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((select x.resource_active from public.driver_route_assignments a join public.route_catalog x
    on (x.company_id,x.resource_id)=(a.company_id,a.resource_id) where (a.company_id,a.user_id)=(c,u)),
    (select bool_or(x.resource_active) from public.route_catalog x where (x.company_id,x.kind,x.label)=(c,'driver',legacy_label)),true)
$$;
revoke all on function private.eva_driver_link_enabled(uuid,uuid,text) from public,anon,authenticated,service_role;

do $$
declare patch record; ddl text;
begin
  for patch in select * from (values
    ('private.eva_driver_route_matches(uuid,date,text,text,text,uuid)','select coalesce((select a.driver_id=u',
      'select (d<(now() at time zone ''America/New_York'')::date or private.eva_driver_link_enabled(c,u,linked)) and coalesce((select a.driver_id=u'),
    ('public.eva_dispatch_assign(uuid,date,text,uuid,uuid)','where (a.company_id,a.user_id)=(c,driver) and m.active',
      'where (a.company_id,a.user_id)=(c,driver) and m.active and private.eva_driver_link_enabled(c,driver,a.route_label)'),
    ('public.eva_dispatch_candidates(uuid,date)','where a.company_id=c and m.active and exists',
      'where a.company_id=c and m.active and private.eva_driver_link_enabled(c,a.user_id,a.route_label) and exists'),
    ('public.eva_dispatch_assign(uuid,date,text,uuid,uuid)','insert into private.eva_route_dispatch values(c,d,s,driver)',
      'insert into private.eva_route_dispatch(company_id,day,sheet_id,driver_id,resource_id,driver_label)
        select c,d,s,driver,a.resource_id,a.route_label from public.driver_route_assignments a where (a.company_id,a.user_id)=(c,driver)'),
    ('public.eva_dispatch_assign(uuid,date,text,uuid,uuid)','do update set driver_id=excluded.driver_id',
      'do update set driver_id=excluded.driver_id,resource_id=excluded.resource_id,driver_label=excluded.driver_label'),
    ('private.set_team_driver(uuid,uuid,text)','insert into public.driver_route_assignments(company_id,user_id,route_label) values(target_company,target_user,label)',
      'insert into public.driver_route_assignments(company_id,user_id,route_label,resource_id)
        values(target_company,target_user,label,(select c.resource_id from public.route_catalog c
          where c.company_id=target_company and c.kind=''driver'' and c.label=private.driver_catalog_label(target_company,requested)
            and (select count(*) from public.route_catalog x where x.company_id=target_company and x.kind=''driver''
              and x.label=private.driver_catalog_label(target_company,requested))=1))'),
    ('private.set_team_driver(uuid,uuid,text)','do update set route_label=excluded.route_label',
      'do update set route_label=excluded.route_label,resource_id=excluded.resource_id'),
    ('public.edit_catalog_vehicle(uuid,text,text,text,text)','set label=btrim(new_label)',
      'set display_name=btrim(new_label)')
  ) p(signature,anchor,replacement) loop
    ddl:=pg_get_functiondef(patch.signature::regprocedure);
    if strpos(ddl,patch.anchor)=0 then raise exception 'Definición logística inesperada: %',patch.signature; end if;
    execute replace(ddl,patch.anchor,patch.replacement);
  end loop;
end $$;

create function public.eva_logistics_routes(c uuid,d date)
returns table(sheet_id text,route text,vehicle text,driver text,driver_id uuid,locations text[],stops bigint,recorded bigint,
  delivered bigint,latest_activity timestamptz,incidents bigint,status text)
language sql stable security definer set search_path='' as $$
  select f.sheet->>'id',f.sheet#>>'{header,route}',coalesce(v.display_name,f.sheet#>>'{header,vehicle}'),
    coalesce(dr.display_name,assigned.driver_label,f.sheet#>>'{header,driver}'),assigned.driver_id,
    coalesce(progress.locations,'{}'),progress.stops,progress.recorded,progress.delivered, activity.latest,activity.incidents,
    case when progress.stops>0 and progress.recorded=progress.stops then 'completed'
      when activity.latest is not null and activity.work_started then 'in_progress'
      when assigned.driver_id is not null or nullif(f.sheet#>>'{header,driver}','') is not null then 'assigned' else 'draft' end
  from private.delivery_sheets f
  left join private.eva_route_dispatch assigned on (assigned.company_id,assigned.day,assigned.sheet_id)=(c,d,f.sheet->>'id')
  left join lateral (select min(coalesce(x.display_name,x.label)) display_name from public.route_catalog x where x.company_id=c and x.kind='driver'
    and private.eva_logistics_location(c,x.territory)
    and (x.resource_id=assigned.resource_id or (assigned.resource_id is null and x.label=coalesce(assigned.driver_label,f.sheet#>>'{header,driver}')))
    having count(distinct coalesce(x.display_name,x.label))=1) dr on true
  left join lateral (select min(coalesce(x.display_name,x.label)) display_name from public.route_catalog x where x.company_id=c and x.kind='vehicle'
    and x.label=f.sheet#>>'{header,vehicle}' and private.eva_logistics_location(c,x.territory)
    having count(distinct coalesce(x.display_name,x.label))=1) v on true
  cross join lateral (
    select count(*) stops,count(result.outcome) recorded,count(*) filter(where result.outcome='delivered') delivered,
      array_agg(distinct x.fields->>'Customer Location') filter(where x.fields->>'Customer Location' is not null) locations
    from jsonb_array_elements(f.sheet->'rows') stop
    left join eva_sync.invoices i on (i.company_id,i.internal_id)=(c,stop->>'invoiceId')
    left join public.eva_transaction_archive history on (history.company_id,history.kind,history.record_id)=(c,'invoice',stop->>'invoiceId')
    left join public.customers x on (x.company_id,x.internal_id)=(c,coalesce(i.payload->>'customer_id',history.document->>'customerId'))
    left join lateral (select r.outcome from public.driver_delivery_results r
      where (r.company_id,r.delivery_day,r.sheet_id,r.row_key)=(c,d,f.sheet->>'id',stop->>'key')
      order by r.updated_at desc,r.driver_id limit 1) result on true
    where stop->>'kind'='INVOICE'
  ) progress
  cross join lateral (
    select max(r.recorded_at) latest,coalesce(bool_or(r.row_key is not null),false) work_started,
      count(*) filter(where r.kind in ('issue','return','rescheduled')) incidents
    from private.eva_route_activity r where (r.company_id,r.day,r.sheet_id)=(c,d,f.sheet->>'id')
  ) activity
  where f.company_id=c and f.route_day=d and private.eva_dispatch_scope(c,jsonb_build_array(f.sheet))
  order by f.id,f.sheet_order
$$;

create function public.eva_logistics_stop_activity(c uuid,d date,s text)
returns table(row_key text,kind text,details jsonb,recorded_at timestamptz)
language sql stable security definer set search_path='' as $$
  select a.row_key,a.kind,a.details,a.recorded_at
  from private.eva_route_activity a
  where (a.company_id,a.day,a.sheet_id)=(c,d,s) and a.kind<>'delivery_notice'
    and exists(select from private.delivery_sheets f where f.company_id=c and f.route_day=d and f.sheet->>'id'=s
      and private.eva_dispatch_scope(c,jsonb_build_array(f.sheet)))
  order by a.id desc limit 150
$$;

create function public.eva_logistics_stops(c uuid,d date,s text)
returns table(sheet_id text,row_key text,route text,customer text,invoice text,outcome text,payment text,
  amount numeric,notes text,receipt_name text,driver_id uuid,delivery_day date)
language sql stable security definer set search_path='' as $$
  select s,stop->>'key',f.sheet#>>'{header,route}',stop->>'customer',stop->>'document',
    r.outcome,r.payment,r.amount,r.notes,r.receipt_name,r.driver_id,d
  from private.delivery_sheets f cross join lateral jsonb_array_elements(f.sheet->'rows') with ordinality x(stop,position)
  left join lateral (select result.* from public.driver_delivery_results result
    where (result.company_id,result.delivery_day,result.sheet_id,result.row_key,result.invoice)=(c,d,s,stop->>'key',stop->>'document')
    order by result.updated_at desc,result.driver_id limit 1) r on true
  where f.company_id=c and f.route_day=d and f.sheet->>'id'=s and stop->>'kind'='INVOICE'
    and private.eva_dispatch_scope(c,jsonb_build_array(f.sheet))
  order by x.position
$$;

create function public.eva_logistics_receipt(c uuid,d date,s text,row_id text)
returns table(content text,mime text,name text)
language sql stable security definer set search_path='' as $$
  select encode(result.receipt,'base64'),result.receipt_type,result.receipt_name
  from public.eva_logistics_stops(c,d,s) stop
  join public.driver_delivery_results result on
    (result.company_id,result.delivery_day,result.sheet_id,result.row_key,result.driver_id)=(c,d,s,stop.row_key,stop.driver_id)
  where stop.row_key=row_id and result.receipt is not null
$$;

create function public.eva_sync_publication_status(c uuid)
returns table(source text,published_at timestamptz,run_status text)
language sql stable security definer set search_path='' as $$
  select x.source,p.published_at,recent.status
  from (values ('invoices'),('creditMemos'),('payments'),('paymentApplications'),('unappliedPayments'),
    ('customers'),('customerBalances'),('openInvoices'),('openCreditMemos')) x(source)
  left join eva_sync.publication_pilot p on (p.company_id,p.source)=(c,x.source)
  left join lateral (select r.status from eva_sync.sync_runs r where (r.company_id,r.source)=(c,x.source)
    order by r.started_at desc,r.id desc limit 1) recent on true
  where private.company_access(c) is not null
$$;

create function public.eva_notification_metadata(c uuid,ids uuid[])
returns table(id uuid,read_at timestamptz,sender text,customer_id text)
language sql stable security definer set search_path='' as $$
  select f.id,n.read_at,coalesce(nullif(u.raw_user_meta_data->>'full_name',''),m.email),f.internal_id
  from public.customer_notifications n join public.customer_followups f on (f.company_id,f.id)=(n.company_id,n.followup_id)
  left join public.company_members m on (m.company_id,m.user_id)=(c,f.author_id)
  left join auth.users u on u.id=m.user_id
  where cardinality(ids)<=100 and n.company_id=c and n.recipient_id=auth.uid() and f.id=any(ids)
    and private.eva_notification_visible(c,f.id)
$$;

revoke all on function public.eva_logistics_catalog(uuid),public.eva_logistics_picker(uuid),
  public.eva_save_logistics_resource(uuid,uuid,text,text,text,boolean,text,uuid,uuid),public.eva_logistics_routes(uuid,date),
  public.eva_logistics_stop_activity(uuid,date,text),public.eva_logistics_stops(uuid,date,text),
  public.eva_logistics_receipt(uuid,date,text,text),public.eva_sync_publication_status(uuid),
  public.eva_notification_metadata(uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.eva_logistics_catalog(uuid),public.eva_logistics_picker(uuid),
  public.eva_save_logistics_resource(uuid,uuid,text,text,text,boolean,text,uuid,uuid),public.eva_logistics_routes(uuid,date),
  public.eva_logistics_stop_activity(uuid,date,text),public.eva_logistics_stops(uuid,date,text),
  public.eva_logistics_receipt(uuid,date,text,text),public.eva_sync_publication_status(uuid),
  public.eva_notification_metadata(uuid,uuid[]) to authenticated;
commit;
