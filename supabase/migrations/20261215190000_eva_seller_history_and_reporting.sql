begin;
set local lock_timeout='2s';

create table private.eva_seller_history_rollback(signature text primary key, definition text not null);
revoke all on private.eva_seller_history_rollback from public,anon,authenticated,service_role;

do $$
declare original text; updated text;
begin
  original:=pg_get_functiondef('public.eva_sales_products(uuid,date,date,jsonb)'::regprocedure);
  updated:=replace(original,'  return result;', $patch$
  if coalesce(private.company_access(c),'') not in ('owner','admin') then
    result := (result - array['cost','profit','margin','cost_lines','profit_lines'])
      || jsonb_build_object('products',coalesce((
        select jsonb_agg(row.value - array['cost','profit','margin','cost_lines','profit_lines'] order by row.position)
        from jsonb_array_elements(result->'products') with ordinality row(value,position)
      ),'[]'::jsonb));
  end if;
  return result;
$patch$);
  if original=updated then raise exception 'Cambió la respuesta de ventas por producto'; end if;
  insert into private.eva_seller_history_rollback values('public.eva_sales_products(uuid,date,date,jsonb)',original);
  execute updated;
end $$;

create function private.eva_customer_history_date(raw text)
returns date language sql stable set search_path='' as $$
  select case when raw ~ '^\d{4}-\d{2}-\d{2}$' then raw::date
    when raw ~ '^\d{1,2}/\d{1,2}/\d{4}$' then to_date(raw,'MM/DD/YYYY') end
$$;

create function public.eva_customer_document_history(c uuid,k text,kind text,first_day date,last_day date,page integer)
returns table(id text,document jsonb)
language sql stable security definer set search_path='' as $$
  with allowed as materialized (
    select x.fields from public.customers x where (x.company_id,x.internal_id)=(c,k)
      and $3 in ('invoice','credit') and private.field_workspace(c) in ('seller','management')
      and private.customer_quick_financial_access(c,k)
  ), unique_names as (
    select distinct alias.key from allowed a cross join lateral (
      values(private.followup_name_key(a.fields->>'Name')),(private.followup_name_key(a.fields->>'Company Name'))
    ) alias(key) where nullif(alias.key,'') is not null and not exists (
      select from public.customers x where x.company_id=c and x.internal_id<>k
        and alias.key in (private.followup_name_key(x.fields->>'Name'),private.followup_name_key(x.fields->>'Company Name'))
    )
  ), synced as materialized (
    select i.internal_id id,i.payload from allowed cross join eva_sync.invoices i
    where $3='invoice' and i.company_id=c and i.payload->>'customer_id'=k
    union all
    select i.internal_id,i.payload from allowed cross join eva_sync.credit_memos i
    where $3='credit' and i.company_id=c and i.payload->>'customer_id'=k
  ), source as (
    select s.id,private.eva_sync_document($3,s.id,s.payload) doc,
      private.eva_customer_history_date(s.payload->>'transaction_date') issued
    from synced s
    union all
    select a.record_id,a.document,a.transaction_date
    from allowed cross join public.eva_transaction_archive a
    where a.company_id=c and a.kind=$3 and (a.document->>'customerId'=k or
      (nullif(a.document->>'customerId','') is null and private.followup_name_key(a.document->>'customer') in(select key from unique_names)))
      and not exists(select from synced s where s.id=a.record_id)
  )
  select s.id,s.doc from source s
  where (first_day is null or s.issued>=first_day) and (last_day is null or s.issued<=last_day)
    and not exists(select from eva_sync.document_exclusions x
      where (x.company_id,x.document_type,x.internal_id)=(c,$3,s.id))
  order by s.issued desc nulls last,s.id
  limit 26 offset greatest(0,least(page,10000))*25
$$;

create function public.eva_customer_product_history(c uuid,k text,term text,first_day date,last_day date,page integer)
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
      where (x.company_id,x.document_type,x.internal_id)=(c,'invoice',h.doc::text))
  ), purchases as (
    select h.doc::text||':'||l.line as key,h.issued,h.number,l.item_id::text code,coalesce(n.value,l.item_id::text) label,
      l.quantity,l.unit_price,l.amount,h.rep
    from compact_docs h join eva_compact.sales_details_line l on (l.company_id,l.doc)=(c,h.doc)
    left join eva_compact.dictionary n on (n.company_id,n.id)=(c,l.item_name)
    where (first_day is null or h.issued>=first_day) and (last_day is null or h.issued<=last_day)
    union all
    select p.row_key,p.sale_date,p.invoice,p.code,p.description,p.quantity,p.unit_price,p.total,p.seller
    from allowed cross join public.eva_product_sales p where (p.company_id,p.customer_id)=(c,k)
      and (first_day is null or p.sale_date>=first_day) and (last_day is null or p.sale_date<=last_day)
      and not eva_sync.product_document_excluded(c,k,p.sale_date,p.invoice)
      and not exists(select from compact_docs h where h.number=p.invoice)
  )
  select * from purchases p
  where nullif(btrim(term),'') is null or strpos(lower(concat_ws(' ',p.number,p.code,p.label,p.rep)),lower(left(term,160)))>0
  order by p.issued desc nulls last,p.key
  limit 26 offset greatest(0,least(page,10000))*25
$$;

create function public.eva_sales_trend(c uuid,first_day date,last_day date,filters jsonb,daily boolean)
returns table(period date,cents bigint,invoices integer)
language sql stable security definer set search_path='' as $$
  select case when daily then r.day else date_trunc('month',r.day::timestamp)::date end,
    sum((r.invoice->>'amount')::bigint),count(*)::integer
  from eva_compact.eva_report_rows(c,first_day,last_day) r
  where last_day-first_day between 0 and 366 and eva_compact.eva_report_filter(r.invoice,filters,c)
  group by 1 order by 1
$$;

revoke all on function private.eva_customer_history_date(text) from public,anon,authenticated,service_role;
revoke all on function public.eva_customer_document_history(uuid,text,text,date,date,integer),
  public.eva_customer_product_history(uuid,text,text,date,date,integer),
  public.eva_sales_trend(uuid,date,date,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.eva_customer_document_history(uuid,text,text,date,date,integer),
  public.eva_customer_product_history(uuid,text,text,date,date,integer),
  public.eva_sales_trend(uuid,date,date,jsonb,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
