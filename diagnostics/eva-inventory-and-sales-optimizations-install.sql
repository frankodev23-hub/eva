\set ON_ERROR_STOP on
\ir ../supabase/migrations/20261216194000_eva_sales_verified_noop.sql
\ir ../supabase/migrations/20261216195000_eva_inventory_grouped_publication.sql
do $verify$
declare inventory constant regprocedure :=
  'public.eva_inventory_publish_complete(uuid,uuid,uuid,timestamptz,integer,text,jsonb)';
begin
  if (select count(*) from private.eva_sales_verified_noop_rollback)<>2
    or strpos(pg_get_functiondef('public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])'::regprocedure),'private.eva_sales_same_published_capture')=0
    or strpos(pg_get_functiondef(inventory),'pg_temp.ev_inventory_changes')=0
    or not exists(select from pg_proc where oid=inventory and proconfig@>array['statement_timeout=18s','work_mem=24MB'])
    or has_function_privilege('anon',inventory,'execute')
    or has_table_privilege('authenticated','private.eva_inventory_payload_versions','select') then
    raise exception 'Inventory or sales verification failed';
  end if;
end
$verify$;
