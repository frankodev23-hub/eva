begin read only;
do $$
declare publisher text;
begin
  if not has_function_privilege('authenticated','public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])','execute')
     or has_function_privilege('anon','public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])','execute')
     or has_function_privilege('authenticated','eva_compact.refresh_sales_document_delta(uuid,date[],date[],bigint[])','execute')
     or has_function_privilege('authenticated','eva_compact.read_eva_compact_invoice_delta(uuid,date,date,bigint[])','execute')
  then raise exception 'Unexpected live publication permissions'; end if;
  select pg_get_functiondef('public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])'::regprocedure) into publisher;
  if strpos(publisher,'refresh_sales_document_delta')=0 or strpos(publisher,'eva_compact.sales_live_checkpoint')=0
    or strpos(publisher,'confirmation_dates')=0 or strpos(publisher,'statement_timeout')>0
  then raise exception 'Unexpected live publication contract'; end if;
end $$;
rollback;
