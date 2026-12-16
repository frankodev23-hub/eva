do $$
declare f regprocedure := 'public.eva_customer_invoice_evidence_page(uuid,text,date,date,integer,text,jsonb)';
begin
  if not has_function_privilege('authenticated',f,'execute')
     or has_function_privilege('anon',f,'execute')
     or has_function_privilege('service_role',f,'execute')
  then raise exception 'Unexpected invoice evidence grants';
  end if;
end
$$;
