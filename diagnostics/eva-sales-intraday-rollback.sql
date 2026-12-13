\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
select pg_advisory_xact_lock(816203001);

-- Switch off new captures. Preserve changes that were validated and published.
revoke execute on function public.eva_sales_live_window(uuid),
  public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[]) from authenticated;

-- Before the first capture, the original loader can be restored in full.
-- After publication, keep closure compatibility until every live document has closed.
do $rollback$
declare
  original text;
begin
  if not exists(select from eva_compact.sales_live_checkpoint) then
    original := pg_get_functiondef('eva_compact.load_sales_details_closed_original(uuid,uuid,date,date)'::regprocedure);
    execute replace(original,'FUNCTION eva_compact.load_sales_details_closed_original(', 'FUNCTION eva_compact.load_sales_details(');
  end if;
end
$rollback$;
commit;
