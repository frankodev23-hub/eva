select has_function_privilege('authenticated','public.eva_financial_observations(uuid,text[])','EXECUTE') as authenticated_execute,
       not has_function_privilege('anon','public.eva_financial_observations(uuid,text[])','EXECUTE') as anon_denied;
