begin;
create or replace function public.eva_customer_product_history(c uuid,k text,term text,first_day date,last_day date,page integer)
returns table(row_key text,sale_date date,invoice text,code text,description text,
  quantity numeric,unit_price numeric,total numeric,seller text)
language sql stable security definer set search_path='' as $$
  with allowed as materialized (
    select k::bigint id where k~'^[0-9]{1,18}$' and private.customer_quick_financial_access(c,k)
  ), compact_docs as materialized (
    select h.doc,private.eva_customer_history_date(d.value) issued,n.value number,r.value rep
    from allowed a join eva_compact.sales_details_header h on (h.company_id,h.customer_id)=(c,a.id)
    join eva_compact.dictionary d on (d.company_id,d.id)=(c,h.transaction_date)
    join eva_compact.dictionary n on (n.company_id,n.id)=(c,h.document_number)
    left join eva_compact.dictionary r on (r.company_id,r.id)=(c,h.sales_rep)
    where not exists(select from eva_sync.document_exclusions x
      where (x.company_id,x.document_type,x.internal_id)=(c,case when n.value ilike 'CM%' then 'credit' else 'invoice' end,h.doc::text))
  ), purchases as (
    select h.doc::text||':'||l.line as key,h.issued,h.number,coalesce(nullif(btrim(i.payload->>'item_name'),''),l.item_id::text) code,
      coalesce(nullif(nullif(nullif(btrim(n.value),''),l.item_id::text),btrim(i.payload->>'item_name')),
        nullif(btrim(i.payload->>'display_name'),''),nullif(btrim(i.payload->>'description'),'')) label,
      l.quantity,l.unit_price,l.amount,h.rep
    from compact_docs h join eva_compact.sales_details_line l on (l.company_id,l.doc)=(c,h.doc)
    left join eva_compact.dictionary n on (n.company_id,n.id)=(c,l.item_name)
    left join eva_sync.items i on (i.company_id,i.item_id)=(c,l.item_id::text)
    where (first_day is null or h.issued>=first_day) and (last_day is null or h.issued<=last_day)
    union all
    select p.row_key,p.sale_date,p.invoice,p.code,p.description,p.quantity,p.unit_price,p.total,p.seller
    from allowed cross join public.eva_product_sales p where (p.company_id,p.customer_id)=(c,k)
      and (first_day is null or p.sale_date>=first_day) and (last_day is null or p.sale_date<=last_day)
      and not eva_sync.product_document_excluded(c,k,p.sale_date,p.invoice)
      and not exists(select from compact_docs h where h.number=p.invoice)
  )
  select * from purchases p
  where p.quantity <> 0 and (nullif(btrim(term),'') is null or strpos(lower(concat_ws(' ',p.number,p.code,p.label,p.rep)),lower(left(term,160)))>0)
  order by p.issued desc nulls last,p.key
  limit 26 offset greatest(0,least(page,10000))*25
$$;
notify pgrst,'reload schema';
commit;
