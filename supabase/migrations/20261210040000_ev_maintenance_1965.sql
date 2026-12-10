begin;
set local lock_timeout = '5s';

do $prerequisites$
declare
  job_count integer;
begin
  if current_setting('server_encoding') <> 'UTF8' or current_setting('client_encoding') <> 'UTF8' then
    raise exception 'EVA 1.9.65 requires UTF8 server and client encoding';
  end if;
  if to_regclass('eva_sync.publication_history') is null
    or to_regprocedure('eva_sync.ev_daily_maintenance()') is null
    or to_regprocedure('eva_sync.ev_staging_cleanup_candidates()') is null
    or to_regprocedure('public.ev_compact_history_queue_range(uuid,date,date)') is null
    or to_regprocedure('public.ev_compact_history_control_range(uuid,uuid,date,date,boolean)') is null
    or to_regprocedure('cron.alter_job(bigint,text,text,text,text,boolean)') is null then
    raise exception 'Install EVA 1.9.64 and its pg_cron job before EVA 1.9.65';
  end if;
  if (select count(*) from pg_constraint
      where conname = 'ev_retention_2025'
        and conrelid in ('eva_compact.historical_jobs'::regclass,
          'eva_compact.historical_blocks'::regclass, 'eva_compact.import_blocks'::regclass)) <> 3
    or not exists (select 1 from pg_trigger
      where tgrelid = 'eva_sync.sync_jobs'::regclass
        and tgname = 'ev_history_retention_guard' and tgenabled in ('O', 'A')) then
    raise exception 'The EVA 1.9.64 historical retention safeguards are required';
  end if;
  select count(*) into job_count from cron.job where jobname = 'eva-ev-daily-maintenance';
  if job_count <> 1 or not exists (
    select 1 from cron.job where jobname = 'eva-ev-daily-maintenance'
      and database = current_database()
      and regexp_replace(lower(command), '[[:space:];]', '', 'g') = 'selecteva_sync.ev_daily_maintenance()'
      and pg_has_role(username, 'MEMBER')
  ) then
    raise exception 'Expected exactly one accessible EVA cron job for this database';
  end if;
  if not pg_try_advisory_xact_lock(816203064) then
    raise exception 'EVA maintenance is running, retry between scheduled executions';
  end if;
end
$prerequisites$;

create table if not exists eva_sync.maintenance_history (
  id bigint generated always as identity primary key,
  started_at timestamptz not null,
  finished_at timestamptz not null,
  duration_ms bigint not null,
  status text not null check (status in ('busy', 'idle', 'completed', 'deferred', 'partial', 'error')),
  candidates integer check (candidates between 0 and 4),
  removed_rows bigint not null check (removed_rows between 0 and 4000),
  details jsonb not null,
  errors jsonb not null,
  expired_records integer not null
);
create index if not exists ev_maintenance_history_started_idx
  on eva_sync.maintenance_history(started_at, id);
alter table eva_sync.maintenance_history enable row level security;
revoke all on eva_sync.maintenance_history from public, anon, authenticated, service_role;

-- Zero-row imports are provisional and never prove historical coverage.
create or replace function eva_sync.ev_staging_cleanup_candidates() returns table(company_id uuid,run_id uuid,source text,finished_at timestamptz)
language sql stable set search_path='' as $$
 select r.company_id,r.id,r.source,r.finished_at
 from eva_sync.sync_runs r join eva_sync.sync_jobs j on j.company_id=r.company_id and j.id=r.job_id
 where r.finished_at<now()-interval '24 hours'
 and exists(select 1 from eva_sync.staging_rows s where s.company_id=r.company_id and s.run_id=r.id)
 and (
 (r.status in ('cancelled','failed') and j.status in ('cancelled','failed') and j.mode='historical' and
  (j.date_to<date '2025-01-01' or coalesce((select range_agg(daterange(b.date_from,b.date_to,'[]')) from eva_compact.import_blocks b where b.company_id=r.company_id and b.source=r.source and b.row_count>0 and b.date_from<=j.date_to and b.date_to>=j.date_from),'{}'::datemultirange) @> daterange(j.date_from,j.date_to,'[]')))
 or (r.status='validated' and j.status='succeeded' and j.mode<>'historical'
 and r.source in ('customers','customerBalances','invoices','creditMemos','payments','paymentApplications')
 and r.stage_manifest is not null and r.expected_rows=r.received_rows and r.expected_rows>0
 and exists(select 1 from eva_sync.sync_reconciliation q where q.company_id=r.company_id and q.run_id=r.id and q.metric in ('incremental_load_rows','initial_load_rows') and q.status='matched' and q.expected=r.expected_rows and q.observed=r.expected_rows)
 and not exists(select 1 from eva_sync.sync_reconciliation q where q.company_id=r.company_id and q.run_id=r.id and q.status not in ('matched','not_applicable'))
 and exists(select 1 from eva_sync.publication_pilot p join eva_sync.sync_runs newer on newer.company_id=p.company_id and newer.id=p.run_id where p.company_id=r.company_id and p.source=r.source and newer.started_at>r.started_at)
 and not exists(select 1 from eva_sync.sync_checkpoints c where c.company_id=r.company_id and c.run_id=r.id)
 ))
