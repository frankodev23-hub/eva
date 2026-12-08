-- Run this migration on its own, outside a transaction.
create index concurrently if not exists sales_details_header_company_transaction_date_idx
  on eva_compact.sales_details_header (company_id, transaction_date);
