begin read only;
do $$
begin
 if has_function_privilege('anon','public.eva_customer_document_history(uuid,text,text,date,date,integer)','execute')
    or has_function_privilege('anon','public.eva_customer_product_history(uuid,text,text,date,date,integer)','execute')
    or position('result - array[' in pg_get_functiondef('public.eva_sales_products(uuid,date,date,jsonb)'::regprocedure))=0
    or exists(select from public.eva_customer_document_history('00000000-0000-4000-8000-000000000000','1','invoice',null,null,0))
    or exists(select from public.eva_customer_product_history('00000000-0000-4000-8000-000000000000','1','',null,null,0))
 then raise exception 'No se pudieron verificar los permisos del historial comercial'; end if;
end $$;
rollback;
