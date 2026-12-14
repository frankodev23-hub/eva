begin read only;
do $$
begin
  if (select count(*) from private.eva_sales_location_alias_rollback)<>7
    or private.eva_sales_location_keys('00000000-0000-4000-8000-000000000000',array[null,''])<>'{}'::text[]
    or has_function_privilege('authenticated','private.eva_sales_location_keys(uuid,text[])','execute')
    or position('eva_sales_location_keys' in pg_get_functiondef('private.eva_sales_locations(uuid)'::regprocedure))=0
  then raise exception 'No se pudo verificar el puente de locaciones comerciales'; end if;
end $$;
rollback;
