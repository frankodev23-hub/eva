begin;
drop function if exists public.eva_document_print_with_profile(uuid,text,text,text,text);
drop function if exists public.eva_save_company_document_profile(uuid,jsonb,text,timestamptz);
drop function if exists public.eva_company_document_profile(uuid);
-- Keep stored profiles private so a rollback does not delete company records.
notify pgrst,'reload schema';
commit;