$$;

create or replace function eva_sync.ev_daily_maintenance()
returns jsonb language plpgsql set search_path = '' set lock_timeout = '500ms' as $$
declare
  started timestamptz := clock_timestamp();
  finished timestamptz;
  elapsed_ms bigint;
  entry record;
  removed bigint;
  total bigint := 0;
  scanned integer;
  expired integer := 0;
  outcome text := 'idle';
  batch_status text;
  details jsonb := '[]';
  errors jsonb := '[]';
begin
  if not pg_try_advisory_xact_lock(816203064) then
    outcome := 'busy';
  else
    begin
      for entry in
        select selected.*, count(*) over () as selected_count
        from (
          select * from eva_sync.ev_staging_cleanup_candidates()
          order by finished_at, company_id, run_id limit 4
        ) selected
        order by finished_at, company_id, run_id
      loop
        scanned := entry.selected_count;
        removed := 0;
        begin
          if clock_timestamp() >= started + interval '8 seconds' then
            batch_status := 'time_budget';
          elsif not pg_try_advisory_xact_lock(hashtextextended(entry.company_id::text || ':' || entry.source, 0)) then
            batch_status := 'source_locked';
          else
            perform 1 from eva_sync.sync_runs r
            where (r.company_id, r.id) = (entry.company_id, entry.run_id)
            for update skip locked;
            if not found then
              batch_status := 'run_unavailable';
            elsif not exists (
              select 1 from eva_sync.ev_staging_cleanup_candidates() c
              where (c.company_id, c.run_id) = (entry.company_id, entry.run_id)
            ) then
              batch_status := 'ineligible';
            else
              with batch as (
                select s.row_key from eva_sync.staging_rows s
                where (s.company_id, s.run_id) = (entry.company_id, entry.run_id)
                order by s.row_key limit 1000 for update skip locked
              )
              delete from eva_sync.staging_rows s using batch b
              where (s.company_id, s.run_id, s.row_key) = (entry.company_id, entry.run_id, b.row_key);
              get diagnostics removed = row_count;
              batch_status := case when removed > 0 then 'cleaned' else 'rows_unavailable' end;
            end if;
          end if;
        exception
          when query_canceled or others then
            removed := 0;
            batch_status := case when sqlstate in ('55P03', '57014', '40P01', '40001')
              then 'retry' else 'error' end;
            errors := errors || jsonb_build_array(jsonb_build_object(
              'phase', 'batch', 'company_id', entry.company_id, 'source', entry.source,
              'run_id', entry.run_id, 'sqlstate', sqlstate, 'message', left(sqlerrm, 300)));
        end;
        total := total + removed;
        details := details || jsonb_build_array(jsonb_build_object(
          'company_id', entry.company_id, 'source', entry.source, 'run_id', entry.run_id,
          'status', batch_status, 'removed_rows', removed));
        if batch_status in ('retry', 'error', 'time_budget') then
          exit;
        end if;
      end loop;
      scanned := coalesce(scanned, 0);
    exception
      when query_canceled or others then
        -- This subtransaction also rolls back any earlier deletes in the loop.
        total := 0;
        scanned := null;
        details := '[]';
        errors := errors || jsonb_build_array(jsonb_build_object(
          'phase', 'selection', 'sqlstate', sqlstate, 'message', left(sqlerrm, 300)));
    end;

    if clock_timestamp() < started + interval '8 seconds' and errors = '[]'::jsonb then
      begin
        with expired_batch as (
          select h.id from eva_sync.maintenance_history h
          where h.started_at < started - interval '90 days'
          order by h.started_at, h.id limit 500 for update skip locked
        )
        delete from eva_sync.maintenance_history h using expired_batch e where h.id = e.id;
        get diagnostics expired = row_count;
      exception
        when query_canceled or others then
          expired := 0;
          errors := errors || jsonb_build_array(jsonb_build_object(
            'phase', 'history_retention', 'sqlstate', sqlstate, 'message', left(sqlerrm, 300)));
      end;
    end if;

    outcome := case
      when errors <> '[]'::jsonb and total > 0 then 'partial'
      when errors <> '[]'::jsonb then 'error'
      when details @? '$[*] ? (@.status != "cleaned")' and total > 0 then 'partial'
      when details @? '$[*] ? (@.status != "cleaned")' then 'deferred'
      when total > 0 then 'completed'
      else 'idle'
    end;
  end if;

  finished := clock_timestamp();
  elapsed_ms := greatest(0, floor(extract(epoch from finished - started) * 1000)::bigint);
  -- If this insert fails, the transaction also rolls back all staging deletes.
  insert into eva_sync.maintenance_history
    (started_at, finished_at, duration_ms, status, candidates, removed_rows, details, errors, expired_records)
  values (started, finished, elapsed_ms, outcome, scanned, total, details, errors, expired);
  return jsonb_build_object('status', outcome, 'candidates', scanned, 'removed_rows', total,
    'duration_ms', elapsed_ms, 'max_rows', 4000);
