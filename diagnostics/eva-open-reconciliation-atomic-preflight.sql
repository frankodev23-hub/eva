select to_regprocedure('public.eva_open_cert_publish(uuid,uuid,uuid,jsonb)') is not null as publisher_exists,
       to_regprocedure('public.eva_open_cert_submit(uuid,uuid,uuid,jsonb)') is not null as verifier_exists,
       to_regclass('private.eva_open_cert_attempts') is not null as evidence_exists;
