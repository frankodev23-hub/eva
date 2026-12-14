\set ON_ERROR_STOP on
begin read only;
do $$
begin
  if (select count(*) from private.eva_driver_account_links_rollback) <> 8 then
    raise exception 'Faltan definiciones originales para la reversión';
  end if;
  if has_table_privilege('authenticated','public.driver_route_assignments','INSERT,UPDATE,DELETE')
    or has_function_privilege('anon','public.eva_driver_link_directory(uuid)','EXECUTE')
    or has_function_privilege('authenticated','private.eva_change_driver_account(uuid,uuid,uuid,boolean)','EXECUTE')
    or not has_function_privilege('authenticated','public.eva_driver_link_directory(uuid)','EXECUTE')
    or not has_function_privilege('authenticated','public.eva_dispatch_set_unlocated_vehicle(uuid,date,text,text)','EXECUTE')
    or not has_function_privilege('authenticated','public.eva_update_employee_logistics(uuid,uuid,uuid,text,text,boolean,text[],uuid[],text[],uuid,boolean)','EXECUTE') then
    raise exception 'Permisos logísticos inesperados';
  end if;
  if exists(select from public.driver_route_assignments where resource_id is not null
    group by company_id,resource_id having count(*)>1) then
    raise exception 'Se detectaron vinculaciones duplicadas';
  end if;
end $$;
commit;
