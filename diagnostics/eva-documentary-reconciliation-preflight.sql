select to_regprocedure('public.eva_open_cert_publish(uuid,uuid,uuid,jsonb)') is not null publisher_exists,
       to_regprocedure('private.eva_open_cert_rows(uuid,uuid)') is not null receipt_verifier_exists,
       to_regprocedure('eva_sync.document_excluded(uuid,text,text)') is not null exclusions_exist,
       exists(select from information_schema.columns where table_schema='private'
         and table_name='eva_open_cert_attempts' and column_name='protected_documents') protected_audit_exists;
