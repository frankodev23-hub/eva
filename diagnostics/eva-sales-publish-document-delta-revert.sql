begin;
set local lock_timeout='2s';
do $$
declare entry record;
begin
  if exists(select from eva_sync.scheduler_pilot where expires_at>clock_timestamp())
    or not pg_try_advisory_xact_lock(816203001) then raise exception 'No safe window to revert'; end if;
  for entry in select definition from private.eva_sales_publish_delta_rollback order by signature loop
    execute entry.definition;
  end loop;
end $$;
drop function eva_compact.refresh_sales_document_delta(uuid,date[],date[],bigint[]);
drop function eva_compact.read_eva_compact_invoice_delta(uuid,date,date,bigint[]);
drop table private.eva_sales_publish_delta_rollback;
notify pgrst,'reload schema';
commit;
