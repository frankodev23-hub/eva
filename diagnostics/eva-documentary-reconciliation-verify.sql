select has_function_privilege('authenticated','public.eva_open_cert_publish_documentary(uuid,uuid,uuid,jsonb,jsonb)','EXECUTE') as authenticated,
       not has_function_privilege('anon','public.eva_open_cert_publish_documentary(uuid,uuid,uuid,jsonb,jsonb)','EXECUTE') as anon_denied;
