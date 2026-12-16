begin;
set local lock_timeout='2s';
drop trigger zz_eva_auto_link_new_driver on public.company_members;
do $restore$
declare ddl text;
begin
  for ddl in select definition from private.eva_driver_auto_link_rollback loop execute ddl; end loop;
end
$restore$;
drop function private.eva_auto_link_new_driver();
drop function private.eva_provision_employee_driver(uuid,uuid,text);
drop table private.eva_driver_auto_link_rollback;
notify pgrst,'reload schema';
commit;
