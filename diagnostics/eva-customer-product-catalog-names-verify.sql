do $$
declare f regprocedure:='public.eva_customer_product_history(uuid,text,text,date,date,integer)'::regprocedure;
begin
  if not has_function_privilege('authenticated',f,'execute')
     or has_function_privilege('anon',f,'execute')
     or position('private.customer_quick_financial_access(c,k)' in pg_get_functiondef(f))=0
     or position('(i.company_id,i.item_id)=(c,l.item_id::text)' in pg_get_functiondef(f))=0 then
    raise exception 'Unexpected product history scope or item association';
  end if;
end $$;
