begin read only;
do $$
begin
  if (select count(*) from private.eva_seller_portfolio_scope_rollback)<>6
     or has_function_privilege('anon','public.eva_seller_customer_metrics(uuid,text[])','execute')
     or not has_function_privilege('authenticated','public.eva_seller_customer_metrics(uuid,text[])','execute')
     or exists(select from public.eva_seller_customer_metrics('00000000-0000-4000-8000-000000000000',array['1']))
     or position('c.location_key=any(v.locations)' in pg_get_functiondef('private.seller_portfolio(uuid)'::regprocedure))=0
     or position('location_key = any(p.locations)' in pg_get_functiondef('private.eva_employee_customer_keys(uuid,uuid,text,text)'::regprocedure))=0 then
    raise exception 'No se pudo verificar el alcance de vendedores';
  end if;
end $$;
rollback;