end
$$;

revoke all on function eva_sync.ev_staging_cleanup_candidates(), eva_sync.ev_daily_maintenance()
  from public, anon, authenticated, service_role;

create or replace function public.ev_compact_history_queue_range(target_company uuid, window_from date, window_to date)
returns table(plan_id uuid, date_from date, date_to date, pending_days bigint)
language plpgsql security definer set search_path='' as $$
declare job uuid; gap daterange;
begin
  perform public.ev_stage_authorize(target_company);
  if window_from < date '2025-01-01' or window_from is null or window_to is null or window_to-window_from not between 0 and 36525
      or window_to >= (clock_timestamp() at time zone 'America/New_York')::date then
    raise exception using message = U&'Indica un per\00EDodo v\00E1lido de d\00EDas cerrados.';
  end if;

  perform pg_advisory_xact_lock(816203001);
  for gap in
    select unnest(daterange(window_from,window_to,'[]')::datemultirange
      - coalesce(range_agg(daterange(j.date_from,j.date_to,'[]')),'{}'::datemultirange))
    from eva_compact.historical_jobs j
    where j.company_id=target_company and j.date_from<=window_to and j.date_to>=window_from
  loop
    insert into eva_compact.historical_jobs(company_id,date_from,date_to)
      values(target_company,lower(gap),upper(gap)-1) returning id into job;

    insert into eva_compact.historical_blocks(job_id,source,date_from,date_to)
    select job,source.name,lower(part.period)+offsets.day,least(upper(part.period)-1,lower(part.period)+offsets.day+6)
    from unnest(array['fulfillments','salesDetails','salesOrders']) source(name)
    cross join lateral (
      select unnest(gap::datemultirange - coalesce(range_agg(daterange(b.date_from,b.date_to,'[]')),'{}'::datemultirange)) as period
      from eva_compact.import_blocks b where b.company_id=target_company and b.source=source.name
        and daterange(b.date_from,b.date_to,'[]') && gap
    ) part
    cross join lateral generate_series(0,upper(part.period)-lower(part.period)-1,7) offsets(day);
  end loop;

  return query
    select j.id,j.date_from,j.date_to,sum(b.date_to-b.date_from+1)
    from eva_compact.historical_jobs j
    join eva_compact.historical_blocks b on b.job_id=j.id and b.state='pending'
    where j.company_id=target_company and b.date_from<=window_to and b.date_to>=window_from
    group by j.id,j.date_from,j.date_to order by j.date_from;
