-- Execute each SELECT separately in MCP. All statements are read-only.
select current_database() as database_name, current_setting('server_encoding') as server_encoding,
  current_setting('client_encoding') as client_encoding,
  to_regclass('eva_sync.maintenance_history') as maintenance_history,
  to_regprocedure('cron.alter_job(bigint,text,text,text,text,boolean)') as alter_job,
  pg_database_size(current_database()) as database_bytes,
  pg_total_relation_size('eva_sync.staging_rows') as staging_bytes;

select jobid, jobname, schedule, active from cron.job
where jobname = 'eva-ev-daily-maintenance';

select d.status, case when d.status = 'succeeded' then 'OK' else split_part(d.return_message, chr(10), 1) end as message,
  count(*) as executions, count(*) filter (where coalesce(d.job_pid, 0) = 0) as no_backend_pid,
  min(d.start_time) as first_start, max(d.start_time) as last_start,
  max(d.end_time - d.start_time) as max_duration
from cron.job_run_details d join cron.job j using (jobid)
where j.jobname = 'eva-ev-daily-maintenance' and d.start_time >= now() - interval '24 hours'
group by 1, 2 order by executions desc;

select current_setting('cron.use_background_workers', true) as background_workers,
  current_setting('cron.max_running_jobs', true) as cron_max_running_jobs,
  current_setting('max_connections') as max_connections,
  count(*) filter (where backend_type = 'client backend') as visible_clients,
  count(*) filter (where wait_event_type = 'Lock') as visible_lock_waiters
from pg_stat_activity;

select source, count(*) as provisional_empty_blocks
from eva_compact.import_blocks where row_count = 0 group by source order by source;

select count(*) as staging_rows from eva_sync.staging_rows;

-- Execute only after maintenance_history is present and SELECT is available.
-- Return aggregate operational data, without company identifiers or detailed errors.
select date_trunc('hour', started_at) as hour, status, count(*) as executions,
  sum(candidates) as selected_captures, sum(removed_rows) as removed_rows,
  max(duration_ms) as max_duration_ms, sum(jsonb_array_length(errors)) as logged_errors
from eva_sync.maintenance_history where started_at >= now() - interval '24 hours'
group by 1, 2 order by 1 desc, 2;
