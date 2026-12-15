do $$
declare target regprocedure:='public.eva_sales_page(uuid,date,date,jsonb,text,integer)'::regprocedure;
declare current_definition text:=pg_get_functiondef(target);
begin
  if position('eva_compact.eva_report_page_rows' in current_definition)=0
     or position('h.company_id=target_company' in current_definition)=0
     or position('h.customer_id::text' in current_definition)=0
     or position('order by r.ordinality' in current_definition)=0
     or not has_function_privilege('authenticated',target,'execute')
     or has_function_privilege('anon',target,'execute')
     or has_table_privilege('authenticated','private.eva_sales_page_customer_id_rollback','SELECT')
     or (select count(*) from private.eva_sales_page_customer_id_rollback)<>1 then
    raise exception 'Falló la verificación de firma, orden, alcance o permisos.';
  end if;
end $$;
