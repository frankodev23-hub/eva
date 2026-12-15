begin;
set local lock_timeout='2s';
create table private.eva_customer_operations_rollback(signature text primary key, definition text not null);
revoke all on private.eva_customer_operations_rollback from public,anon,authenticated,service_role;
insert into private.eva_customer_operations_rollback
select signature,pg_get_functiondef(signature::regprocedure)
from unnest(array['public.eva_customer_product_history(uuid,text,text,date,date,integer)','public.eva_customer_document_history(uuid,text,text,date,date,integer)','public.eva_driver_stop_card(uuid,date,text,text)',
  'private.eva_exact_document_rows(uuid,text,text)']) signature;

create function private.eva_operational_credit(doc jsonb, issued date, today date default (now() at time zone 'America/New_York')::date)
returns boolean language sql stable set search_path='' as $$
  select coalesce(issued between today-90 and today
    and case when doc->>'balance' ~ '^-?[0-9]{1,12}$' then abs((doc->>'balance')::bigint)>0 else false end
    and nullif(btrim(doc->>'status'),'') is not null
    and lower(btrim(coalesce(doc->>'status',''))) !~ '(void|cancel|anulad|fully applied|applied in full|totalmente aplicado|aplicado en su totalidad)',false)
$$;
revoke all on function private.eva_operational_credit(jsonb,date,date) from public,anon,authenticated,service_role;

create function private.eva_credit_metadata(c uuid,k text,documents jsonb)
returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(d.value || jsonb_build_object(
    'date',coalesce(m.payload->>'transaction_date',a.document->>'date',d.value->>'date'),
    'status',coalesce(m.payload->>'status',a.document->>'status'),
    'excluded',exists(select from eva_sync.document_exclusions x
      where (x.company_id,x.document_type,x.internal_id)=(c,'credit',d.value->>'id'))
  ) order by d.ordinality),'[]'::jsonb)
  from jsonb_array_elements(documents) with ordinality d
  left join eva_sync.credit_memos m on (m.company_id,m.internal_id,m.payload->>'customer_id')=(c,d.value->>'id',k)
  left join public.eva_transaction_archive a on (a.company_id,a.record_id,a.kind)=(c,d.value->>'id','credit')
    and a.document->>'customerId'=k
$$;
revoke all on function private.eva_credit_metadata(uuid,text,jsonb) from public,anon,authenticated,service_role;

create function public.eva_customer_open_credit_status(c uuid,k text)
returns jsonb language sql stable security definer set search_path='' as $$
  select private.eva_credit_metadata(c,k,f.documents)
  from public.load_customer_financial_summary(c,k) f
  where f.kind='credits' and private.customer_quick_financial_access(c,k)
