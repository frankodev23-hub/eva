\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
do $$
declare entry record;
begin
  for entry in select definition from private.eva_exact_document_rollback loop
    execute entry.definition;
  end loop;
end $$;
drop trigger eva_check_route_additions on public.billing_route_folders;
drop function private.eva_check_route_additions();
drop function public.eva_exact_document_detail(uuid,text,text,text,text),public.eva_find_documents(uuid,text,text);
drop function private.eva_exact_document_rows(uuid,text,text),private.eva_sync_document(text,text,jsonb);
drop index eva_sync.eva_exact_invoice_number,eva_sync.eva_exact_credit_number,public.eva_exact_archive_number,eva_sync.eva_exact_payment_target;
drop function private.eva_document_number(text);
drop table private.eva_exact_document_rollback;
commit;
