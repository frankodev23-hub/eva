-- Use the exact financial snapshot and staged lots from the paired comparison.
begin read only;
set local statement_timeout='8s';
with cad_company as materialized (
 select id from public.companies
 where netsuite_account='5616726' and lower(btrim(name))='cad import inc'
), old_zero as (select v.customer_id k,v.company_id from private.eva_intelligence_snapshots v where company_id=(select id from cad_company) and basis->>'zero_balance_confirmed'='true' and model='financial' and policy_version=2 and score is not null and source_run_id='9cc0945b-57d3-46b0-a860-f8848843029a'),
 cohort as (select k,company_id,(s.payload->>'balance')::numeric bal from old_zero z join eva_sync.staging_rows s using(company_id) where s.run_id='0631859f-0636-4167-a36e-e8e58e93da89' and s.row_key=jsonb_build_array(k) and (s.payload->>'balance')::numeric<>0) , lots as (select distinct on (source) source,run_id from eva_sync.publication_history where company_id=(select id from cad_company) and source in ('creditMemos','payments','invoices','paymentApplications','customerBalances','unappliedPayments') and published_at<='2026-12-16 18:19:14.902723+00' order by source,published_at desc),
docs as (select k,bal,source,payload from cohort join eva_sync.staging_rows s using(company_id) join lots using(run_id) where payload->>'customer_id'=k)
, checked as (
 select k,bal,
 count(*) filter(where source='invoices' and payload->>'status'='Open'
   and (payload->>'amount_remaining')::numeric=bal and payload->>'created_at' like '12/16/2026 %') invoice,
 count(*) filter(where source='creditMemos' and payload->>'status'='Open'
   and -(payload->>'amount_remaining')::numeric=bal) credit,
 max(payload->>'transaction_date') filter(where source='invoices') dated,
 sum((payload->>'amount')::numeric) filter(where source='payments' and payload->>'status'='Deposited') paid,
 max(payload->>'internal_id') filter(where source='payments') pid,
 min(payload->>'payment_id') filter(where source='paymentApplications') pmin,
 max(payload->>'payment_id') filter(where source='paymentApplications') pmax,
 sum((payload->>'applied_amount')::numeric) filter(where source='paymentApplications') applied
 from docs group by k,bal
)
select case when invoice=1 then 'open invoice' when credit=1 then 'open credit memo'
 when pid=pmin and pid=pmax and applied-paid=bal then 'unapplied payment' else 'unresolved' end reason,
 dated,count(*) clients,sum(bal) balance,sum(paid) payment,sum(applied) applications
 from checked group by 1,2 order by 1,2;
rollback;
