do $$
declare
  executor name := 'eva_inventory_archive_executor';
begin
  if not exists(select from pg_roles where rolname=executor and not rolcanlogin
    and not rolsuper and not rolbypassrls and not rolcreaterole and not rolcreatedb)
    or has_schema_privilege(executor,'eva_sync','USAGE')
    or has_table_privilege(executor,'eva_sync.staging_rows','SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege(executor,'eva_archive.company_access','SELECT,INSERT,UPDATE,DELETE')
    or has_function_privilege(executor,'eva_archive.authorize(uuid)','EXECUTE')
    or not has_function_privilege(executor,'eva_archive.retire(uuid,uuid,text)','EXECUTE')
    or not has_function_privilege(executor,'eva_archive.export_rows(uuid,uuid)','EXECUTE')
    or exists(select from pg_proc p cross join lateral aclexplode(p.proacl) a
      where p.pronamespace='eva_archive'::regnamespace and a.grantee=0)
  then
    raise exception 'Unexpected inventory archive privileges';
  end if;
end $$;