end $$;

create or replace function public.ev_compact_history_control_range(target_company uuid, target_plan uuid, window_from date, window_to date, should_pause boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j eva_compact.historical_jobs;
begin
  perform public.ev_stage_authorize(target_company);
  if window_from < date '2025-01-01' or window_from is null or window_to is null or window_to < window_from then
    raise exception using message = U&'Rango inv\00E1lido.';
  end if;
  perform pg_advisory_xact_lock(816203001);
  select * into strict j from eva_compact.historical_jobs where company_id=target_company and id=target_plan;
  if should_pause is not null then j.paused:=eva_compact.pause_history(j.id,should_pause); end if;
  return jsonb_build_object('paused',j.paused,'capacity',eva_compact.capacity(),'next',(
    select to_jsonb(b)||jsonb_build_object('staged_run',(
      select r.id from eva_sync.sync_runs r join eva_sync.sync_jobs sj
        on sj.company_id=r.company_id and sj.id=r.job_id
      where r.company_id=target_company and r.source=b.source and r.status='validated'
        and sj.mode='historical' and sj.date_from=b.date_from and sj.date_to=b.date_to
        and r.stage_manifest is not null and r.expected_rows>0 and r.expected_rows=r.received_rows
        and exists(select 1 from eva_sync.staging_rows x where x.company_id=r.company_id and x.run_id=r.id)
      order by r.started_at desc,r.id desc limit 1
    ), 'finish_run',(
      select r.id from eva_sync.sync_runs r join eva_sync.sync_jobs sj on sj.company_id=r.company_id and sj.id=r.job_id
      where r.company_id=target_company and r.source=b.source and r.status='running' and sj.mode='historical'
        and sj.date_from=b.date_from and sj.date_to=b.date_to and r.stage_manifest is not null
        and r.expected_rows>0 and r.expected_rows=r.received_rows
        and exists(select 1 from eva_sync.staging_rows x where x.company_id=r.company_id and x.run_id=r.id)
      order by r.started_at desc,r.id desc limit 1
    )) from (select hb.id as block_id,hb.source,hb.date_from,hb.date_to from eva_compact.historical_blocks hb where hb.job_id=j.id and not j.paused and hb.state='pending' and hb.date_from>=window_from and hb.date_to<=window_to order by hb.date_from,hb.source,hb.date_to,hb.id limit 1) b
  ),'progress',(
    select jsonb_agg(to_jsonb(p) order by p.source) from eva_compact.historical_progress p where p.job_id=j.id
  ));
end $$;

do $schedule$
declare
  existing cron.job%rowtype;
begin
  select * into strict existing from cron.job where jobname = 'eva-ev-daily-maintenance';
  if not has_function_privilege(existing.username, 'eva_sync.ev_daily_maintenance()', 'EXECUTE')
    or not has_function_privilege(existing.username, 'eva_sync.ev_staging_cleanup_candidates()', 'EXECUTE')
    or not has_table_privilege(existing.username, 'eva_sync.maintenance_history', 'INSERT')
    or not has_table_privilege(existing.username, 'eva_sync.maintenance_history', 'SELECT')
    or not has_table_privilege(existing.username, 'eva_sync.maintenance_history', 'UPDATE')
    or not has_table_privilege(existing.username, 'eva_sync.maintenance_history', 'DELETE')
    or not has_sequence_privilege(existing.username, 'eva_sync.maintenance_history_id_seq', 'USAGE')
    or not exists (
      select 1 from pg_roles r cross join pg_class c
      where r.rolname = existing.username and c.oid = 'eva_sync.maintenance_history'::regclass
        and (r.rolbypassrls or r.rolsuper or pg_has_role(r.oid, c.relowner, 'USAGE'))
    ) then
    raise exception 'The existing cron owner cannot execute audited maintenance';
  end if;
  if existing.schedule <> '*/5 * * * *' then
    perform cron.alter_job(existing.jobid, schedule => '*/5 * * * *');
  end if;
end
$schedule$;
notify pgrst, 'reload schema';
commit;
