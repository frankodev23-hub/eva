-- Read-only, all companies separated; provisional USD reconciliation.
with docs as (
 select company_id,payload->>'customer_id' customer_id,abs(eva_sync.ev_numeric(payload->>'amount_remaining')) invoices,0::numeric credits,0::numeric unapplied from eva_sync.invoices where upper(trim(payload->>'currency')) in ('USD','US DOLLAR','US DOLLARS','USA DOLLAR','USA DOLLARS')
 union all select company_id,payload->>'customer_id',0,abs(eva_sync.ev_numeric(payload->>'amount_remaining')),0 from eva_sync.credit_memos where upper(trim(payload->>'currency')) in ('USD','US DOLLAR','US DOLLARS','USA DOLLAR','USA DOLLARS')
 union all select company_id,customer_id,0,0,eva_sync.ev_numeric(payload->>'unapplied_amount') from eva_sync.unapplied_payments where active
), totals as (select company_id,customer_id,sum(invoices) invoices,sum(credits) credits,sum(unapplied) unapplied from docs group by 1,2), comparison as (
 select coalesce(b.company_id,t.company_id) company_id,coalesce(b.customer_id,t.customer_id) customer_id,b.payload->>'customer_name' customer_name,eva_sync.ev_numeric(b.payload->>'balance') netsuite,coalesce(t.invoices,0) invoices,coalesce(t.credits,0) credits,coalesce(t.unapplied,0) unapplied,coalesce(t.invoices,0)-coalesce(t.credits,0)-coalesce(t.unapplied,0) eva from eva_sync.customer_balances b full join totals t using(company_id,customer_id)
) select *,round(eva-netsuite,2) difference from comparison where netsuite is null or round(eva-netsuite,2)<>0 order by abs(eva-netsuite) desc nulls first;
