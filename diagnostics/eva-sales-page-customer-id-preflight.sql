do $$
declare target regprocedure:=to_regprocedure('public.eva_sales_page(uuid,date,date,jsonb,text,integer)');
begin
  if target is null
     or to_regprocedure('eva_compact.eva_report_page_rows(uuid,date,date,jsonb,text,integer)') is null
     or to_regclass('eva_compact.sales_details_header_pkey') is null
     or to_regclass('private.eva_sales_page_customer_id_rollback') is not null
     or position('eva_compact.eva_report_page_rows' in pg_get_functiondef(target))=0
     or position('sales_details_header' in pg_get_functiondef(target))>0
     or not has_function_privilege('authenticated',target,'execute')
     or has_function_privilege('anon',target,'execute') then
    raise exception 'La consulta publicada, su índice o sus permisos difieren de los previstos.';
  end if;
end $$;
