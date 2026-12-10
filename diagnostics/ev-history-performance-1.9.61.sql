-- Read-only, run in SQL editor; no company IDs or row payloads.
select schemaname,relname,n_live_tup,n_dead_tup,last_autovacuum,last_autoanalyze,pg_size_pretty(pg_total_relation_size(relid)) as size
from pg_stat_user_tables where schemaname in ('eva_sync','eva_compact') order by pg_total_relation_size(relid) desc;
select schemaname,relname,indexrelname,idx_scan,pg_size_pretty(pg_relation_size(indexrelid)) as size
from pg_stat_user_indexes where schemaname in ('eva_sync','eva_compact') order by relname,indexrelname;
select pid,state,wait_event_type,wait_event,clock_timestamp()-query_start as elapsed,pg_blocking_pids(pid) as blockers
from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() and state<>'idle' order by query_start;
select source,status,count(*) as runs,sum(expected_rows) as expected,sum(received_rows) as received
from eva_sync.sync_runs where started_at>now()-interval '24 hours' group by source,status order by source,status;
