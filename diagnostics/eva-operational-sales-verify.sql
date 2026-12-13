\set ON_ERROR_STOP on
begin read only;
do $$
begin
  if (select count(*) from private.eva_operational_sales_rollback) <> 6
    or not has_function_privilege('authenticated','public.eva_sales_products(uuid,date,date,jsonb)','execute')
    or has_function_privilege('anon','public.eva_sales_products(uuid,date,date,jsonb)','execute')
    or not exists(select from pg_proc p where p.oid='eva_compact.eva_visible_invoice_rows(uuid,date,date,boolean,text)'::regprocedure
      and strpos(p.prosrc,'private.eva_sales_locations')>0)
    or not exists(select from pg_proc p where p.oid='eva_compact.kpi_personalized(uuid,date,date,date,date,jsonb,text)'::regprocedure
      and strpos(p.prosrc,'private.eva_sales_locations')>0)
  then raise exception 'La instalación de ventas operativas no coincide con el contrato'; end if;
end $$;
commit;
