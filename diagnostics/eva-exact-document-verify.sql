\set ON_ERROR_STOP on
begin read only;
do $$
begin
  if (select count(*) from private.eva_exact_document_rollback)<>2
    or (select count(*) from pg_index where indexrelid in ('eva_sync.eva_exact_invoice_number'::regclass,
      'eva_sync.eva_exact_credit_number'::regclass,'public.eva_exact_archive_number'::regclass,
      'eva_sync.eva_exact_payment_target'::regclass) and indisvalid)<>4
    or not has_function_privilege('authenticated','public.eva_find_documents(uuid,text,text)','execute')
    or not has_function_privilege('authenticated','public.eva_exact_document_detail(uuid,text,text,text,text)','execute')
    or has_function_privilege('anon','public.eva_find_documents(uuid,text,text)','execute')
    or has_function_privilege('anon','public.eva_exact_document_detail(uuid,text,text,text,text)','execute')
    or not exists (select from pg_trigger where tgrelid='public.billing_route_folders'::regclass
      and tgname='eva_check_route_additions' and tgenabled='O')
  then raise exception 'La búsqueda documental no coincide con el contrato'; end if;
end $$;
commit;
