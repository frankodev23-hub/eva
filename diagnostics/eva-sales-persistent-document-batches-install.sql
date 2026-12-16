\set ON_ERROR_STOP on
do $preflight$
begin
  if to_regclass('private.eva_sales_batch_jobs') is not null
    or strpos(pg_get_functiondef('eva_compact.encode_staged_sales(uuid,bigint)'::regprocedure),'decoded_headers AS MATERIALIZED')=0
    or strpos(pg_get_functiondef('public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])'::regprocedure),'corroborated as materialized')=0
    or eva_compact.capacity()->>'state'='stop' then
    raise exception 'Batch preparation prerequisites have not been met';
  end if;
end
$preflight$;
\ir ../supabase/migrations/20261216190000_eva_sales_persistent_document_batches.sql
do $verify$
begin
  if (select count(*) from private.eva_sales_batch_rollback)<>2
    or strpos(pg_get_functiondef('public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])'::regprocedure),'in (select m.doc from missing_keys m)')=0
    or strpos(pg_get_functiondef('eva_compact.apply_staged_sales(uuid,uuid,date,date,boolean,timestamptz,boolean)'::regprocedure),'private.eva_finish_sales_batch')=0
    or not has_function_privilege('authenticated','public.eva_sales_prepare_batch(uuid,uuid,uuid,bigint,integer)','execute')
    or has_function_privilege('anon','public.eva_sales_prepare_batch(uuid,uuid,uuid,bigint,integer)','execute')
    or has_table_privilege('authenticated','private.eva_sales_batch_lines','select') then
    raise exception 'Batch preparation installation verification failed';
  end if;
end
$verify$;
select 'persistent_sales_batches_verified' as result,clock_timestamp() as verified_at;
