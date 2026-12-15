-- Isolated candidate. The fixture provides the snapshot and exclusion relations.
-- Expose the selected rows through the existing authorized sales query in deployment.
create temporary view eva_sales_resolved_invoice as
with latest_days as (
  select distinct on (company_id, sale_day)
    company_id, sale_day, capture_id, observed_at, closed
  from sales_snapshot_days
  where validated
  order by company_id, sale_day, observed_at desc, closed desc, capture_id desc
), latest_documents as (
  select distinct on (d.company_id, i.document_id)
    d.company_id, i.document_id, d.sale_day, d.observed_at, d.closed,
    i.seller_key, i.location_key, i.amount_cents
  from latest_days d
  join sales_snapshot_invoices i using (company_id, sale_day, capture_id)
  order by d.company_id, i.document_id, d.observed_at desc, d.closed desc, d.capture_id desc
)
select i.*
from latest_documents i
where not exists (
  select from sales_excluded_invoices x
  where (x.company_id, x.document_id) = (i.company_id, i.document_id)
);
