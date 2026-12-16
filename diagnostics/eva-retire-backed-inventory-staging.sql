-- Load only into the current administrative session. Archive lines are
-- lowercase UTF-8 hex of [batch_no, row_key, payload], sorted by row_key,
-- separated by LF and ending in LF. Keep the archive outside Supabase.
create or replace function pg_temp.eva_retire_inventory_backup(c uuid,r uuid,archive_sha text)
returns integer language plpgsql set search_path='' as $$
declare
  original eva_sync.sync_runs%rowtype;
  started timestamptz := clock_timestamp();
  actual bigint;
  actual_hash text;
  removed integer;
begin
  if archive_sha is null or archive_sha !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid archive checksum';
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended(c::text||':inventory',0)) then return 0; end if;
  select s.* into original from eva_sync.sync_runs s
  join eva_sync.sync_jobs j on (j.company_id,j.id)=(s.company_id,s.job_id)
  where (s.company_id,s.id)=(c,r) and s.source='inventory' and s.status='validated'
    and j.mode='all' and j.status='succeeded' and s.stage_manifest is not null
    and s.finished_at<clock_timestamp()-interval '60 minutes'
    and s.expected_rows between 1 and 30000 and s.received_rows=s.expected_rows
  for update of s;
  if not found then return 0; end if;

  if not exists(select from eva_sync.publication_history h
    where (h.company_id,h.run_id,h.source)=(c,r,'inventory'))
    or not exists(select from eva_sync.sync_reconciliation q where (q.company_id,q.run_id)=(c,r)
      and q.metric in ('incremental_load_rows','initial_load_rows') and q.status='matched'
      and q.expected=original.expected_rows and q.observed=original.expected_rows)
    or exists(select from eva_sync.sync_reconciliation q where (q.company_id,q.run_id)=(c,r)
      and q.status not in ('matched','not_applicable'))
    or exists(select from eva_sync.sync_checkpoints x where (x.company_id,x.run_id)=(c,r))
    or not exists(select from eva_sync.publication_pilot p
      join eva_sync.sync_runs n on (n.company_id,n.id)=(p.company_id,p.run_id)
      where (p.company_id,p.source)=(c,'inventory') and n.id<>r and n.started_at>original.started_at)
    or exists(select from eva_sync.sync_runs s where (s.company_id,s.source,s.status)=(c,'inventory','running'))
  then return 0; end if;

  -- Each original key must still be represented by identical inventory data,
  -- or by a later inventory row with an actual publication receipt.
  if exists(select from eva_sync.staging_rows s
    left join eva_sync.inventory i on (i.company_id,i.item_id,i.location_id)=(c,s.row_key->>0,s.row_key->>1)
    where (s.company_id,s.run_id)=(c,r) and (i.item_id is null
      or (i.payload is distinct from s.payload and not exists(
        select from eva_sync.sync_runs n
        join eva_sync.publication_history h on (h.company_id,h.run_id,h.source)=(n.company_id,n.id,n.source)
        where (n.company_id,n.id,n.source)=(c,i.run_id,'inventory') and n.started_at>original.started_at)))
  ) then return 0; end if;

  select count(*),encode(sha256(convert_to(string_agg(
    encode(convert_to(jsonb_build_array(s.batch_no,s.row_key,s.payload)::text,'UTF8'),'hex'),
    E'\n' order by s.row_key)||E'\n','UTF8')),'hex')
  into actual,actual_hash from eva_sync.staging_rows s where (s.company_id,s.run_id)=(c,r);
  if actual<>original.expected_rows or actual_hash is distinct from archive_sha then
    raise exception 'Archive does not match complete inventory staging';
  end if;

  delete from eva_sync.staging_rows s where (s.company_id,s.run_id)=(c,r);
  get diagnostics removed=row_count;
  if removed<>actual then raise exception 'Unexpected cleanup count'; end if;
  insert into eva_sync.maintenance_history
    (started_at,finished_at,duration_ms,status,candidates,removed_rows,details,errors,expired_records)
  select started,clock_timestamp(),(extract(epoch from clock_timestamp()-started)*1000)::bigint,
    'completed',1,least(4000,removed-n),jsonb_build_array(jsonb_build_object(
      'source','inventory','run_id',r,'archive_sha256',archive_sha,'archive_rows',removed,
      'audit_slice_offset',n)), '[]'::jsonb,0
  from generate_series(0,removed-1,4000) n;
  return removed;
end
$$;
