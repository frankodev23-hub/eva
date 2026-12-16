begin read only; set local statement_timeout='8s';
with cad_company as materialized (
 select id from public.companies
 where netsuite_account='5616726' and lower(btrim(name))='cad import inc'
), old_zero as (select v.customer_id k,v.company_id from private.eva_intelligence_snapshots v where company_id=(select id from cad_company) and basis->>'zero_balance_confirmed'='true' and model='financial' and policy_version=2 and score is not null and source_run_id='9cc0945b-57d3-46b0-a860-f8848843029a'), cohort as (select k,company_id,(s.payload->>'balance')::numeric bal from old_zero z join eva_sync.staging_rows s using(company_id) where s.run_id='0631859f-0636-4167-a36e-e8e58e93da89' and s.row_key=jsonb_build_array(k) and (s.payload->>'balance')::numeric=0 and (s.payload->>'current_balance')::numeric=0 and (s.payload->>'overdue_balance')::numeric=0
), ab as (
select c.k,c.company_id,(a.payload->>'balance')::numeric old_amount,(b.payload->>'balance')::numeric new_amount,
 ((b.payload->>'current_balance')::numeric=0 and (b.payload->>'overdue_balance')::numeric=0) zero_parts
from cohort c join eva_sync.staging_rows a on a.company_id=c.company_id and a.row_key=jsonb_build_array(c.k)
and a.run_id='3abb26a0-118a-4fca-90e1-3a0dc541032d'
join eva_sync.customer_balances b on (b.company_id,b.customer_id)=(c.company_id,c.k)
), live as (
 select i.payload->>'customer_id' k,count(*) filter(where ex.internal_id is not null) excluded,count(*) docs,sum(o.amount_remaining::numeric) total,
 count(*) filter(where (i.payload->>'transaction_date')::date=date '2026-12-16') issued_today
 from eva_sync.open_balance_seen o join eva_sync.publication_pilot p on
 (p.company_id,p.source,p.run_id)=(o.company_id,o.source,o.last_seen_run)
 join eva_sync.invoices i using(internal_id) left join eva_sync.document_exclusions ex on (ex.company_id,ex.document_type,ex.internal_id)=(o.company_id,'invoice',o.internal_id) where o.company_id=(select id from cad_company)
 and o.source='openInvoices' and i.company_id=o.company_id group by 1
)
select now() cut,sign(old_amount) prior_sign,sign(new_amount) current_sign,count(*) customers,
sum(excluded) excluded,count(*) filter(where docs is not null) with_open,count(*) filter(where total=new_amount) matches,
count(*) filter(where issued_today>0) with_issues_today,count(*) filter(where zero_parts and new_amount=0) triple_zero
from ab left join live using(k) group by 2,3;
rollback;
