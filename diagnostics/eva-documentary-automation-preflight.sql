select to_regprocedure('public.eva_score_v2_step(uuid,uuid,integer)') is not null as score_engine,
       to_regprocedure('private.eva_documentary_absences_resolved(uuid,uuid,timestamp with time zone,jsonb,jsonb)') is not null as absence_gate,
       exists(select from information_schema.columns where table_schema='private'
         and table_name='eva_open_cert_attempts' and column_name='documentary_fingerprints') as fingerprints,
       exists(select from private.eva_intelligence_policies where
         (company_id,model,version)=('32a84624-e9e4-45da-af42-e9446f8f45a9','financial',2)
         and approved_at is null) as financial_draft;
