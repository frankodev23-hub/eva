-- Read-only diagnostic. USD document amounts only; differences are not necessarily missing invoices.
with docs as (
 select company_id,payload->>'customer_id' customer_id,1 sign,payload from eva_sync.invoices
 union all
 select company_id,payload->>'customer_id',-1,payload from eva_sync.credit_memos
), totals as (
 select company_id,customer_id,
 count(*) filter(where sign=1 and eva_sync.ev_numeric(payload->>'amount_remaining')>0) invoices,
 count(*) filter(where sign=-1 and eva_sync.ev_numeric(payload->>'amount_remaining')<>0) credits,
 count(*) filter(where coalesce(upper(btrim(payload->>'currency')),'') not in ('USD','US DOLLAR','US DOLLARS','USA DOLLAR','USA DOLLARS')) other_currency,
 sum(case when upper(btrim(payload->>'currency')) in ('USD','US DOLLAR','US DOLLARS','USA DOLLAR','USA DOLLARS') then sign*abs(eva_sync.ev_numeric(payload->>'amount_remaining')) end) net_usd
 from docs group by company_id,customer_id
)
select b.customer_id,b.payload->>'customer_name' cliente,
 eva_sync.ev_numeric(b.payload->>'balance') saldo_cliente,
 coalesce(t.invoices,0) facturas_pendientes,coalesce(t.credits,0) creditos,
 coalesce(t.net_usd,0) documentos_usd,coalesce(t.other_currency,0) documentos_moneda_no_verificada,
 eva_sync.ev_numeric(b.payload->>'balance')-coalesce(t.net_usd,0) diferencia_preliminar
from eva_sync.customer_balances b left join totals t using(company_id,customer_id)
where b.company_id=current_setting('eva.test_company_id')
order by abs(eva_sync.ev_numeric(b.payload->>'balance')-coalesce(t.net_usd,0)) desc nulls last;

