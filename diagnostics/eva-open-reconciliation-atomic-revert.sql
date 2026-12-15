-- Preserve protected_documents as historical evidence.
begin;
drop function if exists public.eva_open_cert_publish_reconciled(uuid,uuid,uuid,jsonb,jsonb);
notify pgrst,'reload schema';
commit;
