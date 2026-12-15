begin;

-- Owner-only maintenance. A complete second payload must remain available
-- and the same manifest must already have been committed by the live publisher.
create function eva_sync.retire_backed_sales_staging(c uuid, obsolete uuid, backup uuid, committed uuid)
returns integer language plpgsql security definer set search_path='' set lock_timeout='1s' set statement_timeout='8s' as $$
declare
  started timestamptz := clock_timestamp();
  expected bigint;
  removed integer;
begin
  if c is null or obsolete is null or backup is null or committed is null
    or obsolete=backup or obsolete=committed or backup=committed then return 0; end if;
  if not pg_try_advisory_xact_lock(816203001) then return 0; end if;
  if not pg_try_advisory_xact_lock(hashtextextended(c::text||':salesDetails',0)) then return 0; end if;
  if exists(select 1 from eva_sync.scheduler_pilot where company_id=c and expires_at>clock_timestamp()) then return 0; end if;

  select o.expected_rows into expected
  from eva_sync.sync_runs o
  join eva_sync.sync_runs b on (b.company_id,b.id)=(c,backup)
  join eva_sync.sync_runs p on (p.company_id,p.id)=(c,committed)
  join eva_sync.sync_jobs oj on (oj.company_id,oj.id)=(c,o.job_id)
  join eva_sync.sync_jobs bj on (bj.company_id,bj.id)=(c,b.job_id)
  join eva_sync.sync_jobs pj on (pj.company_id,pj.id)=(c,p.job_id)
  join eva_compact.sales_live_checkpoint cp on cp.company_id=c
  where (o.company_id,o.id)=(c,obsolete)
    and o.source='salesDetails' and b.source=o.source and p.source=o.source
    and o.status='validated' and b.status='validated' and p.status='validated'
    and oj.mode='modified' and bj.mode=oj.mode and pj.mode=oj.mode
    and (bj.date_from,bj.date_to)=(oj.date_from,oj.date_to)
    and (pj.date_from,pj.date_to)=(oj.date_from,oj.date_to)
    and o.finished_at<clock_timestamp()-interval '24 hours'
    and b.started_at>o.started_at and p.started_at>o.started_at
    and o.stage_manifest is not null and b.stage_manifest=o.stage_manifest and p.stage_manifest=o.stage_manifest
    and o.expected_rows between 1 and 29999 and o.received_rows=o.expected_rows
    and b.expected_rows=o.expected_rows and b.received_rows=o.expected_rows
    and p.expected_rows=o.expected_rows and p.received_rows=o.expected_rows
    and committed in (cp.run_id,cp.baseline_run,cp.priority_run)
    and obsolete is distinct from cp.run_id
    and obsolete is distinct from cp.baseline_run and obsolete is distinct from cp.priority_run
    and not exists(select 1 from eva_sync.sync_checkpoints x where (x.company_id,x.run_id)=(c,obsolete))
    and not exists(select 1 from eva_compact.sales_minute_profile x where (x.company_id,x.run_id)=(c,obsolete))
  for update of o,b,p;
  if not found then return 0; end if;

  -- The run manifest is supplied by the worker. Verify the batch digests that
  -- PostgreSQL computed when accepting the committed and backed-up payloads.
  if exists (
    select 1
    from (select batch_no,row_count,payload_sha256 from eva_sync.sync_batches where (company_id,run_id)=(c,backup)) b
    full join (select batch_no,row_count,payload_sha256 from eva_sync.sync_batches where (company_id,run_id)=(c,committed)) p
      using (batch_no)
    where (b.row_count,b.payload_sha256) is distinct from (p.row_count,p.payload_sha256)
  ) or expected is distinct from (
    select sum(b.row_count) from eva_sync.sync_batches b where (b.company_id,b.run_id)=(c,backup)
  ) or expected<>(select count(*) from eva_sync.staging_rows s where (s.company_id,s.run_id)=(c,backup))
    or exists(select 1
      from eva_sync.staging_rows o left join eva_sync.staging_rows b
        on (b.company_id,b.run_id,b.row_key)=(c,backup,o.row_key)
      where (o.company_id,o.run_id)=(c,obsolete) and o.payload is distinct from b.payload)
  then return 0; end if;

  with batch as (
    select row_key from eva_sync.staging_rows
    where (company_id,run_id)=(c,obsolete)
    order by row_key limit 1000 for update skip locked
  )
  delete from eva_sync.staging_rows s using batch b
    where (s.company_id,s.run_id,s.row_key)=(c,obsolete,b.row_key);
  get diagnostics removed=row_count;
  if removed>0 then
    insert into eva_sync.maintenance_history
      (started_at,finished_at,duration_ms,status,candidates,removed_rows,details,errors,expired_records)
    values (started,clock_timestamp(),
      (extract(epoch from clock_timestamp()-started)*1000)::bigint,
      'completed',1,removed,jsonb_build_array(jsonb_build_object(
        'source','salesDetails','run_id',obsolete,'backup_run_id',backup,'committed_run_id',committed)),
      '[]'::jsonb,0);
  end if;
  return removed;
end
$$;

revoke all on function eva_sync.retire_backed_sales_staging(uuid,uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
commit;
