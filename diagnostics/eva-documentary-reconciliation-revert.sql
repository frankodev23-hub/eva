-- Preserve the fingerprints and historical receipts.
begin;
drop function if exists public.eva_open_cert_publish_documentary(uuid,uuid,uuid,jsonb,jsonb);
notify pgrst,'reload schema';
commit;
