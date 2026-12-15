begin read only;
do $$
declare entry text; relation regclass;
begin
  foreach entry in array array['observations','manifests','assessments'] loop
    relation:=to_regclass('private.eva_open_invoice_'||entry);
    if relation is null or not exists(select from pg_class where oid=relation and relrowsecurity)
      or has_table_privilege('anon',relation,'select,insert,update,delete')
      or has_table_privilege('authenticated',relation,'select,insert,update,delete')
      or has_table_privilege('service_role',relation,'select,insert,update,delete')
      then raise exception 'Unexpected evidence privileges for %',entry; end if;
  end loop;
end $$;
rollback;
