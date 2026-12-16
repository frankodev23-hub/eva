begin;
drop function public.eva_customer_invoice_evidence_page(uuid,text,date,date,integer,text,jsonb);
drop function private.eva_invoice_document_filtered(uuid,text,text,date,date,integer,text,jsonb);
notify pgrst,'reload schema';
commit;
