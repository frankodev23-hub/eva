begin;
set local lock_timeout='1500ms';
CREATE OR REPLACE FUNCTION private.eva_invoice_document_filtered(c uuid, k text, kind text, first_day date, last_day date, page integer, filter text, opts jsonb)
 RETURNS TABLE(id text, document jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with allowed as materialized (
    select x.fields from public.customers x where (x.company_id,x.internal_id)=(c,k)
      and $3 in ('invoice','credit') and (private.field_workspace(c) in ('seller','management')
        or (private.field_workspace(c)<>'driver'
          and exists(select from private.eva_employee_permissions(c,auth.uid()) p where (p.collections or p.billing))))
      and private.customer_quick_financial_access(c,k)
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
    where a.company_id=c and a.kind=$3 and a.document->>'customerId'=k
      and not exists(select from eva_sync.invoices i where $3='invoice' and (i.company_id,i.internal_id)=(c,a.record_id))
      and not exists(select from eva_sync.credit_memos m where $3='credit' and (m.company_id,m.internal_id)=(c,a.record_id))
  ), source as (
    select f.id,f.doc,f.issued from financial f
    union all
    select h.doc::text,jsonb_build_object('id',h.doc::text,'kind',$3,'number',n.value,'date',d.value,
      'customerId',k,'customer',coalesce(a.fields->>'Company Name',a.fields->>'Name'),
      'status',s.value,'currency',cur.value,'location',loc.value,'source','commercial','amount',amt.cents,'terms',terms.value),
      private.eva_customer_history_date(d.value)
    from allowed a
    join eva_compact.sales_details_header h on h.company_id=c
      and h.customer_id=case when k~'^[0-9]{1,18}$' then k::bigint end
    join eva_compact.dictionary n on (n.company_id,n.id)=(c,h.document_number)
    left join eva_compact.dictionary terms on (terms.company_id,terms.id)=(c,h.terms)
    left join lateral (
      select case when count(*)=count(l.amount) then round(sum(l.amount)*100) end cents
      from eva_compact.sales_details_line l where (l.company_id,l.doc)=(h.company_id,h.doc)
    ) amt on true
    left join eva_compact.dictionary d on (d.company_id,d.id)=(c,h.transaction_date)
    left join eva_compact.dictionary s on (s.company_id,s.id)=(c,h.status)
    left join eva_compact.dictionary cur on (cur.company_id,cur.id)=(c,h.currency)
    left join eva_compact.dictionary loc on (loc.company_id,loc.id)=(c,h.location)
    where n.value ilike (case when $3='invoice' then 'INV%' else 'CM%' end)
      and not exists(select from financial f where f.id=h.doc::text)
      and not exists(select from eva_sync.invoices i where $3='invoice' and (i.company_id,i.internal_id)=(c,h.doc::text))
      and not exists(select from eva_sync.credit_memos m where $3='credit' and (m.company_id,m.internal_id)=(c,h.doc::text))
  )
  select s.id,case when private.general_sales_locations(c) is null then s.doc
    else private.general_sales_invoice(s.doc)||jsonb_build_object('kind',$3,'memo',s.doc->>'memo','source',s.doc->>'source') end from source s
  where (private.general_sales_locations(c) is null or private.general_sales_location_allowed(c,s.doc->>'location'))
    and (first_day is null or s.issued>=first_day) and (last_day is null or s.issued<=last_day)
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

  and (nullif(opts->>'reference','') is null or strpos(private.eva_document_number(s.doc->>'number'),private.eva_document_number(left(opts->>'reference',24)))>0)
  and (opts->>'dueFrom' is null or private.eva_customer_history_date(s.doc->>'due') >= (opts->>'dueFrom')::date)
  and (opts->>'dueTo' is null or private.eva_customer_history_date(s.doc->>'due') <= (opts->>'dueTo')::date)
  and (opts->>'amountMin' is null or (case when s.doc->>'amount' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (case when $3='credit' then abs((s.doc->>'amount')::numeric) else (s.doc->>'amount')::numeric end) end) >= (opts->>'amountMin')::numeric)
  and (opts->>'amountMax' is null or (case when s.doc->>'amount' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (case when $3='credit' then abs((s.doc->>'amount')::numeric) else (s.doc->>'amount')::numeric end) end) <= (opts->>'amountMax')::numeric)
  and (opts->>'balanceMin' is null or (case when s.doc->>'balance' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (s.doc->>'balance')::numeric end) >= (opts->>'balanceMin')::numeric)
  and (opts->>'balanceMax' is null or (case when s.doc->>'balance' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (s.doc->>'balance')::numeric end) <= (opts->>'balanceMax')::numeric)
  and (coalesce(opts->>'incomplete','false') <> 'true' or s.doc->>'amount' is null
       or s.doc->>'balance' is null or private.eva_customer_history_date(s.doc->>'due') is null)
  order by case opts->>'order' when 'issuedAsc' then s.issued end asc nulls last,
    case opts->>'order' when 'dueAsc' then private.eva_customer_history_date(s.doc->>'due') end asc nulls last,
    case opts->>'order' when 'amountDesc' then (case when s.doc->>'amount' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (case when $3='credit' then abs((s.doc->>'amount')::numeric) else (s.doc->>'amount')::numeric end) end) end desc nulls last,
    case opts->>'order' when 'balanceDesc' then (case when s.doc->>'balance' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (s.doc->>'balance')::numeric end) end desc nulls last,
    s.issued desc nulls last,s.id

  limit 26 offset greatest(0,least(page,10000))*25
$function$
;
CREATE OR REPLACE FUNCTION public.eva_ops_search(c uuid, exact_reference text, lookup_context text, page integer, category text)
 RETURNS TABLE(id text, kind text, document jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with permissions as materialized (
    select p.*, p.access_level in ('owner','admin') manager, private.eva_sales_seller(c) seller,
      case when lookup_context in ('billing','sales','collections') then lookup_context
        when p.access_level in ('owner','admin') or private.eva_sales_seller(c) or private.general_sales_locations(c) is not null then 'sales'
        when p.billing then 'billing' when p.collections then 'collections' end scope
    from private.eva_employee_permissions(c,auth.uid()) p where lookup_context in ('billing','sales','collections','general')
  ), reference as (
    select private.eva_document_number(exact_reference) value
    where length(exact_reference)<=64 and exists(select from permissions)
  ), keys as (
    select keys.kind,regexp_replace(value,'^(INV|CM)','') as bare_key
    from reference cross join (values ('invoice','INV'),('credit','CM')) keys(kind,prefix)
    where (category='all' or category=keys.kind) and value ~ '^(INV|CM)?[0-9]{1,18}$' and (value ~ '^[0-9]' or left(value,length(prefix))=prefix)
  ), candidates as materialized (
    select i.internal_id id,k.kind,private.eva_sync_document(k.kind,i.internal_id,i.payload) doc,true synced
    from keys k join eva_sync.invoices i on k.kind='invoice' and i.company_id=c
      and (i.internal_id=k.bare_key or private.eva_document_number(i.payload->>'document_number') like '%'||k.bare_key||'%')
    union all
    select i.internal_id,k.kind,private.eva_sync_document(k.kind,i.internal_id,i.payload),true
    from keys k join eva_sync.credit_memos i on k.kind='credit' and i.company_id=c
      and (i.internal_id=k.bare_key or private.eva_document_number(i.payload->>'document_number') like '%'||k.bare_key||'%')
    union all
    select a.record_id,k.kind,a.document,false
    from keys k join public.eva_transaction_archive a on a.company_id=c and a.kind=k.kind
      and (a.record_id=k.bare_key or private.eva_document_number(a.document->>'number') like '%'||k.bare_key||'%')
    where (a.kind<>'invoice' or not exists(select from eva_sync.invoices i where (i.company_id,i.internal_id)=(c,a.record_id)))
      and (a.kind<>'credit' or not exists(select from eva_sync.credit_memos i where (i.company_id,i.internal_id)=(c,a.record_id)))
    union all
    select h.doc::text,k.kind,jsonb_build_object('customerId',h.customer_id::text,'number',n.value,
      'source','commercial','terms',term.value,'date',dt.value,'status',st.value,'location',loc.value,'currency',cur.value),false
    from keys k
    cross join lateral (
      select z.* from eva_compact.dictionary ref join eva_compact.sales_details_header z
        on (z.company_id,z.document_number)=(ref.company_id,ref.id)
      where ref.company_id=c and ref.field='document_number' and private.eva_document_number(ref.value) like '%'||k.bare_key||'%'
      union
      select z.* from eva_compact.sales_details_header z where z.company_id=c and z.doc=k.bare_key::bigint and z.doc::text=k.bare_key
    ) h
    join eva_compact.dictionary n on (n.company_id,n.id)=(c,h.document_number) and n.field='document_number'
      and n.value like (case k.kind when 'invoice' then 'INV%' else 'CM%' end)
    left join eva_compact.dictionary term on (term.company_id,term.id)=(c,h.terms)
    left join eva_compact.dictionary dt on (dt.company_id,dt.id)=(c,h.transaction_date)
    left join eva_compact.dictionary st on (st.company_id,st.id)=(c,h.status)
    left join eva_compact.dictionary loc on (loc.company_id,loc.id)=(c,h.location)
    left join eva_compact.dictionary cur on (cur.company_id,cur.id)=(c,h.currency)
    where true
      and not exists(select from eva_sync.invoices i where (i.company_id,i.internal_id)=(c,h.doc::text))
      and not exists(select from eva_sync.credit_memos i where (i.company_id,i.internal_id)=(c,h.doc::text))
      and not exists(select from public.eva_transaction_archive a where (a.company_id,a.kind,a.record_id)=(c,k.kind,h.doc::text))
  ), authorized as (
    select d.*,p.manager,p.scope,x.internal_id customer_id,x.fields,
      coalesce(nullif(btrim(d.doc->>'location'),''),x.fields->>'Customer Location') location
    from candidates d cross join permissions p
    left join public.customers x on x.company_id=c and x.internal_id=nullif(d.doc->>'customerId','')
    where not eva_sync.document_excluded(c,d.kind,d.id)
      and (p.manager or (x.internal_id is not null and x.location_key=any(p.locations)
        and case p.scope when 'billing' then p.billing when 'collections' then p.collections
          when 'sales' then case when private.general_sales_locations(c) is not null
            then private.general_sales_location_allowed(c,d.doc->>'location')
            else p.seller and x.sales_rep_key=p.sales_rep_key and
              (nullif(btrim(d.doc->>'seller'),'') is null or private.location_key(d.doc->>'seller')=p.sales_rep_key) end
          else false end))
      and nullif(d.doc->>'customerId','') is not null
  )
  , paged as materialized (
    select * from authorized a
    order by (private.eva_document_number(a.doc->>'number')=private.eva_document_number(exact_reference)
      or a.id=exact_reference or regexp_replace(private.eva_document_number(a.doc->>'number'),'^(INV|CM)','')=exact_reference) desc,
      a.kind,a.id limit 21 offset least(10000,greatest(0,page))*20
  )
  select a.id,a.kind,
    jsonb_build_object('id',a.id,'kind',a.kind,'customerId',a.customer_id,
      'number',a.doc->>'number','date',a.doc->>'date','currency',a.doc->>'currency',
      'amount',case when a.doc->>'source'='commercial' then
         (select case when count(*)=count(l.amount) then to_jsonb(round(sum(l.amount)*100)) end
          from eva_compact.sales_details_line l where l.company_id=c and l.doc=a.id::bigint)
         else a.doc->'amount' end,'balance',a.doc->'balance','status',a.doc->>'status',
      'due',a.doc->>'due','created',a.doc->>'created','modified',a.doc->>'modified','terms',a.doc->>'terms',
      'customer',coalesce(nullif(btrim(a.doc->>'customer'),''),nullif(a.fields->>'Company Name',''),a.fields->>'Name'),
      'seller',coalesce(nullif(btrim(a.doc->>'seller'),''),a.fields->>'Sales Rep'),
      'territory',coalesce(nullif(btrim(a.doc->>'territory'),''),a.fields->>'CAD Territory'),'location',a.location,
      'routeEligible',coalesce(a.scope='billing' and a.customer_id is not null
        and lower(btrim(a.doc->>'status'))='open'
        and private.eva_archive_document_access(c,a.doc||jsonb_build_object('customerId',a.customer_id,'location',a.location),a.kind)
        and (not a.synced or a.doc->>'currency'='USD')
        and case when a.doc->>'balance' ~ '^-?[0-9]{1,12}$' then abs((a.doc->>'balance')::bigint)>0 else false end
        and (a.kind<>'credit' or private.eva_operational_credit(a.doc,private.eva_customer_history_date(a.doc->>'date')))
        and (a.kind='credit' or lower(btrim(coalesce(nullif(a.doc->>'territory',''),a.fields->>'CAD Territory','')))<>'empleado'),false))
  from paged a
  order by (private.eva_document_number(a.doc->>'number')=private.eva_document_number(exact_reference)
    or a.id=exact_reference or regexp_replace(private.eva_document_number(a.doc->>'number'),'^(INV|CM)','')=exact_reference) desc,
    a.kind,a.id

$function$
;

create function public.eva_history_page(c uuid,k text,kind text,first_day date,last_day date,page int,filter text,opts jsonb)
returns table(id text,document jsonb) language plpgsql stable security definer set search_path='' as $$
begin
 if kind not in ('invoice','credit') or page not between 0 and 10000 or filter not in ('all','paid','open','overdue','available','unavailable') then raise invalid_parameter_value; end if;
 if not coalesce(private.customer_quick_financial_access(c,k) and
   (private.field_workspace(c) in ('seller','management') or (private.field_workspace(c)<>'driver' and
   exists(select from private.eva_employee_permissions(c,auth.uid()) p where p.billing or p.collections))),false)
 then raise insufficient_privilege; end if;
 if kind='invoice' then
   return query select r.id,r.document from public.eva_customer_invoice_evidence_page(c,k,first_day,last_day,page,filter,coalesce(opts,'{}')) r;
 else
   return query select r.id,r.document from private.eva_invoice_document_filtered(c,k,'credit',first_day,last_day,page,filter,coalesce(opts,'{}')) r;
 end if;
 if not found and page=0 and filter='all' and first_day is null and last_day is null and coalesce(opts,'{}')='{}'
 and not exists(select from eva_sync.publication_history p where p.company_id=c and p.source=case kind when 'invoice' then 'invoices' else 'creditMemos' end)
 then raise no_data_found; end if;
end $$;
create function public.eva_delivery_comment_keys(c uuid,d date,s text) returns table(row_key text)
language sql stable security definer set search_path='' as $$
select distinct x.row_key from private.eva_route_comments x
where (x.company_id,x.day,x.sheet_id)=(c,d,s) and x.body ~ '[^[:space:]]'
 and private.eva_route_comment_read(c,d,s,x.row_key,x.customer_id,x.invoice)
$$;
create function private.eva_listing_match(f jsonb, mask int, wanted text) returns boolean
language sql immutable set search_path='' as $$
 select (wanted='all' or (wanted='inactive')=(regexp_replace(lower(btrim(coalesce(f->>'CAD Territory',''))),'[[:space:]]*-[[:space:]]*','-','g') in ('inactiva','inactivo-fd')))
 and not exists(select from (values(1,'CAD Territory'),(2,'Customer Location'),(4,'Terms'),(8,'Sales Rep')) x(bitmask,field)
 where (mask & bitmask)<>0 and lower(regexp_replace(coalesce(f->>x.field,''),'[[:space:]]+','','g')) in ('','-','—','--','n/a','na','null','none','sinruta','sinasignar','sinlocación','sintérminos','sinvendedor','-none-'))
$$;
revoke all on function private.eva_listing_match from public,anon,authenticated;
CREATE OR REPLACE FUNCTION public.eva_catalog_filtered(target_company uuid, query_text text, page_number integer, shared_catalog boolean, filter_location text, filter_route text, filter_seller text, filter_terms text, exclude_mask int,status_filter text)
 RETURNS TABLE(internal_id text, fields jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with viewer as materialized (select * from private.customer_catalog_scope(target_company)), input as (select private.followup_name_key(left(coalesce(query_text,''),120)) as needle),
  candidates as materialized (
    select c.internal_id,c.fields,input.needle
    from public.customers c cross join input cross join viewer
    where private.eva_listing_match(c.fields,exclude_mask,status_filter) and c.company_id=target_company
      and (viewer.workspace='management' or (viewer.workspace='seller' and c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations))
      or (viewer.workspace='other' and (shared_catalog or c.location_key=any(viewer.locations))))
      and (coalesce(filter_location,'')='' or btrim(c.fields->>'Customer Location')=filter_location)
      and (coalesce(filter_route,'')='' or btrim(c.fields->>'CAD Territory')=filter_route)
      and (coalesce(filter_seller,'')='' or btrim(c.fields->>'Sales Rep')=filter_seller)
      and (coalesce(filter_terms,'')='' or btrim(c.fields->>'Terms')=filter_terms)
      and (input.needle='' or private.catalog_index_text(c.internal_id,c.fields) like '%'||input.needle||'%'
        or (length(input.needle)>=4 and private.catalog_index_text(c.internal_id,c.fields) operator(extensions.%>) input.needle))
  ), scored as materialized (
    select c.internal_id,c.fields,case when c.needle='' then 1 else private.catalog_search_score(c.needle,c.internal_id,c.fields) end as score
    from candidates c
  )
  select s.internal_id, case when shared_catalog then jsonb_strip_nulls(jsonb_build_object(
    'Name',s.fields->'Name','Company Name',s.fields->'Company Name','CAD Territory',s.fields->'CAD Territory',
    'Customer Location',s.fields->'Customer Location','Phone',s.fields->'Phone','Terms',s.fields->'Terms','Sales Rep',s.fields->'Sales Rep'))
    else s.fields end
  from scored s where s.score>=0.40 order by s.score desc,s.internal_id
  limit 26 offset greatest(0,least(page_number,10000))*25
$function$
;
CREATE OR REPLACE FUNCTION public.eva_catalog_seller(target_company uuid, query_text text, page_number integer, filter_route text, filter_terms text, overdue_days integer, exclude_mask int,status_filter text)
 RETURNS TABLE(internal_id text, fields jsonb, overdue_count integer, overdue_cents bigint, oldest_due text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with candidates as materialized (
    select p.*,private.followup_name_key(left(coalesce(query_text,''),120)) as needle
    from private.seller_portfolio(target_company) p
    where private.eva_listing_match(p.fields,exclude_mask,status_filter) and (coalesce(filter_route,'')='' or btrim(p.fields->>'CAD Territory')=filter_route)
      and (coalesce(filter_terms,'')='' or btrim(p.fields->>'Terms')=filter_terms)

  ), portfolio as materialized (
    select c.*,case when c.needle='' then 1 else private.catalog_search_score(c.needle,c.internal_id,c.fields) end score
    from candidates c where c.needle='' or private.catalog_search_score(c.needle,c.internal_id,c.fields)>=0.40
    order by score desc,c.internal_id
    limit case when coalesce(overdue_days,0)=0 then 26 end
    offset case when coalesce(overdue_days,0)=0 then greatest(0,least(page_number,10000))*25 else 0 end
  ), cutoff as (
    select ((now() at time zone 'America/New_York')::date-greatest(1,coalesce(overdue_days,1)))::text due
  ), rows_with_balance as (
    select p.internal_id,p.fields,p.score,late.n,late.cents,late.oldest
    from portfolio p cross join cutoff
    cross join lateral (
      select count(*)::integer n,coalesce(sum(balance),0)::bigint cents,min(due) oldest
      from (
        select a.record_id,a.document->>'due' due,(a.document->>'balance')::bigint balance,a.document->>'status' status
        from public.eva_transaction_archive a
        where a.company_id=target_company and a.kind='invoice' and a.document->>'customerId'=p.internal_id
          and (a.document->>'balance')::bigint>0 and (a.document->>'due') ~ '^\d{4}-\d{2}-\d{2}$'
          and a.document->>'due'<=cutoff.due
        union all
        select distinct a.record_id,a.document->>'due',(a.document->>'balance')::bigint,a.document->>'status'
        from (select distinct key from unnest(array[private.followup_name_key(p.fields->>'Name'),
                    private.followup_name_key(p.fields->>'Company Name')]) k(key)) names
        join public.eva_transaction_archive a on a.company_id=target_company and a.kind='invoice'
          and nullif(a.document->>'customerId','') is null and private.followup_name_key(a.document->>'customer')=names.key
          and (a.document->>'balance')::bigint>0 and (a.document->>'due') ~ '^\d{4}-\d{2}-\d{2}$'
          and a.document->>'due'<=cutoff.due
        where nullif(names.key,'') is not null
          and not exists(select 1 from public.customers c where c.company_id=target_company and c.internal_id<>p.internal_id
            and (names.key=private.followup_name_key(c.fields->>'Name') or names.key=private.followup_name_key(c.fields->>'Company Name')))
      ) docs
      where btrim(regexp_replace(lower(coalesce(status,'')), '^.*:', '')) not in
        ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad')
    ) late
  )
  select r.internal_id,r.fields,r.n,r.cents,r.oldest
  from rows_with_balance r where coalesce(overdue_days,0)=0 or r.n>0
  order by r.score desc,r.internal_id
  limit 26 offset case when coalesce(overdue_days,0)>0 then greatest(0,least(page_number,10000))*25 else 0 end
$function$
;
CREATE OR REPLACE FUNCTION public.business_dashboard(target_company uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when private.company_access(target_company) in ('owner', 'admin') then
    jsonb_build_object(
      'activeCustomers',(select count(*) from public.customers x where x.company_id=target_company and private.eva_listing_match(x.fields,0,'active')),
      'receivable',(select sum(eva_sync.ev_numeric(b.payload->>'balance')) filter(where eva_sync.ev_numeric(b.payload->>'balance')>0) from eva_sync.customer_balances b where b.company_id=target_company),
      'overdue',(select sum(eva_sync.ev_numeric(b.payload->>'overdue_balance')) from eva_sync.customer_balances b where b.company_id=target_company),
      'monthCredits',(select count(*) from public.credit_drafts d where d.company_id=target_company and d.credit_date>=date_trunc('month',now() at time zone 'America/New_York')::date and d.credit_date<(date_trunc('month',now() at time zone 'America/New_York')+interval '1 month')::date),
      'customers', (select count(*) from public.customers c where c.company_id = target_company),
      'employees', count(*) filter (where m.active and r.access_level <> 'owner'),
      'sales', count(*) filter (where m.active and private.role_assignment(r.name) = 'sales'),
      'drivers', count(*) filter (where m.active and private.role_assignment(r.name) = 'driver'),
      'sales_unassigned', count(*) filter (where m.active and private.role_assignment(r.name) = 'sales' and m.sales_rep is null),
      'inactive', count(*) filter (where not m.active),
      'pending', (select count(*) from public.company_invitations i
        where i.company_id = target_company and i.expires_at > now()),
      'last_import', (select jsonb_build_object('name', i.file_name, 'date', i.imported_at)
        from public.customer_imports i where i.company_id = target_company order by i.imported_at desc limit 1)
    ) end
  from public.company_members m
  join public.company_roles r on r.company_id = m.company_id and r.id = m.role_id
  where m.company_id = target_company
$function$
;
revoke all on function public.eva_history_page from public,anon;
grant execute on function public.eva_history_page to authenticated;
revoke all on function public.eva_delivery_comment_keys from public,anon;
grant execute on function public.eva_delivery_comment_keys to authenticated;
revoke all on function public.eva_catalog_filtered from public,anon;
grant execute on function public.eva_catalog_filtered to authenticated;
revoke all on function public.eva_catalog_seller from public,anon;
grant execute on function public.eva_catalog_seller to authenticated;
-- Derived associations only. Never update draft payloads or accounting records.
create table private.eva_cm_links(
 company_id uuid not null,draft_id uuid primary key,cm_id text,cm text,
 state text not null check(state in ('confirmed','ambiguous','pending','review')),
 run_id uuid,checked_at timestamptz not null default now(),
 unique(company_id,cm_id),unique(company_id,cm)
);
alter table private.eva_cm_links enable row level security;
revoke all on private.eva_cm_links from public,anon,authenticated;
grant select on private.eva_cm_links to authenticated;
create policy cm_owner on private.eva_cm_links for select to authenticated using(
 exists(select from public.credit_drafts d where (d.id,d.company_id)=(draft_id,eva_cm_links.company_id) and d.user_id=auth.uid())
);
create view public.eva_linked_credits with(security_invoker=true) as
select d.id,d.company_id,d.user_id,d.po,d.credit_date,d.customer_name,d.updated_at,d.details,d.workflow_status,
 coalesce(d.netsuite_document_number,l.cm) netsuite_document_number,
 case when d.netsuite_document_number is null or d.netsuite_document_number=l.cm then l.cm_id end cm_id,l.state match_state
from public.credit_drafts d left join private.eva_cm_links l on (l.company_id,l.draft_id)=(d.company_id,d.id);
revoke all on public.eva_linked_credits from public,anon,authenticated;
grant select on public.eva_linked_credits to authenticated;

create index eva_cm_by_po on eva_sync.credit_memos(company_id,upper(btrim(payload->>'po_check')), (payload->>'customer_id'));
create function private.eva_match_pending_cm(c uuid,run uuid) returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 perform pg_advisory_xact_lock(hashtextextended('eva-credit-cm:'||c::text,0));
 with pending as materialized (
  select d.id,upper(btrim(d.po)) po,d.credit_date dt,d.details#>>'{submission,customerId}' cid,
    private.location_key(d.details#>>'{shops,0,fields,Customer Location}') loc,
    case when count(*)=count(v.amount) then sum(abs(v.amount)) end amount
  from public.credit_drafts d
  left join lateral jsonb_array_elements(case when jsonb_typeof(d.details->'reportLines')='array' then d.details->'reportLines' end) l on true
  cross join lateral (select eva_sync.ev_numeric(case when l->>'category'='PH' then l#>>'{cells,10}' when l->>'category' in ('Mix','MIX','GNA') then l#>>'{cells,8}' end) amount) v
  where d.company_id=c and d.workflow_status='sent' and d.netsuite_document_number is null
    and not exists(select from private.eva_cm_links x where x.draft_id=d.id and x.state='confirmed')
    and nullif(btrim(d.po),'') is not null and btrim(d.po)=btrim(d.details#>>'{submission,po}')
    and d.credit_date::text=d.details#>>'{submission,date}'
    and d.details#>>'{submission,customerId}'=d.details#>>'{shops,0,internal_id}'
  group by d.id
 ), matches as materialized (
  select d.id,m.internal_id mid,m.payload->>'document_number' cm,
   d.amount>0 and d.amount=-eva_sync.ev_numeric(m.payload->>'amount')
   and d.loc=private.location_key(m.payload->>'location')
   and m.payload->>'currency'='USD' and m.internal_id=m.payload->>'internal_id'
   and m.payload->>'document_number'~'^CM[0-9]+$'
   and not exists(select from public.credit_drafts other where other.company_id=c and other.id<>d.id and
     (upper(trim(other.netsuite_document_number))=m.payload->>'document_number' or
      (upper(btrim(other.po))=d.po and other.credit_date=d.dt and other.details#>>'{submission,customerId}'=d.cid)))
   and not exists(select from private.eva_cm_links x where x.company_id=c and (x.cm_id=m.internal_id or x.cm=m.payload->>'document_number'))
   and exists(select from eva_compact.sales_details_header h
      join eva_compact.dictionary num on (num.company_id,num.id)=(c,h.document_number)
      join eva_compact.dictionary po on (po.company_id,po.id)=(c,h.po_check)
      where h.company_id=c and h.doc=case when m.internal_id~'^[0-9]{1,18}$' then m.internal_id::bigint end
        and h.customer_id::text=d.cid and num.value=m.payload->>'document_number' and upper(trim(po.value))=d.po) ok
  from pending d join eva_sync.credit_memos m on m.company_id=c and upper(btrim(m.payload->>'po_check'))=d.po
    and m.payload->>'customer_id'=d.cid and private.eva_customer_history_date(m.payload->>'transaction_date')=d.dt
    and not eva_sync.document_excluded(c,'credit',m.internal_id)
 ), decisions as (
  select d.id,case when count(m.mid)=0 then 'pending' when count(m.mid)>1 then 'ambiguous'
    when bool_and(m.ok) then 'confirmed' else 'review' end state,min(mid) mid,min(cm) cm
  from pending d left join matches m on m.id=d.id group by d.id
 ), linked as (
  insert into private.eva_cm_links as old(company_id,draft_id,cm_id,cm,state,run_id)
  select c,id,case when state='confirmed' then mid end,case when state='confirmed' then cm end,state,run from decisions
  on conflict(draft_id) do update set cm_id=excluded.cm_id,cm=excluded.cm,state=excluded.state,run_id=excluded.run_id,checked_at=now()
    where old.state<>'confirmed' and old.state<>excluded.state
  returning state
 ) select count(*) into n from linked where state='confirmed';
 return n;
end $$;
revoke all on function private.eva_match_pending_cm from public,anon,authenticated;
create function private.eva_on_cm_publish() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform private.eva_match_pending_cm(new.company_id,new.run_id);
 return new;
end $$;
revoke all on function private.eva_on_cm_publish from public,anon,authenticated;
create trigger eva_link_cm after insert or update on eva_sync.publication_history for each row when(new.source='creditMemos') execute function private.eva_on_cm_publish();
select private.eva_match_pending_cm(co.id,(select run_id from eva_sync.publication_history p where p.company_id=co.id and source='creditMemos' order by published_at desc limit 1))
from public.companies co where co.netsuite_account='5616726';
CREATE OR REPLACE FUNCTION private.credit_report_rows_before_detail_merge(target_company uuid, target_month date)
 RETURNS TABLE(row_key text, category text, cells jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select r.row_key,r.category,
    case when r.category='PH' and d.netsuite_document_number is not null
      then jsonb_set(r.cells,'{2}',to_jsonb(d.netsuite_document_number))
      else r.cells end
  from private.credit_report_rows_before_cm_workflow(target_company,target_month) r
  left join public.eva_linked_credits d on d.company_id=target_company
    and d.id=case when split_part(r.row_key,':',1) ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
      then split_part(r.row_key,':',1)::uuid end
  where not (
    r.category='PH' and target_month=date '2026-11-01'
    and (nullif(btrim(r.cells->>2),'') is null and d.netsuite_document_number is null)
    and nullif(btrim(r.cells->>0),'') is null
    and coalesce(private.followup_name_key(r.cells->>3),'') in ('cassiano grocery','castellano grocery')
    and exists(select from public.companies c where c.id=target_company
      and c.netsuite_account='5616726' and lower(btrim(c.name))='cad import inc')
  )
$function$
;
CREATE OR REPLACE FUNCTION private.credit_report_rows_before_midway_catalog(target_company uuid, target_month date)
 RETURNS TABLE(row_key text, category text, cells jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with eva as materialized (
    select r.*, e.row_key is not null as edited,
      case when e.row_key is not null then e.expiry
        when r.category='PH' then r.cells->>8 else r.cells->>5 end as expiry,
      case when e.row_key is not null then e.lot else r.cells->>4 end as lot,
      upper(btrim(case when r.category='PH' then r.cells->>2 else d.netsuite_document_number end)) as cm,
      case when r.category='PH' then r.cells->>1 else d.credit_date::text end as credit_day,
      private.followup_name_key(case when r.category='PH' then r.cells->>7 else r.cells->>1 end) as product,
      abs(private.eva_credit_report_number(case when r.category='PH' then r.cells->>6 else r.cells->>2 end)) as quantity
    from private.credit_report_rows_before_detail_merge(target_company,target_month) r
    left join public.eva_linked_credits d on d.company_id=target_company and d.id::text=split_part(r.row_key,':',1)
      and d.credit_date>=target_month and d.credit_date<target_month+interval '1 month'
    left join public.credit_report_edits e on e.company_id=target_company and e.report_month=target_month and e.row_key=r.row_key
  ), midway as materialized (
    select m.*, private.followup_name_key(m.description) as product
    from public.credit_midway_products m where m.company_id=target_company
  ), details as materialized (
    select 'general-'||g.row_key as row_key,g.credit_date,upper(btrim(g.document_number)) as cm,
      g.fields,g.location,coalesce(nullif(btrim(g.fields->>'description'),''),g.fields->>'item') as description,
      private.followup_name_key(coalesce(nullif(btrim(g.fields->>'description'),''),g.fields->>'item')) as product,
      private.eva_credit_report_number(g.fields->>'quantity') as quantity,
      private.eva_credit_report_number(g.fields->>'unit_price') as unit_price,
      private.eva_credit_report_number(g.fields->>'total') as total
    from public.eva_general_credit_lines g where g.company_id=target_company
      and g.credit_date>=target_month and g.credit_date<target_month+interval '1 month'
      and private.followup_name_key(g.fields->>'transaction_type') in ('credit memo','nota de credito')
  ), archive as materialized (
    select a.transaction_date,upper(btrim(a.document->>'number')) as cm,
      min(nullif(btrim(a.document->>'seller'),'')) as seller
    from public.eva_transaction_archive a where a.company_id=target_company and a.kind='credit'
      and a.transaction_date>=target_month and a.transaction_date<target_month+interval '1 month'
    group by 1,2 having count(distinct nullif(btrim(a.document->>'seller'),''))<=1
  ), classified as materialized (
    select n.*, coalesce(
      case when upper(btrim(n.fields->>'item_vendor'))='PHARM2' or n.description ~* '^PH([[:space:]]|$)' then 'PH' end,
      m.category, local.category
    ) as category, m.upc, a.seller
    from details n
    left join archive a on a.cm=n.cm and a.transaction_date=n.credit_date
    left join lateral (
      select min(m.category) as category,min(m.upc) as upc from midway m
      where (m.product<>'' and m.product=regexp_replace(n.product,' producto en promocion$',''))
        or (m.code<>'' and upper(m.code)=upper(btrim(n.fields->>'item')))
      having count(distinct m.upc)=1
    ) m on true
    left join lateral (
      select min(e.category) as category from eva e
      where e.cm=n.cm and e.credit_day=n.credit_date::text and e.product<>'' and e.product=n.product
        and e.category in ('PH','Mix','GNA')
      having count(distinct e.category)=1
    ) local on true
  ), candidates as (
    select n.row_key as ns_key,e.row_key as eva_key,e.expiry,e.lot,e.cells,
      count(*) over(partition by n.row_key) as eva_count,
      count(*) over(partition by e.row_key) as ns_count
    from classified n join eva e on e.category=n.category and e.cm=n.cm
      and e.credit_day=n.credit_date::text and e.product<>'' and e.product=n.product
      and e.quantity=abs(n.quantity)
    where e.row_key not like 'general-%'
  ), matched as materialized (
    select * from candidates where eva_count=1 and ns_count=1
  )
  select n.row_key,n.category,
    case when n.category='PH' then jsonb_build_array(
      coalesce(nullif(btrim(n.fields->>'seller'),''),n.seller,m.cells->>0),
      n.credit_date,n.cm,coalesce(nullif(btrim(n.fields->>'customer'),''),m.cells->>3),
      coalesce(nullif(btrim(n.location),''),m.cells->>4),coalesce(nullif(btrim(n.fields->>'item'),''),m.cells->>5),
      coalesce(to_jsonb(n.quantity),nullif(to_jsonb(n.fields->>'quantity'),'""'::jsonb),m.cells->6),
      n.description,coalesce(direct.expiry,m.expiry,old.expiry),
      coalesce(to_jsonb(n.unit_price),nullif(to_jsonb(n.fields->>'unit_price'),'""'::jsonb),m.cells->9),
      coalesce(to_jsonb(n.total),nullif(to_jsonb(n.fields->>'total'),'""'::jsonb),m.cells->10)
    ) else jsonb_build_array(
      coalesce(n.upc,m.cells->>0),n.description,abs(n.quantity),'PIEZAS',
      coalesce(direct.lot,m.lot,old.lot),coalesce(direct.expiry,m.expiry,old.expiry),
      abs(n.unit_price),abs(n.total)
    ) end
  from classified n
  left join matched m on m.ns_key=n.row_key
  left join eva old on old.row_key=n.row_key and old.category=n.category
  left join public.credit_report_edits direct
    on direct.company_id=target_company and direct.report_month=target_month and direct.row_key=n.row_key
  where n.category is not null
  union all
  select e.row_key,e.category,e.cells from eva e
  where not exists(select from matched m where m.eva_key=e.row_key)
    and not exists(select from classified n where n.row_key=e.row_key and n.category is not null)
$function$
;
CREATE OR REPLACE FUNCTION public.credit_month_metadata_audit(target_company uuid, target_month date, target_location text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare report jsonb;
begin
 report := public.credit_month_report(target_company,target_month,target_location);
 return (select coalesce(jsonb_agg(jsonb_build_object(
 'key',r->>'key','category',r->>'category',
 'product',case when r->>'category'='PH' then r#>>'{cells,7}' else r#>>'{cells,1}' end,
 'expiry',case when r->>'category'='PH' then r#>>'{cells,8}' else r#>>'{cells,5}' end,
 'lot',case when r->>'category'='PH' then null else r#>>'{cells,4}' end,
 'day',coalesce(r->>'audit_day',r#>>'{netsuite,credit_date}',d.credit_date::text,case when r->>'category'='PH' then r#>>'{cells,1}' end),
 'document',coalesce(r->>'audit_document',r#>>'{netsuite,document_number}',d.netsuite_document_number,case when r->>'category'='PH' then r#>>'{cells,2}' end),
 'location',case when r->>'category'='PH' then r#>>'{cells,4}' else r#>>'{cells,7}' end,
 'source',coalesce(r->>'audit_origin',case when e.row_key is not null then 'EdiciÃ³n EVA' when d.id is not null then 'Registro EVA' when r->>'key' like 'general-%' then 'Reporte conciliado' else 'ImportaciÃ³n EVA' end)
 ) order by ord),'[]'::jsonb) from jsonb_array_elements(report->'rows') with ordinality t(r,ord)
 left join public.eva_linked_credits d on d.company_id=target_company and d.id::text=split_part(r->>'key',':',1)
 left join public.credit_report_edits e on e.company_id=target_company and e.report_month=target_month and e.row_key=r->>'key');
end $function$
;
CREATE OR REPLACE FUNCTION public.eva_midway_status(c uuid, period_start date, site text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '6s'
AS $function$
begin
 if private.can_manage_credit_products(c) is not true then raise exception 'Sin acceso'; end if;
 if period_start is null or extract(day from period_start)<>1 then raise exception 'Invalid month'; end if;
 return (
with master as materialized (
  select upc,code,category,case when fixed_report_price then price end price,ltrim(btrim(upc),'0') barcode from public.credit_midway_products where company_id=c
), items as materialized (
  select item_id,payload->>'item_name' code,ltrim(btrim(payload->>'upc_code'),'0') barcode,
    payload->>'is_inactive' inactive from eva_sync.items where company_id=c
), candidates as (
  select m.upc,i.* from master m join items i on i.barcode=m.barcode and m.barcode<>''
  union
  select m.upc,i.* from master m join items i on i.code=m.code and m.code<>''
), identities as (
  select m.upc,min(m.price) price,case when count(i.item_id)=1 and bool_and(coalesce(i.barcode=m.barcode and m.barcode<>'',false))
    and bool_and((select count(*)=1 from candidates x where x.item_id=i.item_id))
    then min(i.item_id) end item_id,
    min(i.code) ns_code,min(i.inactive) inactive,count(i.item_id) candidates
  from master m left join candidates i using(upc) group by m.upc
), entries as materialized (
  select m.upc,d.credit_date,upper(btrim(d.netsuite_document_number)) document,
    private.location_key(coalesce(case when jsonb_array_length(r->'cells')=9 then nullif(btrim(r#>>'{cells,7}'),'') end,d.details#>>'{shops,0,fields,Customer Location}')) loc,
    d.details#>>'{shops,0,internal_id}' customer,
    case when r#>>'{cells,2}' ~ '^[0-9]+([.][0-9]+)?$' and upper(r#>>'{cells,3}') in ('PIEZAS','PCS','PIECES')
      then (r#>>'{cells,2}')::numeric end qty,
    nullif(btrim(r#>>'{cells,4}'),'') is null or nullif(btrim(r#>>'{cells,5}'),'') is null incomplete
  from public.eva_linked_credits d
  cross join lateral jsonb_array_elements(case when jsonb_typeof(d.details->'reportLines')='array' then d.details->'reportLines' else '[]'::jsonb end) r
  join master m on m.barcode=ltrim(btrim(r#>>'{cells,0}'),'0') and m.category=r->>'category'
  where d.company_id=c and d.credit_date>=period_start and d.credit_date<period_start+interval '1 month'
), wanted as (
  select upc,document,credit_date,customer,loc,count(*) records,sum(qty) qty,
    count(*) filter(where incomplete or qty is null or loc is null) missing, bool_and(qty is not null) known
  from entries where nullif(btrim(site),'') is null or loc=private.location_key(site)
  group by 1,2,3,4,5
), documents as materialized (
  select w.*,i.item_id,cm.doc from wanted w join identities i using(upc)
  left join lateral (
    select min(h.doc) doc
    from eva_sync.credit_memos n join eva_compact.sales_details_header h
      on h.company_id=c and h.doc=case when n.internal_id ~ '^[0-9]{1,18}$' then n.internal_id::bigint end
    join eva_compact.dictionary k on (k.company_id,k.id)=(c,h.transaction_type) and k.value='Credit Memo'
    where n.company_id=c and upper(btrim(n.payload->>'document_number'))=w.document and w.document<>''
      and n.payload->>'customer_id'=w.customer and h.customer_id::text=w.customer
      and private.eva_customer_history_date(n.payload->>'transaction_date')=w.credit_date
      and private.location_key(n.payload->>'location')=w.loc
      and not exists(select from eva_sync.document_exclusions x where (x.company_id,x.document_type,x.internal_id)=(c,'credit',n.internal_id))
    having count(*)=1
  ) cm on i.item_id is not null
), comparison as (
  select d.*,ns.pieces from documents d left join lateral (
    select sum(abs(l.quantity)) pieces from eva_compact.current_sales_detail_lines l
    left join eva_compact.dictionary u on (u.company_id,u.id)=(c,l.units)
    where (l.company_id,l.doc,l.item_id)=(c,d.doc,case when d.item_id ~ '^[0-9]{1,18}$' then d.item_id::bigint end)
    having bool_and(coalesce(u.value='Pieces',false)) and count(l.quantity)=count(*)
  ) ns on true
), totals as (
  select upc,sum(records) records,sum(qty) qty,sum(missing) missing,
    count(*) filter(where pieces is null or not known) pending,
    count(*) filter(where known and pieces<>qty) differences, sum(pieces) pieces
  from comparison group by upc
)
select coalesce(jsonb_agg(to_jsonb(i)||coalesce(to_jsonb(t),'{}'::jsonb) order by i.upc),'[]'::jsonb)
from identities i left join totals t using(upc)
 );
end $function$
;
commit;
