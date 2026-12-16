begin;
set local lock_timeout='2s';

create table private.eva_driver_auto_link_rollback(signature text primary key, definition text not null);
alter table private.eva_driver_auto_link_rollback enable row level security;
revoke all on private.eva_driver_auto_link_rollback from public,anon,authenticated,service_role;
insert into private.eva_driver_auto_link_rollback
select sig,pg_get_functiondef(sig::regprocedure) from unnest(array[
  'public.eva_update_employee_logistics(uuid,uuid,uuid,text,text,boolean,text[],uuid[],text[],uuid,boolean)',
  'public.eva_logistics_picker(uuid)']) sig;

create function private.eva_provision_employee_driver(c uuid,u uuid,prior_location text)
returns void language plpgsql security definer set search_path='' as $$
declare m public.company_members%rowtype; territory text; ref text; resource uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(c::text||':logistics',0));
  select * into m from public.company_members where (company_id,user_id)=(c,u);
  if not found or not m.active or not private.eva_has_driver_role(c,u) then return; end if;
  if exists(select from public.driver_route_assignments where (company_id,user_id)=(c,u)) then return; end if;
  territory:=coalesce(nullif(btrim(m.customer_location),''),nullif(btrim(prior_location),''));
  if territory is null and cardinality(m.additional_locations)=1 then territory:=m.additional_locations[1]; end if;
  if territory is null then return; end if;
  if not exists(select from private.eva_employee_permissions(c,u) p where private.location_key(territory)=any(p.locations)) then return; end if;

  -- A new employee-owned resource cannot match an existing published route by ID or label.
  ref:='employee-'||u::text;
  select r.resource_id into resource from public.route_catalog r where (r.company_id,r.kind,r.label)=(c,'driver',ref);
  if not found then
    insert into public.route_catalog(company_id,kind,label,territory,display_name,resource_active)
    values(c,'driver',ref,territory,coalesce(nullif(split_part(m.email,'@',1),''),ref),true)
    returning resource_id into resource;
  end if;
  insert into public.driver_route_assignments(company_id,user_id,route_label,resource_id)
  values(c,u,ref,resource)
  on conflict(company_id,user_id) do nothing;
end
$$;
revoke all on function private.eva_provision_employee_driver(uuid,uuid,text) from public,anon,authenticated,service_role;

do $patch$
declare ddl text; anchor text;
begin
  select definition into strict ddl from private.eva_driver_auto_link_rollback where signature like 'public.eva_update_employee_logistics%';
  anchor:=$old$  if driver_resource is not null then
    perform private.eva_change_driver_account(target_company,driver_resource,employee,reassign);
  elsif old_resource is not null then
    perform private.eva_change_driver_account(target_company,old_resource,null,false);
  end if;$old$;
  ddl:=replace(ddl,chr(13),'');
  anchor:=replace(anchor,chr(13),'');
  if strpos(ddl,anchor)=0 then raise exception 'Expected employee driver update'; end if;
  execute replace(ddl,anchor,$new$  if not employee_active or not private.eva_has_driver_role(target_company,employee) then return; end if;
  if driver_resource is not null and driver_resource is distinct from old_resource then
    perform private.eva_change_driver_account(target_company,driver_resource,employee,reassign);
  elsif old_resource is null then
    perform private.eva_provision_employee_driver(target_company,employee,previous);
  end if;$new$);
  select definition into strict ddl from private.eva_driver_auto_link_rollback where signature='public.eva_logistics_picker(uuid)';
  anchor:='and r.resource_active and';
  if strpos(ddl,anchor)=0 then raise exception 'Expected active logistics picker'; end if;
  execute replace(ddl,anchor,$new$and r.resource_active
    and (r.kind<>'driver' or not exists(
      select from public.driver_route_assignments a
      where (a.company_id,a.resource_id)=(c,r.resource_id)) or exists(
      select from public.driver_route_assignments a join public.company_members m
       on (m.company_id,m.user_id)=(a.company_id,a.user_id)
      where (a.company_id,a.resource_id)=(c,r.resource_id) and m.active
        and private.eva_has_driver_role(c,a.user_id)))
    and$new$);
end
$patch$;

create function private.eva_auto_link_new_driver()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and not exists (
    select from public.company_invitations i where (i.company_id,i.email)=(new.company_id,lower(new.email)) and i.expires_at>now()
  ) then return new; end if;
  perform private.eva_provision_employee_driver(new.company_id,new.user_id,null);
  return new;
end
$$;
revoke all on function private.eva_auto_link_new_driver() from public,anon,authenticated,service_role;
create trigger zz_eva_auto_link_new_driver after insert or update of additional_locations on public.company_members
for each row execute function private.eva_auto_link_new_driver();
notify pgrst,'reload schema';
commit;
