begin read only;

with signatures(signature) as (values
  ('public.eva_customer_document_history(uuid,text,text,date,date,integer)'),
  ('public.eva_customer_product_history(uuid,text,text,date,date,integer)'),
  ('public.eva_customer_sales_today(uuid,text)'),
  ('public.eva_customer_document_page(uuid,text,text,date,date,integer,text)'),
  ('public.eva_customer_commercial_months(uuid,text,date,date)'),
  ('public.eva_customer_open_credit_status(uuid,text)'),
  ('public.eva_driver_stop_card(uuid,date,text,text)'),
  ('private.eva_exact_document_rows(uuid,text,text)'),
  ('private.eva_check_route_additions()')
)
select signature, p.oid is not null as installed, pg_get_function_arguments(p.oid) as arguments,
  pg_get_function_result(p.oid) as result,
  has_function_privilege('authenticated',p.oid,'execute') as authenticated_execute,
  has_function_privilege('anon',p.oid,'execute') as anonymous_execute
from signatures
left join pg_proc p on p.oid=to_regprocedure(signature)
order by signature;

select
  to_regclass('private.eva_customer_operations_rollback') is not null as rollback_snapshot,
  coalesce(strpos(pg_get_functiondef(to_regprocedure('private.eva_exact_document_rows(uuid,text,text)')),
    'and (a.kind=''credit'' or lower'),0)>0 as exact_document_anchor,
  coalesce(strpos(pg_get_functiondef(to_regprocedure('public.eva_driver_stop_card(uuid,date,text,text)')),
    'eva_sync.filter_document_array(c,''invoice'',entry.documents) else entry.documents end'),0)>0 as driver_snapshot_anchor;

with customers as materialized (
  select c.company_id,c.internal_id
  from public.customers c
  where exists (
    select from (values(c.fields->>'Name'),(c.fields->>'Company Name')) names(value)
    where btrim(regexp_replace(translate(lower(coalesce(names.value,'')),
      'áéíóúüñ','aeiouun'),'[^[:alnum:]]+',' ','g'))='barben supermarket'
  )
)
select c.internal_id,
  (select count(*) from eva_sync.invoices i where (i.company_id,i.payload->>'customer_id')=(c.company_id,c.internal_id)) as synced_invoices,
  (select count(*) from eva_sync.credit_memos m where (m.company_id,m.payload->>'customer_id')=(c.company_id,c.internal_id)) as synced_credits,
  (select count(*) from public.eva_transaction_archive a where a.company_id=c.company_id and a.document->>'customerId'=c.internal_id and a.kind='invoice') as archived_invoices_by_id,
  (select count(*) from public.eva_transaction_archive a where a.company_id=c.company_id and a.document->>'customerId'=c.internal_id and a.kind='credit') as archived_credits_by_id,
  (select count(*) from eva_compact.sales_details_header h where h.company_id=c.company_id and h.customer_id=case when c.internal_id~'^[0-9]{1,18}$' then c.internal_id::bigint end) as commercial_documents
from customers c;

rollback;
