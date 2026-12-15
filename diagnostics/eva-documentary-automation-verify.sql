select has_function_privilege('authenticated','public.eva_documentary_score_cycle(uuid,uuid,integer)','EXECUTE') authorized_entry,
       not has_function_privilege('anon','public.eva_documentary_score_cycle(uuid,uuid,integer)','EXECUTE') anon_denied,
       not has_function_privilege('anon','public.eva_documentary_reject(uuid,uuid,uuid,jsonb)','EXECUTE') reject_anon_denied,
       not has_function_privilege('anon','public.eva_documentary_status(uuid)','EXECUTE') monitor_anon_denied;
