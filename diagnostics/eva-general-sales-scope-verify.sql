begin read only;
do $verify$
begin
 if (select count(*) from private.eva_general_sales_rollback
     where installed=pg_get_functiondef(signature::regprocedure))<>15 then
   raise exception 'Las firmas instaladas no coinciden con el respaldo de esta migración.';
 end if;
 if has_function_privilege('authenticated','private.general_sales_locations(uuid)','execute')
    or has_function_privilege('anon','public.eva_sales_products(uuid,date,date,jsonb)','execute')
    or not has_function_privilege('authenticated','public.eva_sales_products(uuid,date,date,jsonb)','execute') then
   raise exception 'Permisos de ejecución incorrectos.';
 end if;
 if exists (select from pg_class where oid in ('public.customers'::regclass,'public.company_members'::regclass) and not relrowsecurity) then
   raise exception 'RLS debe seguir activa.';
 end if;
 if private.general_sales_invoice('{"amount":12,"cost":4,"profit":8,"margin":50,"lines":[{"cost":3}]}'::jsonb)<>'{"amount":12}'::jsonb then
   raise exception 'La lista permitida de campos comerciales dejó pasar datos restringidos.';
 end if;
end $verify$;
rollback;
