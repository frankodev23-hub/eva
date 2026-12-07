-- EVA FIX v3: limit seller sales history to 2020 onward and reduce repeated lookups.
-- Replaces only read_eva_seller_sales_archive. Does not alter or delete business data.

BEGIN;

-- Filter invoice archive by company/date and expose customerId to the planner.
CREATE INDEX IF NOT EXISTS eva_archive_invoice_date_customer_v2
ON public.eva_transaction_archive (company_id, transaction_date, (document->>'customerId'))
WHERE kind = 'invoice' AND (document->>'amount') IS NOT NULL;

-- Resolve delivery information by normalized invoice + customer.
CREATE INDEX IF NOT EXISTS eva_delivery_invoice_customer_updated_v2
ON public.driver_delivery_results (
  company_id,
  (upper(btrim(invoice))),
  (upper(btrim(customer))),
  updated_at DESC,
  driver_id,
  sheet_id,
  row_key
)
INCLUDE (delivery_day, route, payment);

ANALYZE public.eva_transaction_archive;
ANALYZE public.driver_delivery_results;
ANALYZE public.customers;

CREATE OR REPLACE FUNCTION public.read_eva_seller_sales_archive(
  target_company uuid,
  first_day date,
  last_day date
)
RETURNS TABLE(month date, updated_at timestamptz, invoices jsonb)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH workspace AS MATERIALIZED (
    SELECT private.field_workspace(target_company) AS scope
  ),
  archive_state AS MATERIALIZED (
    SELECT s.completed_at
    FROM public.eva_transaction_archive_state s
    WHERE s.company_id = target_company
  ),
  -- Build unambiguous customer aliases once, not once per invoice.
  customer_aliases AS MATERIALIZED (
    SELECT x.name_key, min(x.internal_id) AS internal_id
    FROM (
      SELECT DISTINCT c.internal_id,
        private.followup_name_key(alias_name.name) AS name_key
      FROM public.customers c
      CROSS JOIN LATERAL (VALUES
        (c.fields->>'Name'),
        (c.fields->>'Company Name')
      ) AS alias_name(name)
      WHERE c.company_id = target_company
        AND nullif(private.followup_name_key(alias_name.name), '') IS NOT NULL
    ) x
    GROUP BY x.name_key
    HAVING count(DISTINCT x.internal_id) = 1
  ),
  -- Permission is evaluated once per customer, instead of for every invoice.
  permitted_customers AS MATERIALIZED (
    SELECT c.internal_id, c.fields
    FROM public.customers c
    WHERE c.company_id = target_company
      AND private.customer_quick_financial_access(target_company, c.internal_id)
  ),
  archive_rows AS MATERIALIZED (
    SELECT
      date_trunc('month', a.transaction_date)::date AS month,
      st.completed_at AS updated_at,
      a.transaction_date AS sort_date,
      a.record_id AS sort_key,
      0::bigint AS sort_position,
      a.document || jsonb_build_object(
        'id', a.record_id,
        'seller', coalesce(a.document->>'seller', ''),
        'location', coalesce(a.document->>'location', '')
      ) AS invoice
    FROM public.eva_transaction_archive a
    CROSS JOIN archive_state st
    CROSS JOIN workspace w
    LEFT JOIN permitted_customers pc_id
      ON pc_id.internal_id = nullif(a.document->>'customerId', '')
    LEFT JOIN customer_aliases ca
      ON nullif(a.document->>'customerId', '') IS NULL
     AND ca.name_key = private.followup_name_key(a.document->>'customer')
    LEFT JOIN permitted_customers pc_name
      ON pc_name.internal_id = ca.internal_id
    WHERE a.company_id = target_company
      AND a.kind = 'invoice'
      AND a.transaction_date BETWEEN GREATEST(first_day, DATE '2020-01-01') AND last_day
      AND (a.document->>'amount') IS NOT NULL
      AND (
        w.scope = 'management'
        OR (
          w.scope = 'seller'
          AND (pc_id.internal_id IS NOT NULL OR pc_name.internal_id IS NOT NULL)
        )
        OR (
          w.scope NOT IN ('management', 'seller')
          AND private.eva_archive_document_access(target_company, a.document, 'invoice')
        )
      )
  ),
  archive_months AS MATERIALIZED (
    SELECT DISTINCT ar.month FROM archive_rows ar
  ),
  -- Preserve the existing management fallback to sales_invoice_months.
  cached_rows AS MATERIALIZED (
    SELECT
      s.month,
      s.updated_at,
      s.month AS sort_date,
      ''::text AS sort_key,
      item.ordinality AS sort_position,
      item.invoice
    FROM public.sales_invoice_months s
    CROSS JOIN workspace w
    CROSS JOIN LATERAL jsonb_array_elements(s.invoices)
      WITH ORDINALITY AS item(invoice, ordinality)
    WHERE w.scope = 'management'
      AND s.company_id = target_company
      AND s.month BETWEEN GREATEST(date_trunc('month', first_day)::date, DATE '2020-01-01')
                      AND date_trunc('month', last_day)::date
      AND NOT EXISTS (
        SELECT 1 FROM archive_months am WHERE am.month = s.month
      )
  ),
  source_rows AS MATERIALIZED (
    SELECT * FROM archive_rows
    UNION ALL
    SELECT * FROM cached_rows
  ),
  enriched AS (
    SELECT
      src.month,
      src.updated_at,
      src.sort_date,
      src.sort_key,
      src.sort_position,
      src.invoice || jsonb_build_object(
        'route', coalesce(
          nullif(btrim(delivery.route), ''),
          nullif(btrim(src.invoice->>'territory'), ''),
          nullif(btrim(coalesce(pc_id.fields, pc_name.fields, catalog_customer.fields)->>'CAD Territory'), '')
        ),
        'paymentMethod', coalesce(
          nullif(btrim(src.invoice->>'paymentMethod'), ''),
          delivery.payment
        )
      ) AS invoice
    FROM source_rows src
    LEFT JOIN public.customers catalog_customer
      ON catalog_customer.company_id = target_company
     AND catalog_customer.internal_id = nullif(src.invoice->>'customerId', '')
    LEFT JOIN permitted_customers pc_id
      ON pc_id.internal_id = nullif(src.invoice->>'customerId', '')
    LEFT JOIN customer_aliases ca
      ON nullif(src.invoice->>'customerId', '') IS NULL
     AND ca.name_key = private.followup_name_key(src.invoice->>'customer')
    LEFT JOIN permitted_customers pc_name
      ON pc_name.internal_id = ca.internal_id
    LEFT JOIN LATERAL (
      SELECT d.route, d.payment
      FROM public.driver_delivery_results d
      WHERE d.company_id = target_company
        AND upper(btrim(d.invoice)) = upper(btrim(src.invoice->>'number'))
        AND upper(btrim(d.customer)) = upper(btrim(src.invoice->>'customer'))
        AND d.delivery_day >= GREATEST(first_day, DATE '2020-01-01')
      ORDER BY d.updated_at DESC, d.driver_id, d.sheet_id, d.row_key
      LIMIT 1
    ) delivery ON true
  )
  SELECT
    e.month,
    max(e.updated_at) AS updated_at,
    jsonb_agg(e.invoice ORDER BY e.sort_date, e.sort_key, e.sort_position) AS invoices
  FROM enriched e
  GROUP BY e.month
  ORDER BY e.month;
$$;

REVOKE ALL ON FUNCTION public.read_eva_seller_sales_archive(uuid, date, date)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_eva_seller_sales_archive(uuid, date, date)
  TO authenticated;

COMMIT;
