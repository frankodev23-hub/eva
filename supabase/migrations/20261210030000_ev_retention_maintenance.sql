begin;
set local lock_timeout='5s';
-- Existing audit runs are not modified. New compact plans, blocks and commits cannot precede 2025.
alter table eva_compact.historical_jobs add constraint ev_retention_2025 check(date_from>=date '2025-01-01') not valid;
alter table eva_compact.historical_blocks add constraint ev_retention_2025 check(date_from>=date '2025-01-01') not valid;
alter table eva_compact.import_blocks add constraint ev_retention_2025 check(date_from>=date '2025-01-01') not valid;
-- Reject old historical staging without imposing the cutoff on financial windows.
create function eva_sync.ev_history_retention_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if new.mode='historical' and (new.date_from is null or new.date_from<date '2025-01-01') then
  raise exception 'Histórico anterior a 2025 no permitido';
 end if;
 return new;
end $$;
create trigger ev_history_retention_guard before insert or update of date_from,mode on eva_sync.sync_jobs for each row execute function eva_sync.ev_history_retention_guard();
create table eva_sync.publication_history (
 company_id uuid not null, source text not null, run_id uuid not null,
 published_at timestamptz not null, result jsonb not null,
 primary key(company_id,source,run_id),
 foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
alter table eva_sync.publication_history enable row level security;
revoke all on eva_sync.publication_history from public,anon,authenticated,service_role;
create function eva_sync.ev_record_publication() returns trigger language plpgsql set search_path='' as $$
begin
 insert into eva_sync.publication_history values(new.company_id,new.source,new.run_id,new.published_at,new.result)
 on conflict(company_id,source,run_id) do update set published_at=excluded.published_at,result=excluded.result;
 return new;
end $$;
create trigger ev_record_publication after insert or update on eva_sync.publication_pilot for each row execute function eva_sync.ev_record_publication();
insert into eva_sync.publication_history select company_id,source,run_id,published_at,result from eva_sync.publication_pilot;
-- A bounded cleanup: only terminal historical captures outside retention or covered by committed ranges;
-- financial captures require matched transfer evidence and a strictly newer successful publication.
create function eva_sync.ev_staging_cleanup_candidates() returns table(company_id uuid,run_id uuid,source text,finished_at timestamptz)
language sql stable set search_path='' as $$
 select r.company_id,r.id,r.source,r.finished_at
 from eva_sync.sync_runs r join eva_sync.sync_jobs j on j.company_id=r.company_id and j.id=r.job_id
 where r.finished_at<now()-interval '24 hours'
 and exists(select 1 from eva_sync.staging_rows s where s.company_id=r.company_id and s.run_id=r.id)
 and (
 (r.status in ('cancelled','failed') and j.status in ('cancelled','failed') and j.mode='historical' and
  (j.date_to<date '2025-01-01' or coalesce((select range_agg(daterange(b.date_from,b.date_to,'[]')) from eva_compact.import_blocks b where b.company_id=r.company_id and b.source=r.source and b.date_from<=j.date_to and b.date_to>=j.date_from),'{}'::datemultirange) @> daterange(j.date_from,j.date_to,'[]')))
 or (r.status='validated' and j.status='succeeded' and j.mode<>'historical'
 and r.source in ('customers','customerBalances','invoices','creditMemos','payments','paymentApplications')
 and r.stage_manifest is not null and r.expected_rows=r.received_rows and r.expected_rows>0
 and exists(select 1 from eva_sync.sync_reconciliation q where q.company_id=r.company_id and q.run_id=r.id and q.metric in ('incremental_load_rows','initial_load_rows') and q.status='matched' and q.expected=r.expected_rows and q.observed=r.expected_rows)
 and not exists(select 1 from eva_sync.sync_reconciliation q where q.company_id=r.company_id and q.run_id=r.id and q.status not in ('matched','not_applicable'))
 and exists(select 1 from eva_sync.publication_pilot p join eva_sync.sync_runs newer on newer.company_id=p.company_id and newer.id=p.run_id where p.company_id=r.company_id and p.source=r.source and newer.started_at>r.started_at)
 and not exists(select 1 from eva_sync.sync_checkpoints c where c.company_id=r.company_id and c.run_id=r.id)
 ))
$$;
create or replace function eva_sync.ev_daily_maintenance() returns jsonb language plpgsql set search_path='' as $$
declare c record; removed bigint; total bigint:=0;
begin
 if not pg_try_advisory_xact_lock(816203064) then return jsonb_build_object('status','busy'); end if;
 for c in select * from eva_sync.ev_staging_cleanup_candidates() order by finished_at limit 4 loop
  if not pg_try_advisory_xact_lock(hashtextextended(c.company_id::text||':'||c.source,0)) then continue; end if;
  perform 1 from eva_sync.sync_runs r where r.company_id=c.company_id and r.id=c.run_id for update skip locked;
  if not found then continue; end if;
  if not exists(select 1 from eva_sync.ev_staging_cleanup_candidates() x where x.company_id=c.company_id and x.run_id=c.run_id) then continue; end if;
  with batch as (select s.ctid from eva_sync.staging_rows s where s.company_id=c.company_id and s.run_id=c.run_id limit 5000 for update skip locked)
  delete from eva_sync.staging_rows s using batch b where s.ctid=b.ctid;
  get diagnostics removed=row_count;
  total:=total+removed;
 end loop;
 return jsonb_build_object('removed_rows',total,'max_rows',20000);
end $$;
revoke all on function eva_sync.ev_history_retention_guard(),eva_sync.ev_record_publication(),eva_sync.ev_staging_cleanup_candidates(),eva_sync.ev_daily_maintenance() from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
