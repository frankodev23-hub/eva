-- Read only. Report blockers by PID without returning raw SQL or bind parameters.
begin read only;
set local statement_timeout = '5s';
set local lock_timeout = '1s';

select company_id, expires_at, expires_at > clock_timestamp() as active
from eva_sync.scheduler_pilot;

select pid, state, wait_event_type, wait_event,
       clock_timestamp() - xact_start as transaction_age,
       clock_timestamp() - query_start as statement_age,
       pg_blocking_pids(pid) as blocking_pids,
       case
         when query ilike '%eva_sales_live_publish%' then 'sales_live_publish'
         when query ilike '%eva_open_cert_publish_documentary%' then 'documentary_publish'
         when query ilike '%ev_background_lease%' then 'lease'
         when query ilike '%ev_daily_maintenance%' then 'maintenance'
         else 'other'
       end as operation
from pg_stat_activity
where datname = current_database() and pid <> pg_backend_pid()
  and (wait_event_type = 'Lock'
    or (xact_start is not null and clock_timestamp() - xact_start > interval '20 seconds'))
order by xact_start nulls last;

select source, succeeded, p.key as phase, count(*) as samples,
       max(p.value::numeric) as maximum_ms
from eva_sync.ingest_phase_timings t
cross join lateral jsonb_each(t.phases) p
where recorded_at > now() - interval '3 hours'
  and source in ('salesDetails','openInvoices')
  and jsonb_typeof(p.value) = 'number'
group by source, succeeded, p.key
order by source, succeeded, p.key;

rollback;