$$;
revoke all on function public.eva_customer_open_credit_status(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.eva_customer_open_credit_status(uuid,text) to authenticated;

do $patch$
declare original text; patched text;
begin
  select definition into strict original from private.eva_customer_operations_rollback where signature='private.eva_exact_document_rows(uuid,text,text)';
  patched:=replace(original,$$and (a.kind='credit' or lower$$,
    $$and (a.kind<>'credit' or private.eva_operational_credit(a.doc,private.eva_customer_history_date(a.doc->>'date')))
        and (a.kind='credit' or lower$$);
  if patched=original then raise exception 'Unexpected exact-document eligibility definition'; end if;
  execute patched;
  select definition into strict original from private.eva_customer_operations_rollback where signature='public.eva_driver_stop_card(uuid,date,text,text)';
  patched:=replace(original,$$eva_sync.filter_document_array(c,'invoice',entry.documents) else entry.documents end$$,
    $$eva_sync.filter_document_array(c,'invoice',entry.documents)
       when entry.kind='credits' then private.eva_credit_metadata(c,customer.internal_id,entry.documents)
       else entry.documents end$$);
  if patched=original then raise exception 'Unexpected driver credit snapshot definition'; end if;
  execute patched;
end $patch$;
create function public.eva_customer_document_page(c uuid,k text,kind text,first_day date,last_day date,page integer,filter text)
returns table(id text,document jsonb)
language sql stable security definer set search_path='' as $$
  with allowed as materialized (
    select x.fields from public.customers x where (x.company_id,x.internal_id)=(c,k)
      and $3 in ('invoice','credit') and (private.field_workspace(c) in ('seller','management')
        or (private.field_workspace(c)<>'driver'
          and exists(select from private.eva_employee_permissions(c,auth.uid()) p where p.collections)))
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
  ), financial as materialized (
    select s.id,private.eva_sync_document($3,s.id,s.payload) || jsonb_build_object('memo',nullif(s.payload->>'memo','')) doc,
      private.eva_customer_history_date(s.payload->>'transaction_date') issued
    from synced s
    union all
    select a.record_id,a.document || jsonb_build_object('memo',coalesce(a.document->>'memo',a.document->>'comments')),a.transaction_date
    from allowed cross join public.eva_transaction_archive a
    where a.company_id=c and a.kind=$3 and (a.document->>'customerId'=k or
      (nullif(a.document->>'customerId','') is null and private.followup_name_key(a.document->>'customer') in(select key from unique_names)))
      and not exists(select from eva_sync.invoices i where $3='invoice' and (i.company_id,i.internal_id)=(c,a.record_id))
      and not exists(select from eva_sync.credit_memos m where $3='credit' and (m.company_id,m.internal_id)=(c,a.record_id))
  ), source as (
    select f.id,f.doc,f.issued from financial f
    union all
    select h.doc::text,jsonb_build_object('id',h.doc::text,'kind',$3,'number',n.value,'date',d.value,
      'customerId',k,'customer',coalesce(a.fields->>'Company Name',a.fields->>'Name'),
      'status',s.value,'currency',cur.value,'source','commercial'),
      private.eva_customer_history_date(d.value)
    from allowed a
    join eva_compact.sales_details_header h on h.company_id=c
      and h.customer_id=case when k~'^[0-9]{1,18}$' then k::bigint end
    join eva_compact.dictionary n on (n.company_id,n.id)=(c,h.document_number)
    join eva_compact.dictionary d on (d.company_id,d.id)=(c,h.transaction_date)
    left join eva_compact.dictionary s on (s.company_id,s.id)=(c,h.status)
    left join eva_compact.dictionary cur on (cur.company_id,cur.id)=(c,h.currency)
    where n.value ilike (case when $3='invoice' then 'INV%' else 'CM%' end)
      and not exists(select from financial f where f.id=h.doc::text)
      and not exists(select from eva_sync.invoices i where $3='invoice' and (i.company_id,i.internal_id)=(c,h.doc::text))
      and not exists(select from eva_sync.credit_memos m where $3='credit' and (m.company_id,m.internal_id)=(c,h.doc::text))
  )
  select s.id,s.doc from source s
  where (first_day is null or s.issued>=first_day) and (last_day is null or s.issued<=last_day)
    and not exists(select from eva_sync.document_exclusions x
      where (x.company_id,x.document_type,x.internal_id)=(c,$3,s.id))
    and case filter
      when 'open' then case when s.doc->>'balance'~'^-?[0-9]{1,12}$' then (s.doc->>'balance')::bigint>0 else false end
      when 'paid' then lower(regexp_replace(btrim(coalesce(s.doc->>'status','')),'^.*: *','')) in
        ('paid','paid in full','pagada en su totalidad','pagado en su totalidad')
      when 'overdue' then case when s.doc->>'balance'~'^-?[0-9]{1,12}$' then (s.doc->>'balance')::bigint>0 else false end and
        private.eva_customer_history_date(s.doc->>'due') < (now() at time zone 'America/New_York')::date
      when 'available' then private.eva_operational_credit(s.doc,s.issued)
      when 'unavailable' then not private.eva_operational_credit(s.doc,s.issued)
      else filter='all' end
  order by s.issued desc nulls last,s.id
  limit 26 offset greatest(0,least(page,10000))*25
$$;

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
  where p.quantity <> 0 and (nullif(btrim(term),'') is null or strpos(lower(concat_ws(' ',p.number,p.code,p.label,p.rep)),lower(left(term,160)))>0)
  order by p.issued desc nulls last,p.key
  limit 26 offset greatest(0,least(page,10000))*25
$$;

revoke all on function public.eva_customer_document_page(uuid,text,text,date,date,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.eva_customer_document_page(uuid,text,text,date,date,integer,text) to authenticated;

create or replace function public.eva_customer_document_history(c uuid,k text,kind text,first_day date,last_day date,page integer)
returns table(id text,document jsonb)
language sql stable security definer set search_path='' as $$
  select d.id,d.document
  from public.eva_customer_document_page(c,k,kind,first_day,last_day,page,'all') d
  where private.field_workspace(c) in ('seller','management')
$$;

create function public.eva_customer_commercial_months(c uuid,k text, first_day date,last_day date)
returns table(month date,cents numeric,invoices bigint,latest date,days bigint)
language sql stable security definer set search_path='' as $$
  with scoped as materialized (
    select case when k~'^[0-9]{1,18}$' then k::bigint end id
    where last_day-first_day between 0 and 366
      and private.field_workspace(c) in ('seller','management')
      and private.customer_quick_financial_access(c,k)
  )
  select date_trunc('month',r.day::timestamp)::date,
    case when count(r.invoice->>'amount')=count(*) then sum((r.invoice->>'amount')::numeric) end,
    count(*),max(r.day),count(distinct r.day)
  from scoped
  cross join lateral eva_compact.eva_report_rows(c,first_day,last_day) r
  join eva_compact.sales_details_header h on h.company_id=c and h.doc::text=r.invoice->>'id' and h.customer_id=scoped.id
  group by 1 order by 1
$$;
revoke all on function public.eva_customer_commercial_months(uuid,text,date,date) from public,anon,authenticated,service_role;
grant execute on function public.eva_customer_commercial_months(uuid,text,date,date) to authenticated;
notify pgrst,'reload schema';
commit;
