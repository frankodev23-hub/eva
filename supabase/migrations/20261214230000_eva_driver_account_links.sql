begin;
set local lock_timeout='2s';

create table private.eva_driver_account_links_rollback(signature text primary key,definition text not null);
revoke all on private.eva_driver_account_links_rollback from public,anon,authenticated,service_role;
insert into private.eva_driver_account_links_rollback
select sig,pg_get_functiondef(sig::regprocedure) from unnest(array[
  'private.eva_driver_route_matches(uuid,date,text,text,text,uuid)',
  'public.eva_save_logistics_resource(uuid,uuid,text,text,text,boolean,text,uuid,uuid)',
  'public.eva_logistics_picker(uuid)','public.eva_logistics_catalog(uuid)',
  'private.set_team_driver(uuid,uuid,text)','public.eva_dispatch_assign(uuid,date,text,uuid,uuid)',
  'public.eva_dispatch_candidates(uuid,date)','public.eva_logistics_routes(uuid,date)'
]) sig;

create function private.eva_has_driver_role(c uuid,u uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.company_members m join public.company_roles r
    on r.company_id=m.company_id and (r.id=m.role_id or r.id=any(m.additional_role_ids))
    where (m.company_id,m.user_id)=(c,u) and private.role_assignment(r.name)='driver')
$$;

create function private.eva_unlocated_vehicle_visible(c uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from private.eva_employee_permissions(c,auth.uid()) p
    where p.access_level in ('owner','admin')
      or ((p.billing or private.eva_dispatch_member(c,auth.uid())) and cardinality(p.locations)>0))
$$;

create function public.eva_driver_link_directory(c uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  with access as (select 1 where private.is_location_admin(c)),
  accounts as (
    select m.user_id id,m.email,m.active,private.eva_has_driver_role(c,m.user_id) driver_role,
      array_remove(array_prepend(m.customer_location,m.additional_locations),null) locations,
      a.resource_id resource,a.route_label link_label
    from access cross join public.company_members m
    left join public.driver_route_assignments a on (a.company_id,a.user_id)=(m.company_id,m.user_id)
    where m.company_id=c and (private.eva_has_driver_role(c,m.user_id) or a.user_id is not null)
  )
  select jsonb_build_object(
    'accounts',coalesce((select jsonb_agg(a order by a.email) from accounts a),'[]'),
    'drivers',coalesce((select jsonb_agg(r order by r.name,r.id)
      from public.eva_logistics_catalog(c) r where r.kind='driver'),'[]')
  ) from access
$$;

create function private.eva_change_driver_account(c uuid,r uuid,u uuid,reassign boolean)
returns void language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare resource public.route_catalog%rowtype; claimant public.driver_route_assignments%rowtype;
  occupant public.driver_route_assignments%rowtype; old_link public.driver_route_assignments%rowtype;
begin
  if not private.is_location_admin(c) then raise exception 'Sin permiso para vincular conductores' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(c::text||':logistics',0));
  select * into strict resource from public.route_catalog x where (x.company_id,x.resource_id,x.kind)=(c,r,'driver') for update;
  if exists(select from public.route_catalog x where x.company_id=c and x.kind='driver'
    and x.resource_id<>r and private.location_key(x.label)=private.location_key(resource.label))
  then raise exception 'Referencia histórica ambigua. Revisa el catálogo de Conductores.'; end if;
  select a.* into occupant from public.driver_route_assignments a
    where a.company_id=c and (a.resource_id=r or (a.resource_id is null and a.route_label=resource.label)) for update;
  select a.* into claimant from public.driver_route_assignments a where (a.company_id,a.user_id)=(c,u) for update;
  if occupant.user_id is not distinct from u and (u is null or not resource.resource_active
    or not exists(select from private.eva_employee_permissions(c,u))) then return; end if;
  if u is not null then
    if not private.eva_has_driver_role(c,u) or not exists(select from private.eva_employee_permissions(c,u) p) then
      raise exception 'Selecciona un empleado activo con rol Conductor principal o adicional.';
    end if;
    if not resource.resource_active then raise exception 'Activa primero el conductor del catálogo.'; end if;
    if not exists(select from private.eva_employee_permissions(c,u) p where private.location_key(resource.territory)=any(p.locations)) then
      raise exception 'La cuenta necesita la locación %. Corrige sus locaciones en Equipo.',coalesce(resource.territory,'del conductor');
    end if;
  end if;
  if occupant.user_id is not distinct from u then return; end if;
  if u is not null and (occupant.user_id is not null or claimant.user_id is not null) and not coalesce(reassign,false) then
    raise exception 'La cuenta o el conductor ya están vinculados. Confirma la reasignación.';
  end if;
  if claimant.user_id is not null and claimant.resource_id is null then
    raise exception 'La vinculación anterior de la cuenta no identifica un conductor único.';
  end if;
  if exists(select from public.company_invitations i where i.company_id=c and i.driver_label=resource.label
    and i.expires_at>now()) then raise exception 'El conductor está reservado en una invitación vigente.'; end if;
  for old_link in select a.* from public.driver_route_assignments a where a.company_id=c
      and a.user_id in (occupant.user_id,claimant.user_id) loop
    -- Preserve the identity of published routes and historical sheets before changing the live link.
    update private.eva_route_dispatch d set resource_id=coalesce(d.resource_id,old_link.resource_id),
      driver_label=coalesce(d.driver_label,old_link.route_label)
    where (d.company_id,d.driver_id)=(c,old_link.user_id) and d.resource_id is null and d.driver_label is null;
    insert into private.eva_route_dispatch(company_id,day,sheet_id,driver_id,resource_id,driver_label)
    select c,f.route_day,f.sheet->>'id',old_link.user_id,old_link.resource_id,old_link.route_label
    from private.delivery_sheets f where f.company_id=c and f.route_day<(now() at time zone 'America/New_York')::date
      and f.sheet#>>'{header,driver}'=old_link.route_label and nullif(f.sheet->>'id','') is not null
    on conflict(company_id,day,sheet_id) do nothing;
    delete from public.driver_route_assignments a where (a.company_id,a.user_id)=(c,old_link.user_id);
  end loop;
  if u is not null then perform private.set_team_driver(c,u,resource.label); end if;
