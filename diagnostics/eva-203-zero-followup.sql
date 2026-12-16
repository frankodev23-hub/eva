-- The cohort is frozen at the original cut. A matched balance is not a documentary confirmation.
begin read only;
set local statement_timeout='8s';
with cad_company as materialized (
 select id from public.companies
 where netsuite_account='5616726' and lower(btrim(name))='cad import inc'
), old_zero as (select v.customer_id k,v.company_id from private.eva_intelligence_snapshots v where company_id=(select id from cad_company) and basis->>'zero_balance_confirmed'='true' and model='financial' and policy_version=2 and score is not null and source_run_id='9cc0945b-57d3-46b0-a860-f8848843029a'),
cohort as (select k,company_id,(s.payload->>'balance')::numeric bal from old_zero z join eva_sync.staging_rows s using(company_id) where s.run_id='0631859f-0636-4167-a36e-e8e58e93da89' and s.row_key=jsonb_build_array(k) and (s.payload->>'balance')::numeric=0 and (s.payload->>'current_balance')::numeric=0 and (s.payload->>'overdue_balance')::numeric=0)
select count(*) original, count(*) filter(where (b.payload->>'balance')::numeric=0 and (b.payload->>'current_balance')::numeric=0 and (b.payload->>'overdue_balance')::numeric=0) zero,
 count(*) filter(where (b.payload->>'balance')::numeric>0) positive,count(*) filter(where (b.payload->>'balance')::numeric<0) negative,
 count(*) filter(where (b.run_id=bp.run_id or st.payload=b.payload)) linked, count(*) filter(where (b.payload->>'balance')::numeric>0 and exists(
  select from eva_sync.invoices i where i.company_id=z.company_id and i.payload->>'customer_id'=z.k
   and lower(i.payload->>'status')='open' and (i.payload->>'amount_remaining')::numeric=(b.payload->>'balance')::numeric
 )) matching_invoice, max(bp.published_at) balance_at
 from cohort z left join eva_sync.customer_balances b on (b.company_id,b.customer_id)=(z.company_id,z.k)
 join eva_sync.publication_pilot bp on bp.company_id=z.company_id and bp.source='customerBalances'
 left join eva_sync.staging_rows st on (st.company_id,st.run_id,st.row_key)=(z.company_id,bp.run_id,jsonb_build_array(z.k));
rollback;
