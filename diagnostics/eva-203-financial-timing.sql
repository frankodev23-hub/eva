-- Historical observation only. Creation times have minute precision. Staging has limited retention.
begin read only;set local timezone='America/New_York';set local statement_timeout='6s';
with cad_company as materialized (
 select id from public.companies
 where netsuite_account='5616726' and lower(btrim(name))='cad import inc'
), old_zero as (select v.customer_id k,v.company_id from private.eva_intelligence_snapshots v where company_id=(select id from cad_company) and basis->>'zero_balance_confirmed'='true' and model='financial' and policy_version=2 and score is not null and source_run_id='9cc0945b-57d3-46b0-a860-f8848843029a'),
cohort as (select k,company_id,(s.payload->>'balance')::numeric bal from old_zero z join eva_sync.staging_rows s using(company_id) where s.run_id='0631859f-0636-4167-a36e-e8e58e93da89' and s.row_key=jsonb_build_array(k) and (s.payload->>'balance')::numeric<>0) ,
lots as (select distinct on (source) source,run_id from eva_sync.publication_history where company_id=(select id from cad_company) and source in ('creditMemos','payments','invoices','paymentApplications','customerBalances','unappliedPayments') and published_at<='2026-12-16 18:19:14.902723+00' order by source,published_at desc),
docs as (select k,bal,source,payload from cohort join eva_sync.staging_rows s using(company_id) join lots using(run_id) where payload->>'customer_id'=k),
issued as (select k,payload->>'internal_id' id,to_timestamp(payload->>'created_at','MM/DD/YYYY HH12:MI AM') created_at from docs where source='invoices'),
found as (
 select i.k,i.created_at,min(ph.published_at) published from issued i join eva_sync.publication_history ph
 on ph.company_id=(select id from cad_company) and ph.source='invoices' and ph.published_at between '2026-12-16 06:55:25+00' and '2026-12-16 18:19:14.902723+00'
 join eva_sync.staging_rows s on (s.company_id,s.run_id)=(ph.company_id,ph.run_id) and s.payload->>'internal_id'=i.id group by 1,2)
 select count(*) n,min(published-created_at) fastest,percentile_cont(.5) within group(order by published-created_at) median,max(published-created_at) slowest from found;
select count(*) customers,count(distinct q.processed_at) batches,
 round(extract(epoch from max(a.finished_at-a.started_at)),3) reconcile_s,
 round(extract(epoch from min(q.queued_at-a.finished_at)),3) admission_s,
 count(*) filter(where processed_at<queued_at) negative_intervals,
 round(extract(epoch from percentile_cont(.5) within group(order by q.processed_at-q.queued_at)),3) median_queue_s,
 round(extract(epoch from max(q.processed_at-q.queued_at)),3) last_queue_s,
 round(extract(epoch from max(q.processed_at-a.finished_at)),3) last_s,sum(pg_column_size(q)) queue_bytes
 from private.eva_open_cert_attempts a join private.eva_intelligence_queue q
 on (q.company_id,q.source_run_id)=(a.company_id,a.run_id)
 where q.company_id=(select id from public.companies where netsuite_account='5616726' and lower(btrim(name))='cad import inc') and q.model='financial'
 and q.source_run_id='9cc0945b-57d3-46b0-a860-f8848843029a';
rollback;
