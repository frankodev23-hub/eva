\set ON_ERROR_STOP on
do $preflight$
begin
  if to_regprocedure('public.eva_customer_invoice_evidence_page(uuid,text,date,date,integer,text,jsonb)') is not null
     or to_regclass('private.eva_observed_aging_rollback') is not null
     or to_regprocedure('public.eva_commercial_matrix_filtered(uuid,text,text,integer,text,jsonb)') is not null then
    raise exception 'At least one EVA 2.0.1 migration is already installed';
  end if;
  if to_regprocedure('public.eva_customer_document_page(uuid,text,text,date,date,integer,text)') is null
     or to_regprocedure('private.eva_exact_document_rows(uuid,text,text)') is null
     or to_regprocedure('public.eva_financial_observations(uuid,text[])') is null
     or to_regprocedure('public.eva_commercial_matrix(uuid,text,text,integer,text)') is null then
    raise exception 'Required production projections are unavailable';
  end if;
end
$preflight$;
\ir ../supabase/migrations/20261216197000_eva_invoice_application_evidence.sql
\ir ../supabase/migrations/20261216198000_eva_observed_debt_aging.sql
\ir ../supabase/migrations/20261216199000_eva_matrix_combined_filters.sql
\ir eva-invoice-application-evidence-verify.sql
do $verify$
declare
  matrix regprocedure := 'public.eva_commercial_matrix_filtered(uuid,text,text,integer,text,jsonb)';
begin
  if not has_function_privilege('authenticated',matrix,'execute') or has_function_privilege('anon',matrix,'execute')
     or has_function_privilege('service_role',matrix,'execute')
     or has_function_privilege('authenticated','private.eva_invoice_document_filtered(uuid,text,text,date,date,integer,text,jsonb)','execute')
     or (select count(*) from private.eva_observed_aging_rollback)<>1
     or strpos(pg_get_functiondef('public.eva_financial_observations(uuid,text[])'::regprocedure),'age_bucket')=0 then
    raise exception 'Unexpected projection security or aging definition';
  end if;
end
$verify$;
