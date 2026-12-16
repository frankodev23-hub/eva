-- Read-only diagnosis. Run under authorized administrative SQL access.
-- Only retained rows from the matched publication are inspected.
begin read only;
set local statement_timeout='8s';

with company as (
  select id from public.companies
  where netsuite_account='5616726' and lower(btrim(name))='cad import inc'
), matched as materialized (
  select a.company_id,a.run_id,a.published_at,a.reasons,a.protected_documents,p.result,
    private.eva_documentary_absences_resolved(
      a.company_id,a.run_id,a.published_at,p.result,a.protected_documents
    ) as absences_resolved
  from company c
  join private.eva_open_cert_attempts a on a.company_id=c.id
  join eva_sync.publication_history p
    on (p.company_id,p.source,p.run_id,p.published_at)=(c.id,'openInvoices',a.run_id,a.published_at)
  where a.finished_at is not null
  order by a.published_at desc,a.run_id
  limit 5
)
select m.run_id,m.published_at,m.reasons,m.result->>'missing_retained' missing_retained,
  m.absences_resolved,
  m.published_at between now()-interval '48 hours' and now() fresh,
  protected->>'internal_id' internal_id,i.payload->>'document_number' document_number,
  protected->>'balance' balance_at_publication,protected->>'status' status_at_publication,
  protected->>'last_modified_at' modified_at_publication,
  i.payload->>'amount_remaining' current_balance,i.payload->>'status' current_status,
  i.payload->>'last_modified_at' current_modified_at,
  private.eva_confirmed_invoice_exclusion(m.company_id,protected->>'internal_id',m.published_at) confirmed_at_cutoff
from matched m
left join lateral jsonb_array_elements(
  case when jsonb_typeof(m.protected_documents)='array' then m.protected_documents else '[]'::jsonb end
) protected on true
left join eva_sync.invoices i
  on (i.company_id,i.internal_id)=(m.company_id,protected->>'internal_id')
order by m.published_at desc,internal_id;
rollback;
