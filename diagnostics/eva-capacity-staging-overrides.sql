set default_transaction_read_only = on;
set statement_timeout = '8s';
set lock_timeout = '1s';

select clock_timestamp() as measured_at, eva_compact.capacity() as capacity;

select c.oid::regclass as relation, pg_relation_size(c.oid) as heap_bytes,
       pg_indexes_size(c.oid) as index_bytes, pg_total_relation_size(c.oid) as total_bytes,
       case when c.reltoastrelid <> 0 then pg_total_relation_size(c.reltoastrelid)
            else 0 end as toast_bytes,
       s.n_live_tup, s.n_dead_tup, s.last_autovacuum
from pg_class c join pg_stat_all_tables s on s.relid = c.oid
where c.oid in ('eva_sync.staging_rows'::regclass,
  'eva_compact.sales_details_override'::regclass, 'eva_compact.sales_orders_override'::regclass,
  'eva_compact.item_fulfillments_override'::regclass)
order by total_bytes desc;

select modified_day, observed_at, run_id, baseline_day, baseline_at, priority_day, priority_at
from eva_compact.sales_live_checkpoint;

select r.started_at, r.finished_at, r.status, j.date_from, j.date_to,
       r.expected_rows, r.received_rows, p.published_at,
       s.staged_rows, s.distinct_line_keys, s.distinct_documents
from eva_sync.sync_runs r
join eva_sync.sync_jobs j on (j.company_id,j.id)=(r.company_id,r.job_id)
left join eva_sync.publication_history p on (p.company_id,p.run_id)=(r.company_id,r.id)
cross join lateral (
  select count(*) as staged_rows, count(distinct row_key) as distinct_line_keys,
         count(distinct payload->>'internal_id') as distinct_documents
  from eva_sync.staging_rows s where (s.company_id,s.run_id)=(r.company_id,r.id)
) s
where r.source='salesDetails' and r.started_at >= now() - interval '12 hours'
order by r.started_at desc limit 20;

select started_at, finished_at, run_id, published_at, reasons,
       evidence::text like '%2895%' as evidence_mentions_2895,
       evidence->'diagnostic'->>'message' as rejection
from private.eva_open_cert_attempts order by started_at desc limit 10;

-- Bounded sample of eligible payload. It is neither the full population nor physical space.
with candidates as materialized (
  select company_id, run_id, source
  from eva_sync.ev_staging_cleanup_candidates() limit 20
)
select c.source, count(*) as sampled_runs,
       sum(s.sampled_rows) as sampled_rows, sum(s.payload_bytes) as sampled_payload_bytes
from candidates c
cross join lateral (
  select count(*) as sampled_rows, sum(pg_column_size(p.payload)) as payload_bytes
  from (select payload from eva_sync.staging_rows s
        where (s.company_id,s.run_id)=(c.company_id,c.run_id)
        order by s.row_key limit 1000) p
) s
group by c.source order by sampled_payload_bytes desc;