end $$;

create or replace function private.eva_driver_route_matches(c uuid,d date,s text,linked text,sheet_driver text,u uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select (d<(now() at time zone 'America/New_York')::date or (private.eva_driver_link_enabled(c,u,linked) and exists(
      select from public.driver_route_assignments l cross join private.eva_employee_permissions(c,u) p
      join public.route_catalog r on (r.company_id,r.resource_id)=(c,l.resource_id)
      where (l.company_id,l.user_id)=(c,u) and private.location_key(r.territory)=any(p.locations)
    )))
    and coalesce((select a.driver_id=u and (d<(now() at time zone 'America/New_York')::date or exists(
      select from public.driver_route_assignments l where (l.company_id,l.user_id)=(c,u)
        and case when a.resource_id is not null then l.resource_id=a.resource_id
          when a.driver_label is not null then l.route_label=a.driver_label else false end
    )) from private.eva_route_dispatch a where (a.company_id,a.day,a.sheet_id)=(c,d,s)),
      private.driver_sheet_matches(c,linked,sheet_driver))
$$;

-- Reuse the existing catalogue validation for creation and editing, with linking handled by the shared transaction.
do $$
declare ddl text; start_at integer; stop_at integer;
begin
  select definition into strict ddl from private.eva_driver_account_links_rollback
    where signature='public.eva_save_logistics_resource(uuid,uuid,text,text,text,boolean,text,uuid,uuid)';
  ddl:=replace(ddl,chr(13),'');
  ddl:=replace(ddl,'public.eva_save_logistics_resource(','public.eva_save_logistics_resource_edit(');
  ddl:=replace(ddl,'linked_employee uuid)','linked_employee uuid, reassign boolean)');
  ddl:=replace(ddl,'or location is null or length(location)>120','or (resource_kind=''driver'' and location is null) or length(location)>120');
  ddl:=replace(ddl,'private.location_key(r.territory)=private.location_key(location)))',
    'private.location_key(r.territory) is not distinct from private.location_key(location)))');
  ddl:=replace(ddl,'and private.location_key(r.territory)=private.location_key(location))',
    'and (location is null or private.location_key(r.territory)=private.location_key(location)))');
  start_at:=strpos(ddl,'  if resource_kind=''driver'' then');
  stop_at:=strpos(ddl,'  if resource is null then');
  if start_at=0 or stop_at<=start_at then raise exception 'Validación de catálogo inesperada'; end if;
  ddl:=substring(ddl for start_at-1)||$vehicle$
  if resource_kind='vehicle' and exists(select from public.route_catalog r
    where r.company_id=c and r.kind='vehicle' and r.resource_id is distinct from resource
      and private.location_key(r.label)=private.location_key(ref)
      and (location is null or nullif(btrim(r.territory),'') is null)) then
    raise exception 'Ya existe un vehículo con esa referencia.';
  end if;
$vehicle$||substring(ddl from stop_at);
  start_at:=strpos(ddl,'  if resource_kind=''driver'' then');
  stop_at:=strpos(ddl,'  return resource;');
  if start_at=0 or stop_at<=start_at then raise exception 'Vinculación de catálogo inesperada'; end if;
  ddl:=substring(ddl for start_at-1)||$delegate$
  if resource_kind='driver' then perform private.eva_change_driver_account(c,resource,linked_employee,reassign); end if;
$delegate$||substring(ddl from stop_at);
  execute ddl;
end $$;

create or replace function public.eva_save_logistics_resource(c uuid,resource uuid,resource_kind text,resource_name text,
  location text,enabled boolean,vehicle_plate text,customary_driver uuid,linked_employee uuid)
returns uuid language sql security definer set search_path='' as $$
  select public.eva_save_logistics_resource_edit(c,resource,resource_kind,resource_name,location,enabled,vehicle_plate,customary_driver,linked_employee,false)
$$;

create function public.eva_update_employee_logistics(target_company uuid,employee uuid,target_role uuid,
  target_location text,target_sales_rep text,employee_active boolean,extra_roles text[],additional_role_ids uuid[],
  additional_locations text[],driver_resource uuid,reassign boolean)
returns void language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare previous text; old_resource uuid; has_legacy boolean;
begin
  perform private.lock_company_management(target_company);
  perform pg_advisory_xact_lock(hashtextextended(target_company::text||':logistics',0));
  select m.customer_location into previous from public.company_members m where (m.company_id,m.user_id)=(target_company,employee);
  select a.resource_id,true into old_resource,has_legacy from public.driver_route_assignments a
    where (a.company_id,a.user_id)=(target_company,employee) for update;
  perform public.update_employee_with_locations(target_company,employee,target_role,target_location,target_sales_rep,
    employee_active,extra_roles,additional_role_ids,additional_locations);
  if private.eva_has_driver_role(target_company,employee) and nullif(btrim(target_location),'') is not null then
    update public.company_members m set customer_location=private.resolve_customer_location(target_company,target_location,previous)
    where (m.company_id,m.user_id)=(target_company,employee);
  end if;
  if has_legacy and old_resource is null then
    raise exception 'La vinculación anterior no identifica un conductor único. Revisa el catálogo antes de guardar.';
  end if;
  if driver_resource is not null then
    perform private.eva_change_driver_account(target_company,driver_resource,employee,reassign);
  elsif old_resource is not null then
    perform private.eva_change_driver_account(target_company,old_resource,null,false);
  end if;
end $$;

create function public.eva_dispatch_set_unlocated_vehicle(c uuid,d date,s text,vehicle text)
returns void language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare folder_id uuid; folder_sheets jsonb; sheet_index integer; current_sheet jsonb; vehicle_label text;
begin
  if not private.eva_dispatch_scope(c,'[]') then
    raise exception 'Ruta fuera de tu alcance.' using errcode='42501';
  end if;
  select f.id into strict folder_id from private.delivery_sheets f
    where (f.company_id,f.route_day,f.sheet->>'id')=(c,d,s);
  select f.sheets into strict folder_sheets from public.billing_route_folders f
    where (f.company_id,f.id,f.route_date)=(c,folder_id,d) for update;
  select (x.ordinality-1)::integer,x.sheet into strict sheet_index,current_sheet
    from jsonb_array_elements(folder_sheets) with ordinality x(sheet,ordinality) where x.sheet->>'id'=s;
  if not private.eva_dispatch_scope(c,folder_sheets) or not private.eva_dispatch_scope(c,jsonb_build_array(current_sheet))
    or jsonb_typeof(current_sheet->'header') is distinct from 'object' then
    raise exception 'Ruta fuera de tu alcance.' using errcode='42501';
  end if;
  select r.label into strict vehicle_label from public.route_catalog r
    where r.company_id=c and r.kind='vehicle' and r.resource_active and r.label=vehicle
      and nullif(btrim(r.territory),'') is null
      and private.eva_unlocated_vehicle_visible(c);
  update public.billing_route_folders f set
    sheets=jsonb_set(folder_sheets,array[sheet_index::text,'header','vehicle'],to_jsonb(vehicle_label)),updated_at=clock_timestamp()
    where (f.company_id,f.id)=(c,folder_id);
exception when no_data_found or too_many_rows then
  raise exception 'La ruta o el vehículo ya no están disponibles.' using errcode='42501';
end $$;

do $$
declare ddl text; patch record;
begin
  for patch in select * from (values
    ('public.eva_logistics_picker(uuid)','private.eva_logistics_location(c,r.territory)',
      '(private.eva_logistics_location(c,r.territory) or (r.kind=''vehicle'' and nullif(btrim(r.territory),'''') is null and private.eva_unlocated_vehicle_visible(c)))'),
    ('public.eva_logistics_catalog(uuid)','private.eva_logistics_location(c,r.territory)',
      '(private.eva_logistics_location(c,r.territory) or (r.kind=''vehicle'' and nullif(btrim(r.territory),'''') is null and private.eva_unlocated_vehicle_visible(c)))'),
    ('private.set_team_driver(uuid,uuid,text)','if label is null then',
      'perform pg_advisory_xact_lock(hashtextextended(target_company::text||'':logistics'',0)); if label is null then'),
    ('public.eva_dispatch_candidates(uuid,date)','a.driver_id, progress.stops',
      'a.driver_id,f.sheet#>>''{header,vehicle}'' vehicle,progress.stops'),
    ('public.eva_logistics_routes(uuid,date)','and x.label=f.sheet#>>''{header,vehicle}'' and private.eva_logistics_location(c,x.territory)',
      'and x.label=f.sheet#>>''{header,vehicle}'' and (private.eva_logistics_location(c,x.territory)
        or (nullif(btrim(x.territory),'''') is null and private.eva_unlocated_vehicle_visible(c)))'),
    ('public.eva_dispatch_assign(uuid,date,text,uuid,uuid)','if prior is distinct from driver then',
      'if prior is distinct from driver or exists(select from private.eva_route_dispatch published
        join public.driver_route_assignments a on (a.company_id,a.user_id)=(c,driver)
        where (published.company_id,published.day,published.sheet_id)=(c,d,s)
          and (published.resource_id,published.driver_label) is distinct from (a.resource_id,a.route_label)) then')
  ) p(signature,anchor,replacement) loop
    ddl:=pg_get_functiondef(patch.signature::regprocedure);
    if strpos(ddl,patch.anchor)=0 then raise exception 'Definición logística inesperada: %',patch.signature; end if;
    execute replace(ddl,patch.anchor,patch.replacement);
  end loop;
end $$;

revoke insert,update,delete on public.driver_route_assignments from authenticated;
revoke all on function private.eva_has_driver_role(uuid,uuid),private.eva_unlocated_vehicle_visible(uuid),
  private.eva_change_driver_account(uuid,uuid,uuid,boolean),public.eva_driver_link_directory(uuid),
  public.eva_save_logistics_resource_edit(uuid,uuid,text,text,text,boolean,text,uuid,uuid,boolean),
  public.eva_dispatch_set_unlocated_vehicle(uuid,date,text,text),
  public.eva_update_employee_logistics(uuid,uuid,uuid,text,text,boolean,text[],uuid[],text[],uuid,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.eva_driver_link_directory(uuid),
  public.eva_dispatch_set_unlocated_vehicle(uuid,date,text,text),
  public.eva_save_logistics_resource_edit(uuid,uuid,text,text,text,boolean,text,uuid,uuid,boolean),
  public.eva_update_employee_logistics(uuid,uuid,uuid,text,text,boolean,text[],uuid[],text[],uuid,boolean) to authenticated;
commit;
