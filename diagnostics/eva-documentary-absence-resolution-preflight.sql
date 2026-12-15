select to_regprocedure('public.eva_open_cert_publish_documentary(uuid,uuid,uuid,jsonb,jsonb)') is not null publisher,
       to_regprocedure('public.eva_score_v2_step(uuid,uuid,integer)') is not null evaluator,
       to_regprocedure('public.eva_financial_observations(uuid,text[])') is not null reader,
       to_regclass('eva_sync.document_exclusions') is not null exclusions;
