select (select count(*) from private.eva_documentary_resolution_backup)=3 as definitions_preserved,
       not has_function_privilege('authenticated','private.eva_confirmed_invoice_exclusion(uuid,text,timestamptz)','EXECUTE') as direct_access_denied,
       position('eva_documentary_absences_resolved' in pg_get_functiondef('public.eva_score_v2_step(uuid,uuid,integer)'::regprocedure))>0 as evaluator_uses_verified_resolution;
