\set ON_ERROR_STOP on
do $preflight$
begin
  if to_regclass('private.eva_inventory_capture_archive') is not null
    or to_regclass('eva_sync.publication_history') is null
    or not exists(select from eva_sync.sync_sources where source='inventory' and search_id=2877
       and key_fields=array['item_id','location_id'] and snapshot)
    or not exists(select from pg_trigger where tgrelid='eva_sync.publication_pilot'::regclass
       and not tgisinternal and tgenabled<>'D')
    or eva_compact.capacity()->>'state'='stop' then
    raise exception 'Inventory differential archive prerequisites are not met';
  end if;
end
$preflight$;
\ir ../supabase/migrations/20261216191000_eva_inventory_differential_archive.sql
do $verify$
begin
  if has_function_privilege('anon','public.eva_inventory_publish_complete(uuid,uuid,uuid,timestamptz,integer,text,jsonb)','EXECUTE')
    or not has_function_privilege('authenticated','public.eva_inventory_publish_complete(uuid,uuid,uuid,timestamptz,integer,text,jsonb)','EXECUTE')
    or has_table_privilege('authenticated','private.eva_inventory_capture_archive','SELECT')
    or has_table_privilege('authenticated','private.eva_inventory_payload_versions','SELECT')
    or exists(select from private.eva_inventory_capture_archive) then
    raise exception 'Inventory differential migration verification failed';
  end if;
end
$verify$;
select 'inventory_differential_verified' as result, clock_timestamp() as verified_at;
