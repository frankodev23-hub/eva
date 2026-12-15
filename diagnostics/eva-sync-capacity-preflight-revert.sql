begin;
set local lock_timeout = '2s';
drop function public.eva_sync_operations_status(uuid);
create or replace function public.eva_sales_live_window(target_company uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select eva_compact.sales_minute_plan(target_company,clock_timestamp())
$$;
notify pgrst,'reload schema';
commit;
