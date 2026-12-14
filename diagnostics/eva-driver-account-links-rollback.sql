\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
do $$
declare saved record;
begin
  if exists(select from private.eva_route_dispatch d
    join public.driver_route_assignments a on (a.company_id,a.user_id)=(d.company_id,d.driver_id)
    where d.day>=(now() at time zone 'America/New_York')::date
      and ((d.resource_id is not null and a.resource_id is distinct from d.resource_id)
        or (d.resource_id is null and d.driver_label is not null and a.route_label is distinct from d.driver_label))) then
    raise exception 'Revisa y republica las rutas vigentes reasignadas antes de revertir';
  end if;
  for saved in select definition from private.eva_driver_account_links_rollback loop
    execute saved.definition;
  end loop;
end $$;
grant insert,update,delete on public.driver_route_assignments to authenticated;
drop function public.eva_update_employee_logistics(uuid,uuid,uuid,text,text,boolean,text[],uuid[],text[],uuid,boolean);
drop function public.eva_dispatch_set_unlocated_vehicle(uuid,date,text,text);
drop function public.eva_save_logistics_resource_edit(uuid,uuid,text,text,text,boolean,text,uuid,uuid,boolean);
drop function public.eva_driver_link_directory(uuid);
drop function private.eva_change_driver_account(uuid,uuid,uuid,boolean);
drop function private.eva_unlocated_vehicle_visible(uuid);
drop function private.eva_has_driver_role(uuid,uuid);
drop table private.eva_driver_account_links_rollback;
commit;
