-- psql: supply -v company=<uuid> -v start_day=<date> -v end_day=<date>.
-- One company, at most seven days, exact manifests only. The maintenance
-- function independently checks each payload against the retained backup.
begin read only;
set local statement_timeout='5s';
set local lock_timeout='1s';

with scope as (
  select :'company'::uuid c, :'start_day'::date start_day, :'end_day'::date end_day
  where :'end_day'::date-:'start_day'::date between 0 and 6
), canonical as materialized (
  select r.company_id, r.id, r.started_at, r.stage_manifest, r.expected_rows, j.date_from, j.date_to
  from scope s join eva_compact.sales_live_checkpoint cp on cp.company_id=s.c
  cross join lateral unnest(array[cp.run_id,cp.baseline_run,cp.priority_run]) x(id)
  join eva_sync.sync_runs r on (r.company_id,r.id)=(s.c,x.id)
  join eva_sync.sync_jobs j on (j.company_id,j.id)=(s.c,r.job_id)
  where r.source='salesDetails' and r.status='validated' and r.expected_rows>0
    and j.mode='modified' and j.date_from>=s.start_day and j.date_to<=s.end_day
)
select distinct o.id as obsolete_run, b.id as backup_run, p.id as committed_run,
       p.date_from, p.date_to, p.expected_rows
from canonical p
join eva_sync.sync_runs o on o.company_id=p.company_id and o.source='salesDetails'
  and o.status='validated' and o.stage_manifest=p.stage_manifest and o.expected_rows=p.expected_rows
join eva_sync.sync_runs b on b.company_id=p.company_id and b.source='salesDetails'
  and b.status='validated' and b.stage_manifest=p.stage_manifest and b.expected_rows=p.expected_rows
join eva_sync.sync_jobs oj on (oj.company_id,oj.id)=(p.company_id,o.job_id)
join eva_sync.sync_jobs bj on (bj.company_id,bj.id)=(p.company_id,b.job_id)
where o.id<>p.id and b.id<>p.id and b.id<>o.id and o.started_at<p.started_at and b.started_at>o.started_at
  and o.finished_at<now()-interval '24 hours'
  and oj.mode='modified' and bj.mode=oj.mode
  and (oj.date_from,oj.date_to)=(p.date_from,p.date_to)
  and (bj.date_from,bj.date_to)=(p.date_from,p.date_to)
  and exists(select 1 from eva_sync.staging_rows x where (x.company_id,x.run_id)=(p.company_id,o.id))
  and exists(select 1 from eva_sync.staging_rows x where (x.company_id,x.run_id)=(p.company_id,b.id))
order by p.date_from, o.id, b.id limit 20;
rollback;
