select has_function_privilege('authenticated','public.eva_open_cert_publish_reconciled(uuid,uuid,uuid,jsonb,jsonb)','EXECUTE') as authenticated_execute,
       not has_function_privilege('anon','public.eva_open_cert_publish_reconciled(uuid,uuid,uuid,jsonb,jsonb)','EXECUTE') as anon_denied;
