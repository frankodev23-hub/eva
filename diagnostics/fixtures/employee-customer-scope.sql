-- Offline PGlite only. Selected reader definitions at 21b210f. No production records.
create table public.companies(id uuid,name text,netsuite_account text);
create table public.company_roles(id uuid,company_id uuid,name text,access_level text);
create table public.departments(id uuid,company_id uuid,name text);
create table public.company_members(company_id uuid,user_id uuid,email text,role_id uuid,department_id uuid,active boolean,customer_location text,sales_rep text,operational_roles text[],additional_role_ids uuid[],additional_locations text[]);
create table public.customers(company_id uuid,internal_id text,fields jsonb,updated_at timestamp with time zone,location_key text,sales_rep_key text);
create table public.customer_followups(id uuid,company_id uuid,internal_id text,author_id uuid,body text,kind text,due_at timestamp with time zone,assignee_id uuid,completed_at timestamp with time zone,attachment_path text,attachment_name text,created_at timestamp with time zone,shared_notification boolean);
create table public.route_catalog(company_id uuid,kind text,label text,territory text,resource_id uuid,display_name text,resource_active boolean,plate text,usual_driver_id uuid);
create table public.customer_notifications(followup_id uuid,company_id uuid,recipient_id uuid,due_at timestamp with time zone,completed_at timestamp with time zone,read_at timestamp with time zone);
create table public.company_location_settings(company_id uuid,location text,location_code text,address text);
create table public.receivables_snapshots(company_id uuid,user_id uuid,scope text,payload jsonb,updated_at timestamp with time zone);
create table public.driver_route_assignments(company_id uuid,user_id uuid,route_label text,resource_id uuid);
create table public.driver_delivery_results(company_id uuid,driver_id uuid,delivery_day date,sheet_id text,row_key text,customer text,invoice text,route text,outcome text,payment text,amount numeric(12,2),notes text,returned boolean,complaint boolean,updated_at timestamp with time zone,receipt bytea,receipt_type text,receipt_name text,payment_reference text);
create table public.sales_invoice_months(company_id uuid,month date,updated_at timestamp with time zone,invoices jsonb);
create table public.customer_financial_snapshots(company_id uuid,customer_id text,user_id uuid,kind text,documents jsonb,queried_at timestamp with time zone);
create table public.company_credit_cache(company_id uuid,queried_at timestamp with time zone,documents jsonb);
create table public.eva_transaction_archive(company_id uuid,kind text,record_id text,transaction_date date,document jsonb);
create table public.eva_transaction_archive_state(company_id uuid,completed_at timestamp with time zone,starts_on date,ends_on date);
create table public.eva_product_sales(company_id uuid,row_key text,sale_date date,invoice text,customer text,customer_id text,code text,description text,quantity numeric(18,6),unit_price numeric(12,2),total numeric(14,2),seller text,raw_values jsonb);
create table private.delivery_sheets(company_id uuid,id uuid,name text,route_day date,sheet jsonb,sheet_order bigint);
create table eva_sync.sync_runs(company_id uuid,id uuid,job_id uuid,source text,started_at timestamp with time zone,finished_at timestamp with time zone,status text,expected_rows bigint,received_rows bigint,bytes bigint,charset text,completeness_verified boolean,stage_manifest text);
create table eva_sync.staging_rows(company_id uuid,run_id uuid,batch_no integer,row_key jsonb,payload jsonb);
create table eva_sync.invoices(company_id uuid,run_id uuid,source text,payload jsonb,internal_id text,updated_at timestamp with time zone);
create table eva_sync.credit_memos(company_id uuid,run_id uuid,source text,payload jsonb,internal_id text,updated_at timestamp with time zone);
create table eva_sync.payments(company_id uuid,run_id uuid,source text,payload jsonb,internal_id text,updated_at timestamp with time zone);
create table eva_sync.items(company_id uuid,run_id uuid,source text,payload jsonb,item_id text,updated_at timestamp with time zone);
create table eva_sync.customer_balances(company_id uuid,run_id uuid,source text,payload jsonb,customer_id text,updated_at timestamp with time zone);
create table eva_sync.payment_applications(company_id uuid,run_id uuid,source text,payload jsonb,payment_id text,applied_transaction_id text,line_unique_key text,applied_link_type text,updated_at timestamp with time zone);
create table eva_sync.publication_pilot(company_id uuid,source text,run_id uuid,published_at timestamp with time zone,result jsonb);
create table eva_compact.dictionary(company_id uuid,id integer,field text,value text);
create table eva_compact.import_blocks(company_id uuid,source text,date_from date,date_to date,manifest_sha256 text,row_count bigint,committed_at timestamp with time zone);
create table eva_compact.sales_details_header(company_id uuid,doc bigint,document_number integer,transaction_date integer,created_at integer,last_modified_at integer,customer_name integer,customer_id bigint,sales_rep integer,sales_rep_id bigint,status integer,terms integer,location integer,location_id bigint,currency integer,posting_period integer,created_from integer,territory integer,customer_location integer,po_check integer,transaction_type integer);
create table eva_compact.sales_details_line(company_id uuid,doc bigint,line bigint,amount numeric,quantity numeric,transaction_quantity numeric,estimated_cost numeric,estimated_gross_profit numeric,gross_profit_margin integer,estimated_unit_cost numeric,cost_estimate_type integer,price_level integer,item_name integer,item_id bigint,units integer,unit_price numeric);
create table eva_compact.sales_reporting_months(company_id uuid,month_start date,block_count bigint,last_block_at timestamp with time zone,invoices jsonb,built_at timestamp with time zone);
create table eva_sync.unapplied_payments(company_id uuid,payment_id text,customer_id text,payload jsonb,active boolean,last_seen_run uuid,updated_at timestamp with time zone);
create table eva_sync.open_balance_seen(company_id uuid,source text,internal_id text,last_seen_run uuid,modified timestamp without time zone,amount_paid text,amount_remaining text);
create table eva_sync.publication_history(company_id uuid,source text,run_id uuid,published_at timestamp with time zone,result jsonb);
create table eva_compact.reporting_invoice_rows(company_id uuid,month_start date,sale_day date,document_id text,invoice jsonb);
create table eva_compact.reporting_indexed_months(company_id uuid,month_start date,built_at timestamp with time zone);
create table eva_sync.document_events(event_key text,company_id uuid,account text,origin text,document_type text,document_number text,effective_at timestamp with time zone,received_at timestamp with time zone,last_review_at timestamp with time zone,last_seen_at timestamp with time zone,internal_id text,decision text,evidence jsonb);
create table eva_sync.document_exclusions(company_id uuid,document_type text,internal_id text,customer_id text,first_affected_day date,financial_day date,event_key text);
create table eva_compact.kpi_month_generation(company_id uuid,month_start date,built_at timestamp with time zone,exclusions jsonb,daily_enabled boolean,monthly_enabled boolean);
create table eva_compact.kpi_rollup(company_id uuid,month_start date,grain text,first_day date,last_day date,raw_customer text,seller_name text,seller_key text,location_name text,raw_route text,payment_method text,amount numeric,invoice_count bigint);
create table eva_compact.kpi_common_result(company_id uuid,slot text,first_day date,last_day date,generation jsonb,payload jsonb);
create table eva_compact.sales_live_checkpoint(company_id uuid,modified_day date,observed_at timestamp with time zone,run_id uuid,baseline_day date,baseline_at timestamp with time zone,baseline_run uuid,priority_day date,priority_at timestamp with time zone,priority_run uuid);
create table private.eva_route_dispatch(company_id uuid,day date,sheet_id text,driver_id uuid,resource_id uuid,driver_label text);
create table private.eva_route_activity(id bigint,company_id uuid,day date,sheet_id text,row_key text,actor_id uuid,driver_id uuid,followup_id uuid,kind text,details jsonb,recorded_at timestamp with time zone);
create table private.eva_route_cancellations(company_id uuid,day date,sheet_id text,driver_id uuid,resource_id uuid,actor_id uuid,cancelled_at timestamp with time zone);
create table private.eva_customer_notes(id uuid,company_id uuid,customer_id text,body text,origin text,created_at timestamp with time zone,author_id uuid,batch text);
create table private.eva_score_policy(version integer,effective_at timestamp with time zone,settings jsonb);
create table private.eva_score_current(company_id uuid,customer_id text,policy_version integer,evaluated_at timestamp with time zone,metrics jsonb);
create table private.eva_score_history(company_id uuid,customer_id text,business_day date,policy_version integer,evaluated_at timestamp with time zone,metrics jsonb);
create table private.eva_intelligence_policies(company_id uuid,model text,version integer,approved_at timestamp with time zone,created_at timestamp with time zone,rules jsonb);
create table private.eva_intelligence_snapshots(company_id uuid,model text,policy_version integer,customer_id text,source_run_id uuid,period_start date,period_end date,evaluated_at timestamp with time zone,score smallint,coverage numeric(5,2),factors jsonb,reliability text,provisional boolean,basis jsonb);
create table private.eva_intelligence_queue(company_id uuid,model text,policy_version integer,customer_id text,source_run_id uuid,queued_at timestamp with time zone,processed_at timestamp with time zone);
create table private.eva_open_cert_attempts(company_id uuid,id uuid,holder uuid,started_at timestamp with time zone,finished_at timestamp with time zone,run_id uuid,published_at timestamp with time zone,evidence jsonb,reasons text[],documents integer,certified_at timestamp with time zone,attestation jsonb,protected_documents jsonb,documentary_fingerprints jsonb);
create table private.eva_201_release_gates(company_id uuid,rolling_year boolean,verified_history boolean,extra_receipts boolean);
create table private.eva_financial_company_timezone(company_id uuid,zone text);
CREATE OR REPLACE FUNCTION public.eva_catalog_filtered(target_company uuid, query_text text, page_number integer, shared_catalog boolean, filter_location text, filter_route text, filter_seller text, filter_terms text, exclude_mask integer, status_filter text)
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
CREATE OR REPLACE FUNCTION public.filtered_customer_catalog(target_company uuid, query_text text, page_number integer, shared_catalog boolean, filter_location text, filter_route text, filter_seller text, filter_terms text)
 RETURNS TABLE(internal_id text, fields jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with viewer as materialized (select * from private.customer_catalog_scope(target_company)), input as (select private.followup_name_key(left(coalesce(query_text,''),120)) as needle),
  candidates as materialized (
    select c.internal_id,c.fields,input.needle
    from public.customers c cross join input cross join viewer
    where c.company_id=target_company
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
CREATE OR REPLACE FUNCTION public.customer_catalog_filter_options(target_company uuid, shared_catalog boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with viewer as materialized (select * from private.customer_catalog_scope(target_company)), visible as materialized (
    select c.fields from public.customers c cross join viewer
    where c.company_id=target_company
      and (viewer.workspace='management' or (viewer.workspace='seller' and c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations))
      or (viewer.workspace='other' and (shared_catalog or c.location_key=any(viewer.locations))))
  )
  select jsonb_build_object(
    'location', coalesce(jsonb_agg(distinct btrim(fields->>'Customer Location') order by btrim(fields->>'Customer Location'))
      filter (where nullif(btrim(fields->>'Customer Location'),'') is not null), '[]'::jsonb),
    'route', coalesce(jsonb_agg(distinct btrim(fields->>'CAD Territory') order by btrim(fields->>'CAD Territory'))
      filter (where nullif(btrim(fields->>'CAD Territory'),'') is not null), '[]'::jsonb),
    'seller', coalesce(jsonb_agg(distinct btrim(fields->>'Sales Rep') order by btrim(fields->>'Sales Rep'))
      filter (where nullif(btrim(fields->>'Sales Rep'),'') is not null), '[]'::jsonb),
    'terms', coalesce(jsonb_agg(distinct btrim(fields->>'Terms') order by btrim(fields->>'Terms'))
      filter (where nullif(btrim(fields->>'Terms'),'') is not null), '[]'::jsonb)
  ) from visible
$function$
;
CREATE OR REPLACE FUNCTION public.customer_dashboard_counts(target_company uuid, full_catalog boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with viewer as materialized (select * from private.customer_catalog_scope(target_company))
  select jsonb_build_object('customers',count(*),'locations',count(distinct nullif(c.location_key,'')),
    'routes',count(distinct nullif(btrim(c.fields->>'CAD Territory'),'')),
    'withoutSeller',count(*) filter(where nullif(c.sales_rep_key,'') is null))
  from public.customers c cross join viewer where c.company_id=target_company
    and (viewer.workspace='management' or (viewer.workspace='seller' and c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations))
      or (viewer.workspace='other' and (full_catalog or c.location_key=any(viewer.locations))))
$function$
;
CREATE OR REPLACE FUNCTION public.resolve_sales_customer(target_company uuid, customer_name text)
 RETURNS TABLE(internal_id text, fields jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.internal_id,c.fields from public.customers c
  cross join private.customer_catalog_scope(target_company) viewer
  where c.company_id=target_company and nullif(private.followup_name_key(customer_name),'') is not null
    and (private.followup_name_key(c.fields->>'Name')=private.followup_name_key(customer_name)
      or private.followup_name_key(c.fields->>'Company Name')=private.followup_name_key(customer_name))
    and (viewer.workspace='management' or (viewer.workspace='seller' and c.sales_rep_key=viewer.rep)
      or (viewer.workspace='other' and c.location_key=any(viewer.locations)))
  limit 2
$function$
;
CREATE OR REPLACE FUNCTION private.catalog_customer_page(target_company uuid, query_text text, page_number integer, full_access boolean)
 RETURNS TABLE(internal_id text, fields jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  needle text := private.followup_name_key(left(query_text, 120));
  result_offset integer := greatest(0, least(page_number, 10000)) * 25;
begin
  if private.company_access(target_company) is null then
    return;
  end if;

  if needle = '' then
    return query select c.internal_id, c.fields
      from public.customers c
      where c.company_id = target_company
        and (not full_access and private.general_sales_locations(target_company) is null and private.field_workspace(target_company) in ('management','other') or private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key))
      order by c.internal_id limit 26 offset result_offset;
    return;
  end if;

  return query
    with candidates as materialized (
      select c.internal_id, c.fields
      from public.customers c
      where c.company_id = target_company
        and (
          private.catalog_index_text(c.internal_id, c.fields) like '%' || needle || '%'
          or (length(needle) >= 4 and private.catalog_index_text(c.internal_id, c.fields)
            operator(extensions.%>) needle)
        )
        and (not full_access and private.general_sales_locations(target_company) is null and private.field_workspace(target_company) in ('management','other') or private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key))
    ), scored as materialized (
      select c.internal_id, c.fields,
        private.catalog_search_score(needle, c.internal_id, c.fields) as score
      from candidates c
    )
    select c.internal_id, c.fields from scored c
    where c.score >= 0.40
    order by c.score desc, c.internal_id limit 26 offset result_offset;
end
$function$
;
CREATE OR REPLACE FUNCTION public.eva_customer_comment_history(c uuid, k text)
 RETURNS TABLE(id uuid, body text, origin text, created_at timestamp with time zone, author_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select n.id,n.body,n.origin,n.created_at,n.author_id
  from public.customers x join private.eva_customer_notes n on (n.company_id,n.customer_id)=(x.company_id,x.internal_id)
  where (x.company_id,x.internal_id)=(c,k) and private.can_read_customer(c,x.location_key,x.sales_rep_key)
  order by n.created_at desc,n.id
$function$
;
CREATE OR REPLACE FUNCTION public.eva_commercial_read(c uuid, customers text[])
 RETURNS TABLE(customer_id text, score smallint, policy_version integer, period_start date, period_end date, evaluated_at timestamp with time zone, provisional boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
begin
  if auth.uid() is null or not exists (
    select from private.eva_employee_permissions(c,auth.uid()) p where p.workspace<>'driver'
  ) then
    raise exception using errcode='42501',message='Commercial evaluation outside your access.';
  end if;
  if cardinality(customers)>100 then
    raise exception using errcode='22023',message='Commercial evaluation batches allow up to 100 customers.';
  end if;
  return query
    select x.internal_id,s.score,s.policy_version,s.period_start,s.period_end,s.evaluated_at,s.provisional
    from public.customers x
    join lateral (
      select z.score,z.policy_version,z.period_start,z.period_end,z.evaluated_at,z.provisional
      from private.eva_intelligence_snapshots z
      join private.eva_intelligence_policies p
        on (p.company_id,p.model,p.version)=(z.company_id,z.model,z.policy_version)
      where (z.company_id,z.model,z.customer_id)=(c,'commercial',x.internal_id)
        and p.approved_at<=now()
      order by z.evaluated_at desc,z.policy_version desc,z.source_run_id desc
      limit 1
    ) s on true
    where x.company_id=c and x.internal_id=any(customers)
      and private.eva_employee_customer_keys(c,auth.uid(),x.location_key,x.sales_rep_key);
end $function$
;
CREATE OR REPLACE FUNCTION public.eva_history_page(c uuid, k text, kind text, first_day date, last_day date, page integer, filter text, opts jsonb)
 RETURNS TABLE(id text, document jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$
;
CREATE OR REPLACE FUNCTION public.eva_customer_document_page(c uuid, k text, kind text, first_day date, last_day date, page integer, filter text)
 RETURNS TABLE(id text, document jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      'status',s.value,'currency',cur.value,'location',loc.value,'source','commercial'),
      private.eva_customer_history_date(d.value)
    from allowed a
    join eva_compact.sales_details_header h on h.company_id=c
      and h.customer_id=case when k~'^[0-9]{1,18}$' then k::bigint end
    join eva_compact.dictionary n on (n.company_id,n.id)=(c,h.document_number)
    join eva_compact.dictionary d on (d.company_id,d.id)=(c,h.transaction_date)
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
  order by s.issued desc nulls last,s.id
  limit 26 offset greatest(0,least(page,10000))*25
$function$
;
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
CREATE OR REPLACE FUNCTION public.eva_customer_document_history(c uuid, k text, kind text, first_day date, last_day date, page integer)
 RETURNS TABLE(id text, document jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select d.id,d.document
  from public.eva_customer_document_page(c,k,kind,first_day,last_day,page,'all') d
  where private.field_workspace(c) in ('seller','management')
$function$
;
CREATE OR REPLACE FUNCTION public.eva_customer_commercial_months(c uuid, k text, first_day date, last_day date)
 RETURNS TABLE(month date, cents numeric, invoices bigint, latest date, days bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
CREATE OR REPLACE FUNCTION public.read_eva_customer_documents(target_company uuid, target_customer text, document_kind text, page_number integer)
 RETURNS TABLE(id text, document jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with permitted as (
    select c.fields from public.customers c where c.company_id=target_company and c.internal_id=target_customer
      and private.field_workspace(target_company) in ('seller','management')
      and private.customer_quick_financial_access(target_company,target_customer)
  ), names as (
    select distinct private.followup_name_key(raw.name) as key from permitted p
    cross join lateral unnest(array[p.fields->>'Name',p.fields->>'Company Name']) raw(name)
    where nullif(private.followup_name_key(raw.name),'') is not null
      and not exists(select 1 from public.customers other where other.company_id=target_company
        and other.internal_id<>target_customer and private.followup_name_key(raw.name) in
        (private.followup_name_key(other.fields->>'Name'),private.followup_name_key(other.fields->>'Company Name')))
  )
  select a.record_id,case when private.general_sales_locations(target_company) is null then a.document else private.general_sales_invoice(a.document) end from public.eva_transaction_archive a
  where a.company_id=target_company and document_kind in ('invoice','credit') and a.kind=document_kind and not eva_sync.document_excluded(target_company,a.kind,a.record_id)
    and exists(select 1 from permitted)
    and (private.general_sales_locations(target_company) is null or private.general_sales_location_allowed(target_company,a.document->>'location'))
    and (a.document->>'customerId'=target_customer or
      (nullif(a.document->>'customerId','') is null and private.followup_name_key(a.document->>'customer') in(select key from names)))
  order by a.transaction_date desc,a.record_id
  limit 26 offset greatest(0,least(page_number,10000))*25
$function$
;
CREATE OR REPLACE FUNCTION public.eva_customer_open_credit_status(c uuid, k text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.eva_credit_metadata(c,k,f.documents)
  from public.load_customer_financial_summary(c,k) f
  where f.kind='credits' and private.customer_quick_financial_access(c,k)
$function$
;
CREATE OR REPLACE FUNCTION public.eva_customer_product_history(c uuid, k text, term text, first_day date, last_day date, page integer)
 RETURNS TABLE(row_key text, sale_date date, invoice text, code text, description text, quantity numeric, unit_price numeric, total numeric, seller text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
CREATE OR REPLACE FUNCTION public.eva_customer_sales_today(target_company uuid, target_customer text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with scope as materialized (
    select (now() at time zone 'America/New_York')::date today
    where private.customer_quick_financial_access(target_company,target_customer)
  ), facts as (
    select s.invoice
    from scope
    cross join lateral eva_compact.eva_report_rows(target_company,today,today) s
    join eva_compact.sales_details_header h on h.company_id=target_company
      and h.doc::text=s.invoice->>'id'
      and h.customer_id=case when target_customer~'^[0-9]{1,18}$' then target_customer::bigint end
  )
  select jsonb_build_object('day',scope.today,'sync',public.eva_sales_live_status(target_company),
    'count',(select count(*) from facts),
    'cents',(select coalesce(sum((invoice->>'amount')::numeric),0) from facts))
  from scope
$function$
;
CREATE OR REPLACE FUNCTION public.read_eva_customer_products(target_company uuid, target_customer text, search_term text, from_day date, to_day date, page_offset integer)
 RETURNS SETOF eva_product_sales
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.* from public.eva_product_sales p
  where p.company_id=target_company and p.customer_id=target_customer and not eva_sync.product_document_excluded(target_company,p.customer_id,p.sale_date,p.invoice)
    and private.customer_quick_financial_access(target_company,target_customer)
    and (from_day is null or p.sale_date>=from_day) and (to_day is null or p.sale_date<=to_day)
    and (coalesce(search_term,'')='' or strpos(lower(concat_ws(' ',p.code,p.description,p.invoice,p.seller)),lower(left(search_term,160)))>0)
  order by p.sale_date desc,p.row_key limit 26 offset greatest(0,page_offset)
$function$
;
CREATE OR REPLACE FUNCTION public.can_read_customer_finances(target_company uuid, target_customer text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.customer_quick_financial_access(target_company,target_customer)
$function$
;
CREATE OR REPLACE FUNCTION public.load_customer_financial_summary(target_company uuid, target_customer text)
 RETURNS TABLE(kind text, documents jsonb, queried_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not coalesce(private.customer_quick_financial_access(target_company,target_customer),false) then return; end if;
 return query select s.kind,case when s.kind='invoices' then eva_sync.filter_document_array(target_company,'invoice',s.documents) else s.documents end,s.queried_at from public.load_customer_financial_summary_pre2886(target_company,target_customer) s;
 return query select 'unappliedPayments'::text,coalesce((select jsonb_agg(jsonb_build_object('number',p.payload->>'payment_number','id',p.payment_id,'cents',-round((p.payload->>'unapplied_amount')::numeric*100)::bigint,'pending_verification',p.last_seen_run is distinct from s.run_id)) from eva_sync.unapplied_payments p where p.company_id=target_company and p.customer_id=target_customer and p.active),'[]'::jsonb),s.published_at from eva_sync.publication_pilot s where s.company_id=target_company and s.source='unappliedPayments';
end $function$
;
CREATE OR REPLACE FUNCTION public.eva_receivables_portfolio(c uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
declare viewer record; capture record; result jsonb;
begin
  select * into viewer from private.eva_employee_permissions(c,auth.uid());
  if private.receivables_snapshot_scope(c) is null then
    raise exception using errcode='42501', message='Sin acceso a Cobranzas.';
  end if;
  if viewer.access_level not in ('owner','admin') and coalesce(cardinality(viewer.locations),0)=0 then
    raise exception using errcode='42501', message='No tienes locaciones autorizadas.';
  end if;
  select * into capture from eva_sync.publication_pilot where company_id=c and source='openInvoices';
  if not found then return null; end if;
  with authorized_customers as materialized (
    select x.internal_id,x.fields,x.location_key from public.customers x
    where x.company_id=c and (viewer.access_level in ('owner','admin') or x.location_key=any(viewer.locations))
  ), open_documents as materialized (
    select i.internal_id, i.payload, x.internal_id customer_id, x.fields,
      eva_sync.ev_numeric(i.payload->>'amount_remaining') balance
    from eva_sync.open_balance_seen s
    join eva_sync.invoices i on (i.company_id,i.internal_id)=(s.company_id,s.internal_id)
    join authorized_customers x on x.internal_id=i.payload->>'customer_id'
    where s.company_id=c and s.source='openInvoices' and s.last_seen_run=capture.run_id
      and i.payload->>'currency'='USD'
      and lower(btrim(regexp_replace(coalesce(i.payload->>'status',''), '^.*:', ''))) in ('open','abierta','abierto','partially paid','parcialmente pagada')
      and not eva_sync.document_excluded(c,'invoice',i.internal_id)
  ), grouped as (
    select customer_id,fields,jsonb_agg(jsonb_build_object(
      'id',internal_id,'number',payload->>'document_number','balance',round(balance*100)::bigint,
      'created',coalesce(private.legacy_route_date(split_part(payload->>'created_at',' ',1))::text,''),
      'due',coalesce(private.legacy_route_date(payload->>'due_date')::text,''),'daysOpen',''
    ) order by internal_id) invoices from open_documents where balance>0 group by customer_id,fields
  )
  select jsonb_build_object('updated',capture.published_at,
    'provisional',not coalesce((capture.result->>'completeness_verified')::boolean,false),
    'missing',case when viewer.access_level in ('owner','admin') then coalesce((capture.result->>'missing_retained')::integer,0) else 0 end,
    'locations',coalesce((select jsonb_agg(location order by location) from (
      select distinct nullif(btrim(fields->>'Customer Location'),'') location from authorized_customers
    ) l where location is not null),'[]'::jsonb),
    'customers',coalesce(jsonb_agg(jsonb_build_object('id',customer_id,
      'name',coalesce(nullif(fields->>'Name',''),fields->>'Company Name',customer_id),
      'location',coalesce(btrim(fields->>'Customer Location'),''),'seller',coalesce(fields->>'Sales Rep',''),
      'route',coalesce(fields->>'CAD Territory',''),'invoices',invoices)),'[]'::jsonb))
  into result from grouped;
  return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.eva_receivables_delivery_plan(c uuid, d date)
 RETURNS TABLE(sheet_id text, route text, driver text, vehicle text, customer_id text, customer text, outcome text, documents jsonb, reports jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
declare viewer record;
begin
  select * into viewer from private.eva_employee_permissions(c,auth.uid());
  if private.receivables_snapshot_scope(c) is null or
    (viewer.access_level not in ('owner','admin') and coalesce(cardinality(viewer.locations),0)=0) then
      raise exception using errcode='42501', message='Sin acceso a entregas.';
  end if;
  return query
  with assignments as (
    select a.sheet_id,a.resource_id,a.driver_label,false cancelled
    from private.eva_route_dispatch a where (a.company_id,a.day)=(c,d)
    union all
    select cancelled.sheet_id,cancelled.resource_id,null::text,true
    from (
      select distinct on (z.sheet_id) z.sheet_id,z.resource_id
      from private.eva_route_cancellations z where (z.company_id,z.day)=(c,d)
        and not exists(select from private.eva_route_dispatch a where (a.company_id,a.day,a.sheet_id)=(c,d,z.sheet_id))
      order by z.sheet_id,z.cancelled_at desc
    ) cancelled
  )
  select a.sheet_id,f.sheet#>>'{header,route}',
    coalesce(driver_catalog.display_name,a.driver_label,f.sheet#>>'{header,driver}'),
    f.sheet#>>'{header,vehicle}',x.internal_id,coalesce(x.fields->>'Name',x.fields->>'Company Name',x.internal_id),
    case when a.cancelled then 'cancelled'
      when bool_and(report.outcome is not distinct from 'delivered') filter(where stop.doc->>'kind'='INVOICE') then 'delivered'
      when bool_or(report.outcome in ('partial','delivered')) then 'partial'
      when bool_or(report.outcome='failed') then 'failed'
      when bool_or(activity.kind='issue') then 'issue'
      when bool_or(activity.kind='rescheduled') then 'rescheduled'
      when bool_or(activity.kind='arrived') then 'arrived'
      when bool_or(activity.kind='en_route') then 'en_route'
      else 'pending' end,
    jsonb_agg(jsonb_build_object('number',stop.doc->>'document','type',stop.doc->>'kind') order by stop.position),
    coalesce(jsonb_agg(jsonb_build_object('payment',report.payment,'amount',report.amount,'notes',report.notes,
      'returned',report.returned,'complaint',report.complaint)) filter(where report.outcome is not null),'[]'::jsonb)
  from assignments a
  join private.delivery_sheets f on f.company_id=c and f.route_day=d and f.sheet->>'id'=a.sheet_id
  left join public.route_catalog driver_catalog on (driver_catalog.company_id,driver_catalog.resource_id)=(c,a.resource_id)
  cross join lateral jsonb_array_elements(f.sheet->'rows') with ordinality stop(doc,position)
  join public.customers x on x.company_id=c and x.internal_id=private.eva_delivery_document_customer(c,stop.doc)
    and (viewer.access_level in ('owner','admin') or x.location_key=any(viewer.locations))
  left join lateral (
    select r.outcome,r.payment,r.amount,r.notes,r.returned,r.complaint from public.driver_delivery_results r
    where (r.company_id,r.delivery_day,r.sheet_id,r.row_key,r.invoice)=(c,d,a.sheet_id,stop.doc->>'key',stop.doc->>'document')
    order by r.updated_at desc limit 1
  ) report on true
  left join lateral (
    select r.kind from private.eva_route_activity r
    where (r.company_id,r.day,r.sheet_id,r.row_key)=(c,d,a.sheet_id,stop.doc->>'key')
      and r.kind in ('issue','rescheduled','arrived','en_route')
    order by r.id desc limit 1
  ) activity on true
  where stop.doc->>'kind' in ('INVOICE','CREDIT')
  group by a.sheet_id,f.sheet#>>'{header,route}',coalesce(driver_catalog.display_name,a.driver_label,f.sheet#>>'{header,driver}'),
    f.sheet#>>'{header,vehicle}',x.internal_id,coalesce(x.fields->>'Name',x.fields->>'Company Name',x.internal_id),a.cancelled
  order by min(f.sheet_order),min(stop.position);
end $function$
;
CREATE OR REPLACE FUNCTION public.eva_receivables_notices(c uuid, completed boolean)
 RETURNS TABLE(id uuid, customer_name text, body text, due_at timestamp with time zone, completed_at timestamp with time zone, created_at timestamp with time zone, attachment_path text, attachment_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with viewer as materialized (
    select p.* from private.eva_employee_permissions(c,auth.uid()) p
    where private.receivables_snapshot_scope(c) is not null
  )
  select f.id,coalesce(x.fields->>'Company Name',x.fields->>'Name',x.internal_id),
    f.body,n.due_at,n.completed_at,f.created_at,f.attachment_path,f.attachment_name
  from viewer v
  join public.customer_notifications n on n.company_id=c and n.recipient_id=auth.uid()
  join public.customer_followups f on (f.company_id,f.id)=(c,n.followup_id)
  join public.customers x on (x.company_id,x.internal_id)=(c,f.internal_id)
  where (n.completed_at is not null)=completed
    and (v.access_level in ('owner','admin') or x.location_key=any(v.locations))
    and private.eva_driver_notice_allowed(c,f.id,x.internal_id,private.can_read_customer(c,x.location_key,x.sales_rep_key))
  order by coalesce(n.due_at,f.created_at),f.id
  limit 100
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
CREATE OR REPLACE FUNCTION private.eva_exact_document_rows(c uuid, exact_reference text, lookup_context text)
 RETURNS TABLE(id text, kind text, document jsonb, can_export_costs boolean, show_financial_detail boolean)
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
    where value ~ '^(INV|CM)?[0-9]{1,18}$' and (value ~ '^[0-9]' or left(value,length(prefix))=prefix)
  ), candidates as materialized (
    select i.internal_id id,k.kind,private.eva_sync_document(k.kind,i.internal_id,i.payload) doc,true synced
    from keys k join eva_sync.invoices i on k.kind='invoice' and i.company_id=c
      and private.eva_document_number(i.payload->>'document_number') in ('INV'||k.bare_key,k.bare_key)
    union all
    select i.internal_id,k.kind,private.eva_sync_document(k.kind,i.internal_id,i.payload),true
    from keys k join eva_sync.credit_memos i on k.kind='credit' and i.company_id=c
      and private.eva_document_number(i.payload->>'document_number') in ('CM'||k.bare_key,k.bare_key)
    union all
    select a.record_id,k.kind,a.document,false
    from keys k join public.eva_transaction_archive a on a.company_id=c and a.kind=k.kind
      and private.eva_document_number(a.document->>'number') in
        ((case k.kind when 'credit' then 'CM' else 'INV' end)||k.bare_key,k.bare_key)
    where (a.kind<>'invoice' or not exists(select from eva_sync.invoices i where (i.company_id,i.internal_id)=(c,a.record_id)))
      and (a.kind<>'credit' or not exists(select from eva_sync.credit_memos i where (i.company_id,i.internal_id)=(c,a.record_id)))
  ), authorized as (
    select d.*,p.manager,p.scope,x.internal_id customer_id,x.fields,
      coalesce(nullif(btrim(d.doc->>'location'),''),x.fields->>'Customer Location') location
    from candidates d cross join permissions p
    left join lateral (
      select customer.internal_id,customer.fields,customer.location_key,customer.sales_rep_key
      from public.customers customer where customer.company_id=c and
        (customer.internal_id=nullif(d.doc->>'customerId','') or (
          nullif(d.doc->>'customerId','') is null and nullif(private.followup_name_key(d.doc->>'customer'),'') is not null
          and private.followup_name_key(d.doc->>'customer') in
            (private.followup_name_key(customer.fields->>'Name'),private.followup_name_key(customer.fields->>'Company Name'))))
      order by customer.internal_id limit 2
    ) x on true
    where not eva_sync.document_excluded(c,d.kind,d.id)
      and (p.manager or (x.internal_id is not null and x.location_key=any(p.locations)
        and case p.scope when 'billing' then p.billing when 'collections' then p.collections
          when 'sales' then case when private.general_sales_locations(c) is not null
            then private.general_sales_location_allowed(c,d.doc->>'location')
            else p.seller and x.sales_rep_key=p.sales_rep_key and
              (nullif(btrim(d.doc->>'seller'),'') is null or private.location_key(d.doc->>'seller')=p.sales_rep_key) end
          else false end))
      and (nullif(d.doc->>'customerId','') is not null or not exists (
        select from public.customers other where other.company_id=c and other.internal_id<>x.internal_id
          and private.followup_name_key(d.doc->>'customer') in
            (private.followup_name_key(other.fields->>'Name'),private.followup_name_key(other.fields->>'Company Name'))
      ))
  )
  select a.id,a.kind,
    jsonb_build_object('id',a.id,'kind',a.kind,'customerId',a.customer_id,
      'number',a.doc->>'number','date',a.doc->>'date','currency',a.doc->>'currency',
      'amount',a.doc->'amount','balance',a.doc->'balance','status',a.doc->>'status',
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
        and (a.kind='credit' or lower(btrim(coalesce(nullif(a.doc->>'territory',''),a.fields->>'CAD Territory','')))<>'empleado'),false)),
    a.manager and a.scope='sales',a.scope in ('sales','collections')
  from authorized a
  order by a.kind,a.id
$function$
;
CREATE OR REPLACE FUNCTION public.eva_document_print_detail(c uuid, reference text, context text, document_id text, kind text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with exact as materialized (
    select r.document doc,r.show_financial_detail allow_details,r.can_export_costs allow_costs
    from private.eva_exact_document_rows(c,reference,context) r
    where (r.id,r.kind)=(document_id,$5)
  ), compact_header as materialized (
    select h.*,n.value number,d.value issued,s.value original_status,cur.value currency_name,
      rep.value seller_name,terms.value payment_terms,po.value po_number,ord.value origin_order,loc.value warehouse
    from eva_compact.sales_details_header h
    join eva_compact.dictionary n on (n.company_id,n.id)=(c,h.document_number)
    left join eva_compact.dictionary d on (d.company_id,d.id)=(c,h.transaction_date)
    left join eva_compact.dictionary s on (s.company_id,s.id)=(c,h.status)
    left join eva_compact.dictionary cur on (cur.company_id,cur.id)=(c,h.currency)
    left join eva_compact.dictionary rep on (rep.company_id,rep.id)=(c,h.sales_rep)
    left join eva_compact.dictionary terms on (terms.company_id,terms.id)=(c,h.terms)
    left join eva_compact.dictionary po on (po.company_id,po.id)=(c,h.po_check)
    left join eva_compact.dictionary ord on (ord.company_id,ord.id)=(c,h.created_from)
    left join eva_compact.dictionary loc on (loc.company_id,loc.id)=(c,h.location)
    where h.company_id=c and h.doc=case when document_id~'^[0-9]{1,18}$' then document_id::bigint end
      and regexp_replace(private.eva_document_number(n.value),'^(INV|CM)','')=
        regexp_replace(private.eva_document_number(reference),'^(INV|CM)','')
      and (($5='invoice' and n.value ilike 'INV%') or ($5='credit' and n.value ilike 'CM%'))
  ), visible as materialized (
    select * from exact
    union all
    select jsonb_build_object('id',document_id,'kind',$5,'number',h.number,'date',h.issued,
      'customerId',h.customer_id::text,'customer',coalesce(x.fields->>'Company Name',x.fields->>'Name'),
      'status',h.original_status,'currency',h.currency_name,'seller',h.seller_name,'terms',h.payment_terms,
      'routeEligible',false),true,false
    from compact_header h
    join public.customers x on (x.company_id,x.internal_id)=(c,h.customer_id::text)
    cross join lateral private.eva_employee_permissions(c,auth.uid()) p
    where not exists(select from exact)
      and not eva_sync.document_excluded(c,$5,document_id)
      and not exists(select from eva_sync.invoices i where $5='invoice' and (i.company_id,i.internal_id)=(c,document_id))
      and not exists(select from eva_sync.credit_memos m where $5='credit' and (m.company_id,m.internal_id)=(c,document_id))
      and not exists(select from public.eva_transaction_archive a where (a.company_id,a.kind,a.record_id)=(c,$5,document_id))
      and context in ('sales','general','collections')
      and (p.access_level in ('owner','admin') or (x.location_key=any(p.locations) and
        case when context='collections' then p.collections
          when private.general_sales_locations(c) is not null then private.general_sales_location_allowed(c,h.warehouse)
          when private.eva_sales_seller(c) then x.sales_rep_key=p.sales_rep_key and
            (h.seller_name is null or private.location_key(h.seller_name)=p.sales_rep_key)
          when context='general' then p.collections and not p.billing
          else false end))
  )
  select jsonb_build_object(
    'document',v.doc || jsonb_strip_nulls(jsonb_build_object('memo',nullif(i.payload->>'memo',''))),
    'lines',lines.items,'applications',apps.items,'commercialLineTotal',lines.commercial_total,
    'print',jsonb_strip_nulls(jsonb_build_object('company',company.name,'billTo',nullif(a.document->>'billTo',''),
      'po',coalesce(nullif(m.payload->>'po_check',''),nullif(a.document->>'po',''),h.po_number),'order',coalesce(i.payload->>'created_from',h.origin_order),
      'location',coalesce(h.warehouse,v.doc->>'location')))
  )
  from visible v
  join public.companies company on company.id=c
  left join compact_header h on h.customer_id::text=v.doc->>'customerId'
  left join public.eva_transaction_archive a on (a.company_id,a.kind,a.record_id,a.document->>'customerId')=(c,$5,document_id,v.doc->>'customerId')
  left join eva_sync.invoices i on $5='invoice' and (i.company_id,i.internal_id,i.payload->>'customer_id')=(c,document_id,v.doc->>'customerId')
  left join eva_sync.credit_memos m on $5='credit' and (m.company_id,m.internal_id,m.payload->>'customer_id')=(c,document_id,v.doc->>'customerId')
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'code',coalesce(nullif(item.payload->>'item_name',''),l.item_id::text),
      'item',coalesce(nullif(n.value,''),nullif(item.payload->>'display_name',''),item.payload->>'description'),
      'catalogName',nullif(item.payload->>'display_name',''),
      'quantity',l.quantity,'unit',u.value,'unitPrice',l.unit_price,'amount',l.amount)
      || case when v.allow_costs then jsonb_build_object('estimatedCost',l.estimated_cost,
        'estimatedProfit',l.estimated_gross_profit,'margin',round(100*l.estimated_gross_profit/nullif(l.amount,0),2))
        else '{}'::jsonb end order by l.line),'[]'::jsonb) items,
      case when count(*)=count(l.amount) then sum(l.amount) end commercial_total
    from eva_compact.sales_details_line l
    left join eva_compact.dictionary n on (n.company_id,n.id)=(c,l.item_name)
    left join eva_compact.dictionary u on (u.company_id,u.id)=(c,l.units)
    left join eva_sync.items item on (item.company_id,item.item_id)=(c,l.item_id::text)
    where v.allow_details and (l.company_id,l.doc)=(c,h.doc)
  ) lines
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'number',coalesce(nullif(a.payload->>'payment_number',''),p.payload->>'document_number',cm.payload->>'document_number'),
      'date',coalesce(nullif(a.payload->>'payment_date',''),p.payload->>'transaction_date',cm.payload->>'transaction_date'),
      'type',case when cm.internal_id is not null or a.payload->>'transaction_type' ~* '(credit|custcred)' or a.payload->>'payment_number' ~* '^CM[0-9]' then 'credit'
        when p.internal_id is not null or a.payload->>'transaction_type' ~* '(payment|custpymt)' then 'payment' end,
      'linkType',a.applied_link_type,'appliedTo',a.payload->>'applied_document_number',
      'method',coalesce(nullif(a.payload->>'payment_method',''),p.payload->>'payment_method'),
      'reference',coalesce(nullif(a.payload->>'po_check',''),p.payload->>'po_check',cm.payload->>'po_check'),
      'amount',round(eva_sync.ev_numeric(a.payload->>'applied_amount')*100))
      order by a.payment_id,a.applied_transaction_id,a.line_unique_key,a.applied_link_type),'[]'::jsonb) items
    from eva_sync.payment_applications a
    left join eva_sync.payments p on (p.company_id,p.internal_id,p.payload->>'customer_id')=(c,a.payment_id,v.doc->>'customerId')
    left join eva_sync.credit_memos cm on (cm.company_id,cm.internal_id,cm.payload->>'customer_id')=(c,a.payment_id,v.doc->>'customerId')
    where v.allow_details and a.company_id=c
      and (nullif(a.payload->>'customer_id','')=v.doc->>'customerId'
        or (nullif(a.payload->>'customer_id','') is null and (p.internal_id is not null or cm.internal_id is not null)))
      and (a.applied_transaction_id=document_id or ($5='credit' and a.payment_id=document_id))
      and not eva_sync.document_excluded(c,case when cm.internal_id is not null or a.payload->>'transaction_type' ~* '(credit|custcred)'
        or a.payload->>'payment_number' ~* '^CM[0-9]' then 'credit' else 'payment' end,a.payment_id)
  ) apps
$function$
;
CREATE OR REPLACE FUNCTION eva_compact.eva_report_rows(target_company uuid, first_day date, last_day date)
 RETURNS TABLE(day date, invoice jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$

declare management boolean; seller text;
  scoped_locations text[] := private.general_sales_locations(target_company);
begin
  if scoped_locations is not null then
    if cardinality(scoped_locations)=0 then return; end if;
    return query select r.day,private.general_sales_invoice(r.invoice)
    from eva_compact.eva_visible_invoice_rows(target_company,first_day,last_day,true,null) r
    where private.location_key(r.invoice->>'location')=any(scoped_locations);
    return;
  end if;
  management := coalesce(private.company_access(target_company),'') in ('owner','admin');
  if not management and private.eva_sales_seller(target_company) then
    select private.followup_name_key(m.sales_rep) into seller from public.company_members m
    where m.company_id=target_company and m.user_id=auth.uid() and m.active;
    if coalesce(seller,'')='' then raise exception 'No tienes un vendedor asignado.' using errcode='42501'; end if;
  end if;
  return query select r.day,r.invoice from eva_compact.eva_visible_invoice_rows(target_company,first_day,last_day,management,seller) r;
end
$function$
;
CREATE OR REPLACE FUNCTION public.eva_sales_summary(target_company uuid, first_day date, last_day date, portfolio_from date, portfolio_to date, filters jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  manager boolean := coalesce(private.company_access(target_company),'') in ('owner','admin');
  seller_scope text;
  cached jsonb;
  weighted_filters boolean;
begin
  if private.general_sales_locations(target_company) is not null then
    return eva_compact.eva_sales_summary_detail(target_company,first_day,last_day,portfolio_from,portfolio_to,filters);
  end if;
  if not manager and private.eva_sales_seller(target_company) then
    select private.followup_name_key(m.sales_rep) into seller_scope from public.company_members m
      where m.company_id=target_company and m.user_id=auth.uid() and m.active;
  end if;
  weighted_filters := coalesce(btrim(filters->>'query'),'')='' and filters->>'minimum' is null and filters->>'maximum' is null;
  if (manager or nullif(seller_scope,'') is not null)
    and first_day is not null and last_day is not null and portfolio_from is not null and portfolio_to is not null
    and eva_compact.kpi_archive_free(target_company) then
    -- Directorios y resultados completos empiezan siempre por autorización
    -- efectiva. Una asignación de vendedor jamás puede usar la entrada admin.
    if manager and weighted_filters and (first_day,last_day)=(portfolio_from,portfolio_to)
      and coalesce(filters->>'seller','')='' and coalesce(filters->>'location','')=''
      and coalesce(filters->>'route','')='' and coalesce(filters->>'payment','')=''
      and coalesce(filters->>'customer','')='' then
      select r.payload into cached from eva_compact.kpi_common_result r
      where r.company_id=target_company and r.first_day=$2 and r.last_day=$3
        and r.generation=eva_compact.kpi_generation(target_company,$2,$3)
      limit 1;
      if found then return cached; end if;
    end if;
    if eva_compact.kpi_typed_ready(target_company,greatest(portfolio_from,date '2025-01-01'),portfolio_to)
      and (not weighted_filters or not exists(select from eva_compact.kpi_month_generation g
        where g.company_id=target_company and g.month_start between date_trunc('month',portfolio_from)::date and portfolio_to
          and (g.daily_enabled or g.monthly_enabled)
          and exists(select from eva_compact.kpi_rollup r where (r.company_id,r.month_start)=(g.company_id,g.month_start)))) then
      return eva_compact.kpi_personalized(target_company,first_day,last_day,portfolio_from,portfolio_to,filters,seller_scope);
    end if;
    if weighted_filters then
      return eva_compact.kpi_composed(target_company,first_day,last_day,portfolio_from,portfolio_to,filters,seller_scope);
    end if;
  end if;
  return eva_compact.eva_sales_summary_detail(target_company,first_day,last_day,portfolio_from,portfolio_to,filters);
end
$function$
;
CREATE OR REPLACE FUNCTION public.read_eva_sales_archive(target_company uuid, first_day date, last_day date)
 RETURNS TABLE(month date, updated_at timestamp with time zone, invoices jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with archive_state as (
    select completed_at from public.eva_transaction_archive_state s
    where s.company_id=target_company
  ), documents as (
    select date_trunc('month',a.transaction_date)::date as month,
      jsonb_agg(a.document || jsonb_build_object('id',a.record_id,'seller',coalesce(a.document->>'seller',''),
        'location',coalesce(a.document->>'location','')) order by a.transaction_date,a.record_id) as invoices
    from public.eva_transaction_archive a
    where a.company_id=target_company and a.kind='invoice' and a.transaction_date between first_day and last_day
      and (a.document->>'amount') is not null and exists(select 1 from archive_state)
      and private.eva_archive_document_access(target_company,a.document,'invoice')
    group by 1
  )
  select distinct on (r.month) r.month,r.updated_at,case when private.general_sales_locations(target_company) is null
    then eva_sync.filter_document_array(target_company,'invoice',r.invoices)
    else (select coalesce(jsonb_agg(private.general_sales_invoice(i)),'[]'::jsonb)
      from jsonb_array_elements(eva_sync.filter_document_array(target_company,'invoice',r.invoices)) i
      where private.general_sales_location_allowed(target_company,i->>'location')) end
  from (
    select d.month,st.completed_at as updated_at,d.invoices from documents d cross join archive_state st
    union all
    select s.month,s.updated_at,s.invoices from public.sales_invoice_months s
    where s.company_id=target_company and s.month between first_day and last_day
      and private.field_workspace(target_company)='management'
      and not exists(select 1 from documents d where d.month=s.month)
  ) r order by r.month,r.updated_at desc

$function$
;
CREATE OR REPLACE FUNCTION public.read_eva_seller_sales_archive(target_company uuid, first_day date, last_day date)
 RETURNS TABLE(month date, updated_at timestamp with time zone, invoices jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH workspace AS MATERIALIZED (
    SELECT private.field_workspace(target_company) AS scope
  ),
  archive_state AS MATERIALIZED (
    SELECT s.completed_at
    FROM public.eva_transaction_archive_state s
    WHERE s.company_id = target_company
  ),
  -- Read the requested invoices first; all later permission work is scoped to these rows.
  archive_candidates AS MATERIALIZED (
    SELECT a.company_id, a.transaction_date, a.record_id, a.document
    FROM public.eva_transaction_archive a
    WHERE a.company_id = target_company
      AND a.kind = 'invoice'
      AND a.transaction_date BETWEEN GREATEST(first_day, DATE '2020-01-01') AND last_day
      AND (a.document->>'amount') IS NOT NULL
  ),
  candidate_ids AS MATERIALIZED (
    SELECT DISTINCT NULLIF(ac.document->>'customerId', '') AS internal_id
    FROM archive_candidates ac
    WHERE NULLIF(ac.document->>'customerId', '') IS NOT NULL
  ),
  candidate_names AS MATERIALIZED (
    SELECT DISTINCT private.followup_name_key(ac.document->>'customer') AS name_key
    FROM archive_candidates ac
    WHERE NULLIF(ac.document->>'customerId', '') IS NULL
      AND NULLIF(private.followup_name_key(ac.document->>'customer'), '') IS NOT NULL
  ),
  -- Resolve only aliases actually needed by invoices without customerId.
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
      JOIN candidate_names cn
        ON cn.name_key = private.followup_name_key(alias_name.name)
      WHERE c.company_id = target_company
        AND NULLIF(private.followup_name_key(alias_name.name), '') IS NOT NULL
    ) x
    GROUP BY x.name_key
    HAVING count(DISTINCT x.internal_id) = 1
  ),
  relevant_customer_ids AS MATERIALIZED (
    SELECT internal_id FROM candidate_ids
    UNION
    SELECT internal_id FROM customer_aliases
  ),
  -- Permission is checked only for relevant invoice customers, never all 4,627 customers.
  permitted_customers AS MATERIALIZED (
    SELECT c.internal_id, c.fields
    FROM public.customers c
    JOIN relevant_customer_ids r ON r.internal_id = c.internal_id
    CROSS JOIN workspace w
    WHERE c.company_id = target_company
      AND w.scope = 'seller'
      AND private.customer_quick_financial_access(target_company, c.internal_id)
  ),
  archive_rows AS MATERIALIZED (
    SELECT
      date_trunc('month', ac.transaction_date)::date AS month,
      st.completed_at AS updated_at,
      ac.transaction_date AS sort_date,
      ac.record_id AS sort_key,
      0::bigint AS sort_position,
      ac.document || jsonb_build_object(
        'id', ac.record_id,
        'seller', coalesce(ac.document->>'seller', ''),
        'location', coalesce(ac.document->>'location', '')
      ) AS invoice
    FROM archive_candidates ac
    CROSS JOIN archive_state st
    CROSS JOIN workspace w
    LEFT JOIN permitted_customers pc_id
      ON pc_id.internal_id = NULLIF(ac.document->>'customerId', '')
    LEFT JOIN customer_aliases ca
      ON NULLIF(ac.document->>'customerId', '') IS NULL
     AND ca.name_key = private.followup_name_key(ac.document->>'customer')
    LEFT JOIN permitted_customers pc_name
      ON pc_name.internal_id = ca.internal_id
    WHERE (
      w.scope = 'management'
      OR (
        w.scope = 'seller'
        AND (pc_id.internal_id IS NOT NULL OR pc_name.internal_id IS NOT NULL)
      )
      OR (
        w.scope NOT IN ('management', 'seller')
        AND private.eva_archive_document_access(target_company, ac.document, 'invoice')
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
          NULLIF(btrim(delivery.route), ''),
          NULLIF(btrim(src.invoice->>'territory'), ''),
          NULLIF(btrim(coalesce(pc_id.fields, pc_name.fields, catalog_customer.fields)->>'CAD Territory'), '')
        ),
        'paymentMethod', coalesce(
          NULLIF(btrim(src.invoice->>'paymentMethod'), ''),
          NULLIF(btrim(src.invoice->>'payment'), ''),
          NULLIF(btrim(src.invoice->>'payment_type'), ''),
          delivery.payment
        )
      ) AS invoice
    FROM source_rows src
    LEFT JOIN public.customers catalog_customer
      ON catalog_customer.company_id = target_company
     AND catalog_customer.internal_id = NULLIF(src.invoice->>'customerId', '')
    LEFT JOIN permitted_customers pc_id
      ON pc_id.internal_id = NULLIF(src.invoice->>'customerId', '')
    LEFT JOIN customer_aliases ca
      ON NULLIF(src.invoice->>'customerId', '') IS NULL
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
    jsonb_agg(case when private.general_sales_locations(target_company) is null then e.invoice else private.general_sales_invoice(e.invoice) end ORDER BY e.sort_date, e.sort_key, e.sort_position) AS invoices
  FROM enriched e WHERE (private.general_sales_locations(target_company) is null or private.general_sales_location_allowed(target_company,e.invoice->>'location')) AND NOT eva_sync.document_excluded(target_company,'invoice',e.invoice->>'id')
  GROUP BY e.month
  ORDER BY e.month;
$function$
;
CREATE OR REPLACE FUNCTION private.eva_employee_permissions(target_company uuid, target_user uuid)
 RETURNS TABLE(access_level text, workspace text, locations text[], sales_rep_key text, billing boolean, collections boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select base.access_level,
    case
      when base.access_level in ('owner','admin') then 'management'
      when private.role_assignment(base.name) = 'driver' then 'driver'
      when assigned.sales_management then 'management'
      when assigned.sales then 'seller'
      else 'other'
    end,
    array(select distinct private.location_key(location)
      from unnest(array_prepend(m.customer_location, coalesce(m.additional_locations, '{}'))) location
      where private.location_key(location) is not null),
    private.location_key(m.sales_rep),
    base.access_level in ('owner','admin') or 'billing' = any(coalesce(m.operational_roles, '{}'))
      or assigned.billing or private.followup_name_key(d.name) in ('facturacion','billing'),
    base.access_level in ('owner','admin') or 'collections' = any(coalesce(m.operational_roles, '{}'))
      or assigned.collections
  from public.company_members m
  join public.company_roles base on (base.company_id,base.id) = (m.company_id,m.role_id)
  left join public.departments d on (d.company_id,d.id) = (m.company_id,m.department_id)
  cross join lateral (
    select bool_or(private.role_assignment(r.name) = 'sales_management') sales_management,
      bool_or(private.role_assignment(r.name) = 'sales') sales,
      bool_or(private.followup_name_key(r.name) in ('facturacion','billing')) billing,
      bool_or(private.followup_name_key(r.name) = 'cuentas por cobrar') collections
    from public.company_roles r
    where r.company_id = m.company_id and (r.id = m.role_id or r.id = any(m.additional_role_ids))
  ) assigned
  where m.company_id = target_company and m.user_id = target_user and m.active
$function$
;
CREATE OR REPLACE FUNCTION private.role_assignment(name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when lower(btrim(name)) in ('ventas general','sales','administrador de ventas','sales manager') then 'sales_management'
    when lower(btrim(name)) in ('vendedor', 'vendedores', 'sales rep', 'sales representative') then 'sales'
    when lower(btrim(name)) in ('conductor', 'conductores', 'driver', 'drivers') then 'driver'
    else 'location' end
$function$
;
CREATE OR REPLACE FUNCTION private.customer_catalog_scope(target_company uuid)
 RETURNS TABLE(workspace text, rep text, locations text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.field_workspace(target_company),private.location_key(m.sales_rep),
    array(select private.location_key(x) from unnest(array_append(m.additional_locations,m.customer_location)) x)
  from public.company_members m where m.company_id=target_company and m.user_id=auth.uid() and m.active
$function$
;
CREATE OR REPLACE FUNCTION private.can_read_customer(target_company uuid, customer_location_key text, customer_sales_rep_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.eva_employee_customer_keys(target_company,auth.uid(),customer_location_key,customer_sales_rep_key)
$function$
;
CREATE OR REPLACE FUNCTION private.eva_employee_customer_keys(target_company uuid, target_user uuid, location_key text, sales_rep_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select from private.eva_employee_permissions(target_company,target_user) p
    where case p.workspace
      when 'management' then p.access_level in ('owner','admin') or eva_employee_customer_keys.location_key=any(p.locations)
      when 'seller' then p.sales_rep_key = eva_employee_customer_keys.sales_rep_key and eva_employee_customer_keys.location_key = any(p.locations)
      when 'driver' then false
      else location_key = any(p.locations)
    end
  )
$function$
;
CREATE OR REPLACE FUNCTION private.field_workspace(target_company uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.workspace from private.eva_employee_permissions(target_company,auth.uid()) p
$function$
;
CREATE OR REPLACE FUNCTION private.customer_quick_financial_access(target_company uuid, target_customer text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.customers c join public.companies company on company.id=c.company_id
    where c.company_id=target_company and c.internal_id=target_customer and company.netsuite_account='5616726'
      and (private.can_read_customer(c.company_id,c.location_key,c.sales_rep_key)
        or (private.field_workspace(target_company)='driver' and exists (
          select 1 from private.assigned_driver_customers(target_company,null) a where a.customer_id=target_customer))))
$function$
;
CREATE OR REPLACE FUNCTION private.eva_intelligence_customers(c uuid, customer text)
 RETURNS SETOF customers
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare p record;
begin
  select * into p from private.eva_employee_permissions(c,auth.uid()) permissions
  where permissions.workspace<>'driver';
  if not found then
    raise exception using errcode='42501',message='Evaluación fuera de tu acceso.';
  end if;
  if p.workspace='management' and p.access_level in ('owner','admin') then
    return query select x.* from public.customers x
      where x.company_id=c and (customer is null or x.internal_id=customer);
  elsif p.workspace='seller' then
    return query select x.* from public.customers x
      where x.company_id=c and x.location_key=any(p.locations) and x.sales_rep_key=p.sales_rep_key
        and (customer is null or x.internal_id=customer);
  else
    return query select x.* from public.customers x
      where x.company_id=c and x.location_key=any(p.locations)
        and (customer is null or x.internal_id=customer);
  end if;
end $function$
;
;
CREATE OR REPLACE FUNCTION public.search_customers(target_company uuid, query_text text, page_number integer)
 RETURNS TABLE(internal_id text, fields jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.internal_id, c.fields
  from private.catalog_customer_page(target_company, query_text, page_number, true) c
$function$
;
CREATE OR REPLACE FUNCTION public.eva_customer_invoice_evidence_page(c uuid, k text, first_day date, last_day date, page integer, filter text, opts jsonb DEFAULT '{}'::jsonb)
 RETURNS TABLE(id text, document jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with permitted as materialized (
    select d.id,d.document,d.position
    from private.eva_invoice_document_filtered(c,k,'invoice',first_day,last_day,page,filter,opts)
      with ordinality d(id,document,position)

  ), settlements as materialized (
    select evidence.id,evidence.due,evidence.settled
    from private.eva_financial_period_at(c,now()) period
    cross join lateral private.eva_verified_invoice_settlements(c,k,period.first_day,period.last_day) evidence
    join permitted d on d.id=evidence.id
    where exists(select from private.eva_201_release_gates where company_id=c and verified_history)
      and exists(select from private.eva_exact_document_rows(c,d.document->>'number','general') granted
      where (granted.id,granted.kind)=(d.id,'invoice') and granted.show_financial_detail)
  ), linked as materialized (

    select d.id,a.payment_id,a.line_unique_key,
      case when a.payload->>'applied_amount' ~ '^[0-9]{1,12}(\.[0-9]{1,2})?$'
           then (a.payload->>'applied_amount')::numeric*100 end cents,
      private.eva_customer_history_date(p.payload->>'transaction_date') paid_on,
      private.eva_customer_history_date(a.payload->>'payment_date') application_day
    from permitted d
    join eva_sync.payment_applications a on (a.company_id,a.applied_transaction_id)=(c,d.id)
    join eva_sync.payments p on (p.company_id,p.internal_id)=(c,a.payment_id)
    where a.payload->>'customer_id'=k and p.payload->>'customer_id'=k
      and a.payload->>'applied_document_number'=d.document->>'number'
      and a.payload->>'applied_transaction_type'='Invoice'
      and a.payload->>'transaction_type'='Payment' and a.applied_link_type='Payment'
      and a.payload->>'is_posting'='Yes' and p.payload->>'status'='Deposited'
      and a.payload->>'exchange_rate' ~ '^1(\.0+)?$'
      and upper(p.payload->>'currency')=upper(d.document->>'currency')
      and nullif(a.line_unique_key,'') is not null
      and not eva_sync.document_excluded(c,'payment',a.payment_id)
  ), verified as (
    select id,payment_id,line_unique_key,min(cents) cents
    from linked
    group by id,payment_id,line_unique_key
    having count(*)=1 and bool_and(cents>0 and paid_on=application_day)
  ), totals as (
    select id,sum(cents) cents,count(*) application_count
    from verified group by id
  )
  select d.id,d.document || jsonb_build_object(
    'observedPaymentApplications',t.application_count,
    'observedAppliedPayments',t.cents,
    'verifiedSettlementDay',h.settled,'verifiedDaysLate',case when h.settled is not null then greatest(0,h.settled-h.due) end

  )
  from permitted d left join totals t on t.id=d.id and exists(
    select from private.eva_exact_document_rows(c,d.document->>'number','general') authorized
    where (authorized.id,authorized.kind)=(d.id,'invoice') and authorized.show_financial_detail
  )
  left join settlements h on h.id=d.id
  order by d.position
$function$
;
CREATE OR REPLACE FUNCTION public.eva_score_read(c uuid, customer text DEFAULT NULL::text, state text DEFAULT 'active'::text, page integer DEFAULT 0, search text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
declare response jsonb;
begin
  with policy_v2 as materialized (
    select version,approved_at effective_at,rules settings from private.eva_intelligence_policies
    where company_id=c and model='financial' and version=2 and approved_at<=now()
  ), customers_in_scope as materialized (
    select x.internal_id,x.fields,
      regexp_replace(lower(btrim(coalesce(x.fields->>'CAD Territory',''))),'\s*-\s*','-','g') in ('inactiva','inactivo-fd') inactive
    from private.eva_intelligence_customers(c,customer) x
  ), authorized as materialized (
    select x.internal_id,x.inactive,coalesce(x.fields->>'Company Name',x.fields->>'Name',x.internal_id) name,
      x.fields->>'Customer Location' location,x.fields->>'Sales Rep' seller,x.fields->>'CAD Territory' route,x.fields->>'Terms' terms,
      score.evaluated_at,score.policy_version,
      case when customer is not null and (validity.current_capture is not true or score.metrics->>'score' is null)
        then (select jsonb_build_object('score',s.score,'evaluated_at',s.evaluated_at)
          from private.eva_intelligence_snapshots s
          where (s.company_id,s.model,s.customer_id)=(c,'financial',x.internal_id) and s.score is not null
          order by s.evaluated_at desc,s.policy_version desc,s.source_run_id desc limit 1)
      end last_evaluation,
      case when validity.current_capture then score.metrics

        else (score.metrics-'zero_balance_confirmed') ||
          '{"pending":true}'::jsonb || '{"score":null,"confidence":0,"fresh":false,"open":null,"overdue":null,"age":null,"factors":{}}'::jsonb end metrics,
      case when validity.current_capture then (score.metrics->>'score')::integer end points
    from customers_in_scope x left join private.eva_score_current score on (score.company_id,score.customer_id)=(c,x.internal_id)
    left join private.eva_score_policy recorded on recorded.version=score.policy_version
    cross join lateral (select (score.policy_version<>2 or exists(select from policy_v2))
    and not private.eva_financial_pending(c,x.internal_id,score.metrics)
    and (score.policy_version<>3 or exists(select from private.eva_intelligence_policies a
      where (a.company_id,a.model,a.version)=(c,'financial',3) and a.approved_at<=now()))
    and (score.metrics->>'capture_at')::timestamptz >=
      now()-make_interval(hours=>(recorded.settings->>'maximum_capture_hours')::integer) current_capture) validity
    where customer is not null or ((state='all' or (state='inactive')=x.inactive)
      and strpos(lower(concat_ws(' ', x.fields->>'Company Name',x.fields->>'Name',x.fields->>'Sales Rep',x.fields->>'CAD Territory',
        x.fields->>'Customer Location',x.fields->>'Terms',x.internal_id)),lower(left(coalesce(search,''),120)))>0)
  ), visible as (
    select * from authorized order by points asc nulls last,name,internal_id limit 25 offset (greatest(0,least(coalesce(page,0),10000))*25)
  )
  select jsonb_build_object('policy',coalesce((select to_jsonb(v) from policy_v2 v),
      (select to_jsonb(p) from private.eva_score_policy p where p.effective_at<=now() order by p.effective_at desc,p.version desc limit 1)),
    'total',(select count(*) from customers_in_scope),'matched',(select count(*) from authorized),
    'evaluated',(select count(points) from authorized),'average',(select round(avg(points),1) from authorized),
    'bands',(select jsonb_agg(to_jsonb(b) order by b.band desc) from (
      select coalesce(case when a.points is not null then (select max((f->>0)::integer) from jsonb_array_elements(p.settings->'bands') f where (f->>0)::integer<=a.points) end,-1) band,
        count(*) count,sum((a.metrics->>'open')::numeric) exposure
      from authorized a left join private.eva_score_policy p on p.version=a.policy_version group by 1
    ) b),
    'rows',coalesce((select jsonb_agg(to_jsonb(v)||jsonb_build_object(
      'evaluated_policy',case when v.policy_version=2 then (select to_jsonb(p) from policy_v2 p)
        else (select to_jsonb(p) from private.eva_score_policy p where p.version=v.policy_version) end)
      order by v.points asc nulls last,v.name,v.internal_id) from visible v),'[]'),
    'history',case when customer is not null then (select coalesce(jsonb_agg(to_jsonb(h) order by h.business_day),'[]') from (
      select z.business_day,z.policy_version,(z.metrics->>'score')::integer score from private.eva_score_history z
      where z.company_id=c and z.customer_id=customer and exists(select from customers_in_scope)
      order by z.business_day desc,z.policy_version desc limit 365
    ) h) end) into response;
  return response;
end $function$
;
CREATE OR REPLACE FUNCTION public.eva_financial_observations(c uuid, customers text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '4s'
AS $function$
 with allowed as materialized (
   select x.internal_id from private.eva_intelligence_customers(c,null) x
   where cardinality(customers) between 1 and 100 and x.internal_id=any(customers)
 ), capture as materialized (
   select p.run_id,p.published_at,(p.published_at at time zone 'America/New_York')::date reference_day,
     case when a.certified_at is not null and a.attestation is not null
       and p.result->>'completeness_verified'='true' then 'certified'
       when a.finished_at is not null and a.reasons=array['independent_attestation_pending']
       and private.eva_documentary_absences_resolved(c,a.run_id,a.published_at,p.result,a.protected_documents) then 'reconciled'
       else 'provisional' end reliability
   from eva_sync.publication_pilot p left join private.eva_open_cert_attempts a
     on (a.company_id,a.run_id,a.published_at)=(p.company_id,p.run_id,p.published_at)
   where (p.company_id,p.source)=(c,'openInvoices')
     and p.published_at between now()-interval '48 hours' and now()
 ), documents as materialized (
   select x.internal_id customer,capture.reference_day,capture.published_at,capture.reliability,
     private.legacy_route_date(i.payload->>'due_date') due,
     private.legacy_route_date(i.payload->>'transaction_date') issued,
     case when private.legacy_route_date(i.payload->>'transaction_date')<=capture.reference_day
           and private.legacy_route_date(i.payload->>'due_date')>=private.legacy_route_date(i.payload->>'transaction_date')
          then greatest(0,capture.reference_day-private.legacy_route_date(i.payload->>'due_date')) end as age_bucket,

     eva_sync.ev_numeric(s.amount_remaining) balance
   from allowed x cross join capture
   join eva_sync.invoices i on i.company_id=c and i.payload->>'customer_id'=x.internal_id
   join eva_sync.open_balance_seen s on (s.company_id,s.source,s.internal_id,s.last_seen_run)=(i.company_id,'openInvoices',i.internal_id,capture.run_id)
   where i.payload->>'currency'='USD' and not eva_sync.document_excluded(c,'invoice',i.internal_id)
     and eva_sync.ev_numeric(s.amount_remaining)>0
     and eva_sync.ev_modified(i.payload->>'last_modified_at')=s.modified
 ), by_customer as (
   select customer,reference_day,published_at,reliability,sum(balance) open,
     coalesce(sum(balance) filter(where due<reference_day),0) overdue,
     sum(balance*(reference_day-due)) filter(where due<reference_day) late_days,
     count(*) filter(where due>=issued and issued between (reference_day-interval '12 months')::date and reference_day) documents,
     count(*) filter(where due is null or issued is null or due<issued or issued>reference_day) missing_due,
     count(*) as open_count,
     count(*) filter(where age_bucket>0) as overdue_count,
     jsonb_build_array(
       coalesce(sum(balance) filter(where age_bucket=0),0),
       coalesce(sum(balance) filter(where age_bucket between 1 and 15),0),
       coalesce(sum(balance) filter(where age_bucket between 16 and 30),0),
       coalesce(sum(balance) filter(where age_bucket between 31 and 60),0),
       coalesce(sum(balance) filter(where age_bucket between 61 and 90),0),
       coalesce(sum(balance) filter(where age_bucket>90),0),
       coalesce(sum(balance) filter(where age_bucket is null),0)
     ) aging

   from documents group by customer,reference_day,published_at,reliability
 )
 select coalesce(jsonb_object_agg(customer,jsonb_build_object(
   'open',open,'overdue',case when missing_due=0 then overdue end,
   'age',case when missing_due=0 then late_days/nullif(overdue,0) end,
   'documents',documents,'missing_due',missing_due,'period_end',reference_day,
   'capture_at',published_at,'fresh',true,'reliability',reliability,'observed_only',true,'open_count',open_count,'overdue_count',overdue_count,'aging',aging
 )), '{}'::jsonb) || (
      select coalesce(jsonb_object_agg(x.internal_id,jsonb_build_object(
        'open',0,'overdue',0,'age',null,'documents',current.metrics->'documents',
        'missing_due',0,'period_end',capture.reference_day,'capture_at',capture.published_at,
        'fresh',true,'reliability',capture.reliability,'observed_only',true,
        'zero_balance_confirmed',true,'open_count',0,'overdue_count',0,'aging','[0,0,0,0,0,0,0]'::jsonb)), '{}'::jsonb)
      from allowed x cross join capture
      join private.eva_score_current current on (current.company_id,current.customer_id)=(c,x.internal_id)
      where current.metrics->>'source_run_id'=capture.run_id::text
        and current.metrics->>'zero_balance_confirmed'='true'
        and not private.eva_financial_pending(c,x.internal_id,current.metrics)
        and capture.reliability in ('reconciled','certified')
        and not exists(select from by_customer existing where existing.customer=x.internal_id)
    ) from by_customer
$function$
;
CREATE OR REPLACE FUNCTION public.eva_sales_page(target_company uuid, first_day date, last_day date, filters jsonb, sort_by text, page_number integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(
    case when h.customer_id is not null
      then r.invoice || jsonb_build_object('customerId',h.customer_id::text)
      else r.invoice end
    order by r.ordinality),'[]'::jsonb)
  from eva_compact.eva_report_page_rows(target_company,greatest(first_day,date '2025-01-01'),
    last_day,filters,sort_by,page_number) with ordinality r
  left join eva_compact.sales_details_header h on h.company_id=target_company
    and h.doc=case when r.invoice->>'id' ~ '^[1-9][0-9]{0,17}$' then (r.invoice->>'id')::bigint end;
$function$
;
CREATE OR REPLACE FUNCTION public.eva_commercial_history(c uuid, customer text)
 RETURNS TABLE(score smallint, policy_version integer, period_start date, period_end date, evaluated_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
  select z.score,z.policy_version,z.period_start,z.period_end,z.evaluated_at
  from public.eva_commercial_read(c,array[customer]) scoped
  join private.eva_intelligence_snapshots z on (z.company_id,z.model,z.customer_id)=(c,'commercial',scoped.customer_id)
  join private.eva_intelligence_policies p on (p.company_id,p.model,p.version)=(z.company_id,z.model,z.policy_version)
  where p.approved_at<=now()
  order by z.period_end desc,z.policy_version desc,z.evaluated_at desc
  limit 365
$function$
;
CREATE OR REPLACE FUNCTION public.eva_commercial_factors(c uuid, customer text, evaluated timestamp with time zone, version integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
  select jsonb_build_object('policy_version',s.policy_version,'evaluated_at',s.evaluated_at,'factors',
    jsonb_strip_nulls(jsonb_build_object(
      'volume',s.factors->'volume','frequency',s.factors->'frequency',
      'continuity',s.factors->'continuity','tenure',s.factors->'tenure',
      'growth',s.factors->'growth','share',s.factors->'share',
      'trend',s.factors->'trend','recency',s.factors->'recency')))
  from public.eva_commercial_read(c,array[customer]) visible
  join lateral (
    select x.policy_version,x.evaluated_at,x.factors
    from private.eva_intelligence_snapshots x
    where (x.company_id,x.model,x.customer_id)=(c,'commercial',visible.customer_id)
      and x.policy_version=visible.policy_version and x.evaluated_at=visible.evaluated_at
    order by x.source_run_id desc
    limit 1
  ) s on true
  where visible.evaluated_at=evaluated and visible.policy_version=version;
$function$
;
CREATE OR REPLACE FUNCTION public.eva_sales_products(c uuid, first_day date, last_day date, filters jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
  if first_day is null or last_day is null or last_day-first_day not between 0 and 92 then
    raise exception 'Selecciona un período de hasta 93 días para consultar productos.';
  end if;
  if not exists(select from private.eva_employee_permissions(c,auth.uid()) p
    where p.access_level in ('owner','admin') or private.eva_sales_seller(c) or private.general_sales_locations(c) is not null) then
    raise exception 'Sin acceso a Ventas.' using errcode='42501';
  end if;
  with documents as materialized (
    select distinct i.invoice->>'id' id,i.invoice->>'number' document_number,(i.invoice->>'amount')::numeric amount
    from eva_compact.eva_report_rows(c,greatest(first_day,date '2025-01-01'),last_day) i
    where eva_compact.eva_report_filter(i.invoice,filters,c)
  ), matched as materialized (
    select distinct h.doc
    from documents d join eva_compact.sales_details_header h on h.company_id=c and h.doc=
      case when d.id ~ '^[0-9]{1,18}$' then d.id::bigint end
    join eva_compact.dictionary n on (n.company_id,n.id)=(h.company_id,h.document_number)
    where n.value=d.document_number
      and exists(select from eva_compact.sales_details_line l where l.company_id=c and l.doc=h.doc
        group by l.doc having count(l.amount)=count(*) and round(sum(l.amount)*100)=d.amount)
  ), lines as materialized (
    select l.*, coalesce(nullif(n.value,''),'Sin producto identificado') label, u.value unit
    from matched m join eva_compact.sales_details_line l on l.company_id=c and l.doc=m.doc
    left join eva_compact.dictionary n on (n.company_id,n.id)=(l.company_id,l.item_name)
    left join eva_compact.dictionary u on (u.company_id,u.id)=(l.company_id,l.units)
  ), products as (
    select item_id,label,unit,sum(quantity) quantity,sum(amount) amount,
      sum(estimated_cost) cost,sum(estimated_gross_profit) profit,
      round(100*sum(estimated_gross_profit)/nullif(sum(amount) filter(where estimated_gross_profit is not null),0),2) margin,
      count(*) line_count,count(estimated_cost) cost_lines,count(estimated_gross_profit) profit_lines
    from lines group by item_id,label,unit order by sum(amount) desc,label,item_id,unit limit 50
  ), totals as (
    select count(*) line_count,count(estimated_cost) cost_lines,count(estimated_gross_profit) profit_lines,
      sum(estimated_cost) cost,sum(estimated_gross_profit) profit,
      sum(amount) filter(where estimated_gross_profit is not null) comparable_sales
    from lines
  )
  select jsonb_build_object('documents',(select count(*) from documents),'matched',(select count(*) from matched),
    'line_count',line_count,'cost_lines',cost_lines,'profit_lines',profit_lines,'cost',cost,'profit',profit,
    'margin',round(100*profit/nullif(comparable_sales,0),2),
    'products',coalesce((select jsonb_agg(to_jsonb(p) order by p.amount desc,p.label,p.item_id,p.unit) from products p),'[]'))
  into result from totals;

  if coalesce(private.company_access(c),'') not in ('owner','admin') then
    result := (result - array['cost','profit','margin','cost_lines','profit_lines'])
      || jsonb_build_object('products',coalesce((
        select jsonb_agg(row.value - array['cost','profit','margin','cost_lines','profit_lines'] order by row.position)
        from jsonb_array_elements(result->'products') with ordinality row(value,position)
      ),'[]'::jsonb));
  end if;
  return result;

end $function$
;
CREATE OR REPLACE FUNCTION eva_compact.eva_visible_invoice_rows(target_company uuid, first_day date, last_day date, management boolean, seller text)
 RETURNS TABLE(day date, invoice jsonb)
 LANGUAGE sql
 STABLE
AS $function$
  with archive as materialized (
    select (i->>'date')::date d,i
    from public.read_eva_sales_archive(target_company,first_day,last_day) a
    cross join lateral jsonb_array_elements(a.invoices) i
    where $5 is null
    union all
    select a.transaction_date,a.document||jsonb_build_object('id',a.record_id)
    from public.eva_transaction_archive a
    where $5 is not null and a.company_id=target_company and a.kind='invoice'
      and a.transaction_date between first_day and last_day and a.document->>'amount' is not null
      and private.followup_name_key(a.document->>'seller')=$5
      and exists(select from public.eva_transaction_archive_state s where s.company_id=target_company)
  ), archive_months as (
    select distinct date_trunc('month',d::timestamp)::date as month from archive
  )
  select a.d,a.i from archive a where ($4 or ($5 is not null and private.location_key(a.i->>'location')=any((select private.eva_sales_locations(target_company))::text[]))) and not exists(select 1 from eva_sync.document_exclusions x where x.company_id=target_company and x.document_type='invoice' and x.internal_id=a.i->>'id')
  union all
  select r.sale_day,r.invoice from eva_compact.reporting_invoice_rows r
  where ($4 or ($5 is not null and private.location_key(r.invoice->>'location')=any((select private.eva_sales_locations(target_company))::text[]))) and r.company_id=target_company
    and r.month_start between date_trunc('month',first_day::timestamp)::date and last_day
    and r.sale_day between first_day and last_day and not exists(select 1 from eva_sync.document_exclusions x where x.company_id=target_company and x.document_type='invoice' and x.internal_id=r.document_id)
    and (($4 and not exists(select from archive_months a where a.month=r.month_start))
      or ($5 is not null and private.followup_name_key(r.invoice->>'seller')=$5
        and not exists(select from archive a where a.d=r.sale_day and a.i->>'number'=r.invoice->>'number')))
$function$
;
CREATE OR REPLACE FUNCTION private.general_sales_locations(c uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.eva_sales_location_keys(c,p.locations)
  from private.eva_employee_permissions(c,auth.uid()) p
  where p.access_level='employee' and exists (
    select from public.company_members m join public.company_roles r on r.company_id=m.company_id
      and (r.id=m.role_id or r.id=any(m.additional_role_ids))
    where (m.company_id,m.user_id)=(c,auth.uid()) and m.active
      and private.role_assignment(r.name)='sales_management'
  )
$function$
;
CREATE OR REPLACE FUNCTION private.general_sales_location_allowed(c uuid, location text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(private.location_key(location)=any(private.general_sales_locations(c)),false)
$function$
;
CREATE OR REPLACE FUNCTION private.eva_sales_seller(c uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select from public.company_members m join public.company_roles r on r.company_id=m.company_id
    and (r.id=m.role_id or r.id=any(m.additional_role_ids))
    where (m.company_id,m.user_id)=(c,auth.uid()) and m.active and private.role_assignment(r.name)='sales')
$function$
;
CREATE OR REPLACE FUNCTION private.seller_portfolio(target_company uuid)
 RETURNS TABLE(internal_id text, fields jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with viewer as materialized (select * from private.customer_catalog_scope(target_company))
  select c.internal_id,c.fields from viewer v join public.customers c
    on c.company_id=target_company and c.sales_rep_key=v.rep and c.location_key=any(v.locations)
  where v.workspace='seller' and nullif(v.rep,'') is not null
$function$
;
CREATE OR REPLACE FUNCTION public.eva_catalog_seller(target_company uuid, query_text text, page_number integer, filter_route text, filter_terms text, overdue_days integer, exclude_mask integer, status_filter text)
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
CREATE OR REPLACE FUNCTION private.followup_name_key(value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select btrim(regexp_replace(translate(lower(coalesce(value, '')),
    'áéíóúüñ', 'aeiouun'), '[^[:alnum:]]+', ' ', 'g'))
$function$
;
CREATE OR REPLACE FUNCTION private.eva_listing_match(f jsonb, mask integer, wanted text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select (wanted='all' or (wanted='inactive')=(regexp_replace(lower(btrim(coalesce(f->>'CAD Territory',''))),'[[:space:]]*-[[:space:]]*','-','g') in ('inactiva','inactivo-fd')))
 and not exists(select from (values(1,'CAD Territory'),(2,'Customer Location'),(4,'Terms'),(8,'Sales Rep')) x(bitmask,field)
 where (mask & bitmask)<>0 and lower(regexp_replace(coalesce(f->>x.field,''),'[[:space:]]+','','g')) in ('','-','—','--','n/a','na','null','none','sinruta','sinasignar','sinlocación','sintérminos','sinvendedor','-none-'))
$function$
;
CREATE OR REPLACE FUNCTION private.catalog_index_text(customer_id text, fields jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select private.followup_name_key(
    customer_id || ' ' || coalesce(fields->>'Name', '') || ' ' || coalesce(fields->>'Company Name', '')
    || ' ' || coalesce(fields->>'Billing City', '') || ' ' || coalesce(fields->>'Customer Location', '')
    || ' ' || coalesce(fields->>'CAD Territory', '') || ' ' || coalesce(fields->>'Phone', '')
    || ' ' || regexp_replace(coalesce(fields->>'Phone', ''), '[^0-9]', '', 'g')
    || ' ' || coalesce(fields->>'Sales Rep', '') || ' ' || coalesce(fields->>'Terms', ''))
$function$
;
CREATE OR REPLACE FUNCTION private.catalog_search_score(needle text, customer_id text, fields jsonb)
 RETURNS real
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select greatest(
    private.customer_search_score(needle, customer_id),
    private.customer_search_score(needle, fields->>'Company Name'),
    private.customer_search_score(needle, fields->>'Name'),
    private.customer_search_score(needle, fields->>'Billing City'),
    private.customer_search_score(needle, fields->>'Customer Location'),
    private.customer_search_score(needle, fields->>'CAD Territory'),
    private.customer_search_score(needle, fields->>'Phone'),
    private.customer_search_score(needle, fields->>'Sales Rep'),
    private.customer_search_score(needle, fields->>'Terms')
  )
$function$
;
CREATE OR REPLACE FUNCTION private.company_access(target_company uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select r.access_level from public.company_members m
  join public.company_roles r on r.company_id = m.company_id and r.id = m.role_id
  where m.company_id = target_company and m.user_id = auth.uid() and m.active
$function$
;
CREATE OR REPLACE FUNCTION private.eva_sync_document(kind text, id text, p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id',id,'kind',kind,'number',p->>'document_number','date',p->>'transaction_date',
    'customerId',nullif(btrim(p->>'customer_id'),''),'customer',p->>'customer_name','status',p->>'status',
    'currency',p->>'currency','amount',round(eva_sync.ev_numeric(p->>'amount')*100),
    'balance',round(eva_sync.ev_numeric(p->>'amount_remaining')*100),
    'seller',p->>'sales_rep','territory',p->>'territory','location',coalesce(nullif(p->>'customer_location',''),p->>'location'),
    'due',p->>'due_date','created',p->>'created_at','modified',p->>'last_modified_at','terms',p->>'terms')
$function$
;
CREATE OR REPLACE FUNCTION private.eva_customer_history_date(raw text)
 RETURNS date
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case when raw ~ '^\d{4}-\d{2}-\d{2}$' then raw::date
    when raw ~ '^\d{1,2}/\d{1,2}/\d{4}$' then to_date(raw,'MM/DD/YYYY') end
$function$
;
CREATE OR REPLACE FUNCTION private.general_sales_invoice(invoice jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) from jsonb_each(invoice)
  where key=any(array['id','number','date','amount','balance','customer','customerId','seller','location','route','paymentMethod','status','due','currency'])
$function$
;
CREATE OR REPLACE FUNCTION private.eva_operational_credit(doc jsonb, issued date, today date DEFAULT ((now() AT TIME ZONE 'America/New_York'::text))::date)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(issued between today-90 and today
    and case when doc->>'balance' ~ '^-?[0-9]{1,12}$' then abs((doc->>'balance')::bigint)>0 else false end
    and nullif(btrim(doc->>'status'),'') is not null
    and lower(btrim(coalesce(doc->>'status',''))) !~ '(void|cancel|anulad|fully applied|applied in full|totalmente aplicado|aplicado en su totalidad)',false)
$function$
;
CREATE OR REPLACE FUNCTION private.eva_document_number(value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE STRICT
 SET search_path TO ''
AS $function$
  select upper(regexp_replace(value,'[[:space:]#-]+','','g'))
$function$
;
CREATE OR REPLACE FUNCTION eva_sync.document_excluded(c uuid, k text, id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists(select from eva_sync.document_exclusions e
    where (e.company_id,e.document_type,e.internal_id)=(c,k,id))
$function$
;
CREATE OR REPLACE FUNCTION private.eva_credit_metadata(c uuid, k text, documents jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
$function$
;
CREATE OR REPLACE FUNCTION eva_sync.product_document_excluded(c uuid, customer text, sale_day date, document text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists(select from eva_sync.document_exclusions x join eva_sync.document_events e using(event_key)
    where x.company_id=c and x.document_type='invoice' and x.customer_id=customer
      and sale_day in (x.first_affected_day,x.financial_day) and e.document_number=document
      and not exists(select from eva_sync.invoices i where i.company_id=c and i.internal_id<>x.internal_id
        and i.payload->>'document_number'=document))
$function$
;
CREATE OR REPLACE FUNCTION public.load_customer_financial_summary_pre2886(target_company uuid, target_customer text)
 RETURNS TABLE(kind text, documents jsonb, queried_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with allowed as materialized (
    select target_company c,target_customer k where private.customer_quick_financial_access(target_company,target_customer)
  ), synced as materialized (
    select x.* from allowed a cross join lateral private.eva_synced_customer_open(a.c,a.k) x
  )
  select * from synced
  union all
  select f.* from allowed a cross join lateral public.load_customer_financial_summary_legacy_20261208(a.c,a.k) f
    where not exists(select from synced s where s.kind=f.kind)
$function$
;
CREATE OR REPLACE FUNCTION private.receivables_snapshot_scope(target_company uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when p.access_level in ('owner','admin') then 'business'
    else jsonb_build_array(m.customer_location,m.additional_locations)::text end
  from private.eva_employee_permissions(target_company,auth.uid()) p
  join public.company_members m on (m.company_id,m.user_id) = (target_company,auth.uid())
  join public.companies c on c.id = m.company_id
  where p.collections and c.netsuite_account = '5616726'
$function$
;
CREATE OR REPLACE FUNCTION eva_sync.ev_numeric(value text)
 RETURNS numeric
 LANGUAGE plpgsql
 IMMUTABLE STRICT
 SET search_path TO ''
AS $function$
declare v text:=btrim(value);
begin
 if v='' then return null; end if;
 if v !~ '^[+-]?(([0-9]+|[0-9]{1,3}(,[0-9]{3})+)(\.[0-9]+)?|\.[0-9]+)$' then
  raise exception 'Formato numÃ©rico EV no reconocido';
 end if;
 return replace(v,',','')::numeric;
end $function$
;
CREATE OR REPLACE FUNCTION private.legacy_route_date(value text)
 RETURNS date
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare parts text[];
begin
  if btrim(value) ~ '^\d{4}-\d{2}-\d{2}$' then return btrim(value)::date; end if;
  parts:=regexp_match(btrim(value),'^(\d{1,2})/(\d{1,2})/(\d{4})$');
  if parts is not null then return make_date(parts[3]::integer,parts[1]::integer,parts[2]::integer); end if;
  return null;
exception when datetime_field_overflow or invalid_datetime_format then return null;
end
$function$
;
CREATE OR REPLACE FUNCTION private.eva_delivery_document_customer(c uuid, document_row jsonb)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(
    case document_row->>'kind'
      when 'INVOICE' then (select i.payload->>'customer_id' from eva_sync.invoices i
        where (i.company_id,i.internal_id,i.payload->>'document_number')=(c,document_row->>'invoiceId',document_row->>'document'))
      when 'CREDIT' then (select i.payload->>'customer_id' from eva_sync.credit_memos i
        where (i.company_id,i.internal_id,i.payload->>'document_number')=(c,document_row->>'invoiceId',document_row->>'document'))
    end,
    (select h.document->>'customerId' from public.eva_transaction_archive h
      where (h.company_id,h.kind,h.record_id,h.document->>'number')=(c,lower(document_row->>'kind'),document_row->>'invoiceId',document_row->>'document')))
$function$
;
CREATE OR REPLACE FUNCTION private.eva_driver_notice_allowed(c uuid, f uuid, customer text, legacy_allowed boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when exists(select from private.eva_route_activity a where (a.company_id,a.followup_id)=(c,f))
    then exists(select from private.eva_driver_followup_recipients(c,customer) r where r.user_id=auth.uid())
    else legacy_allowed end
$function$
;
CREATE OR REPLACE FUNCTION private.location_key(location text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select nullif(lower(btrim(regexp_replace(location, '[[:space:]]+', ' ', 'g'))), '')
$function$
;
CREATE OR REPLACE FUNCTION private.eva_archive_document_access(target_company uuid, doc jsonb, document_kind text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when private.general_sales_locations(target_company) is not null then
    document_kind in ('invoice','credit') and private.general_sales_location_allowed(target_company,doc->>'location')
  else coalesce(private.field_workspace(target_company)='management',false)
    or (document_kind='invoice' and private.field_workspace(target_company)='other' and private.sales_visit_access(target_company,doc->>'seller',doc->>'location',true))
    or (private.field_workspace(target_company) in ('seller','other') and exists (
      select 1 from public.customers c where c.company_id=target_company
        and (c.internal_id=nullif(doc->>'customerId','') or (
          nullif(doc->>'customerId','') is null and private.followup_name_key(doc->>'customer') in
            (private.followup_name_key(c.fields->>'Name'),private.followup_name_key(c.fields->>'Company Name'))
          and not exists(select 1 from public.customers duplicate where duplicate.company_id=c.company_id
            and duplicate.internal_id<>c.internal_id and private.followup_name_key(doc->>'customer') in
              (private.followup_name_key(duplicate.fields->>'Name'),private.followup_name_key(duplicate.fields->>'Company Name')))))
        and private.customer_quick_financial_access(target_company,c.internal_id)
        and (document_kind='credit' or (document_kind='invoice' and (private.billing_access(target_company)
          or private.receivables_snapshot_scope(target_company) is not null))
          or (document_kind='invoice' and private.field_workspace(target_company)='seller'))
    )) end
$function$
;
CREATE OR REPLACE FUNCTION private.assigned_driver_customers(target_company uuid, target_day date)
 RETURNS TABLE(sheet_id text, row_key text, customer_id text, fields jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select sheet->>'id', stop->>'key', c.internal_id, c.fields
  from public.driver_route_assignments a
  join public.company_members m on m.company_id=a.company_id and m.user_id=a.user_id and m.active
  join private.delivery_sheets f on f.company_id=a.company_id
    and f.route_day<=(now() at time zone 'America/New_York')::date
    and (target_day is null or f.route_day=target_day)
  cross join lateral jsonb_array_elements(sheet->'rows') stop
  join lateral (
    select min(candidate.internal_id) as internal_id from public.customers candidate
    left join public.eva_transaction_archive invoice on invoice.company_id=f.company_id and invoice.kind='invoice'
      and invoice.record_id=nullif(stop->>'invoiceId','')
    where candidate.company_id=f.company_id and (
      candidate.internal_id=
  coalesce((select nullif(btrim(i.payload->>'customer_id'),'') from eva_sync.invoices i
    where i.company_id=f.company_id and i.internal_id=stop->>'invoiceId'
      and i.payload->>'document_number'=stop->>'document'),nullif(invoice.document->>'customerId',''))
 or
      (
  coalesce((select nullif(btrim(i.payload->>'customer_id'),'') from eva_sync.invoices i
    where i.company_id=f.company_id and i.internal_id=stop->>'invoiceId'
      and i.payload->>'document_number'=stop->>'document'),nullif(invoice.document->>'customerId',''))
 is null and nullif(private.followup_name_key(stop->>'customer'),'') is not null
        and private.followup_name_key(stop->>'customer') in
          (private.followup_name_key(candidate.fields->>'Name'),private.followup_name_key(candidate.fields->>'Company Name'))))
    having count(*)=1
  ) matched on true
  join public.customers c on c.company_id=f.company_id and c.internal_id=matched.internal_id
  where a.company_id=target_company and a.user_id=auth.uid()
    and exists(select 1 from public.company_roles r where r.company_id=m.company_id
      and (r.id=m.role_id or r.id=any(m.additional_role_ids)) and private.role_assignment(r.name)='driver')
    and private.eva_driver_route_matches(a.company_id,f.route_day,sheet->>'id',a.route_label,sheet#>>'{header,driver}',a.user_id) and stop->>'kind'='INVOICE'
    and nullif(stop->>'key','') is not null and nullif(sheet->>'id','') is not null
$function$
;
CREATE OR REPLACE FUNCTION private.eva_financial_period_at(c uuid, evaluated_at timestamp with time zone)
 RETURNS TABLE(first_day date, last_day date, zone text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select (d.eval_day-interval '12 months')::date,d.eval_day,z.name::text
  from private.eva_financial_company_timezone t
  join pg_timezone_names z on z.name=t.zone
  cross join lateral (select (evaluated_at at time zone z.name)::date as eval_day) d
  where t.company_id=c
$function$
;
CREATE OR REPLACE FUNCTION private.eva_financial_pending(c uuid, k text, m jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select case
   when m is null then false
   when exists(select from private.eva_intelligence_queue q
     where q.company_id=c and q.model='financial' and q.policy_version in (2,3)
       and q.customer_id=k and q.processed_at is null
       and q.source_run_id::text is distinct from m->>'source_run_id'
       and exists(select from eva_sync.publication_pilot op where op.company_id=c
         and op.source='openInvoices' and op.run_id=q.source_run_id)) then true
   when m->>'activity_state'='inactive' then false
   when (m->>'capture_at')::timestamptz < now()-interval '48 hours' then true
   when m->>'zero_balance_confirmed'='true' then
     not private.eva_verified_zero_exposure(c,k,(m->>'source_run_id')::uuid,(m->>'capture_at')::timestamptz)
   when m->>'open' is null and (m->>'history_documents')::int>=coalesce((m->>'minimum_documents')::int,5)
     then true
   else false end
$function$
;
CREATE OR REPLACE FUNCTION private.eva_documentary_absences_resolved(c uuid, r uuid, cutoff timestamp with time zone, result jsonb, protected jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case
    when result->>'missing_retained'='0' then true
    when r is null or cutoff is null or jsonb_typeof(protected) is distinct from 'array' then false
    when jsonb_array_length(protected)::text is distinct from result->>'missing_retained' then false
    else (
      select count(*)=count(distinct row->>'internal_id') and
        coalesce(bool_and(private.eva_confirmed_invoice_exclusion(c,row->>'internal_id',cutoff)),false)
      from jsonb_array_elements(protected) row
    ) end
$function$
;
CREATE OR REPLACE FUNCTION eva_sync.ev_modified(value text)
 RETURNS timestamp without time zone
 LANGUAGE plpgsql
 IMMUTABLE STRICT
 SET search_path TO ''
AS $function$
declare m text[]; h integer;
begin
 m:=regexp_match(lower(btrim(value)), '^([0-9]{1,2})/([0-9]{1,2})/([0-9]{4})( +([0-9]{1,2}):([0-9]{2}) +(am|pm))?$');
 if m is null then return null; end if;
 if m[5] is not null and (m[5]::integer not between 1 and 12 or m[6]::integer not between 0 and 59) then return null; end if;
 h:=coalesce(m[5]::integer % 12,0)+case when m[7]='pm' then 12 else 0 end;
 return make_timestamp(m[3]::integer,m[1]::integer,m[2]::integer,h,coalesce(m[6]::integer,0),0);
exception when datetime_field_overflow then return null;
end $function$
;
CREATE OR REPLACE FUNCTION eva_compact.eva_report_page_rows(target_company uuid, first_day date, last_day date, filters jsonb, sort_by text, page_number integer)
 RETURNS TABLE(day date, invoice jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$

begin
  return query
  select r.day,r.invoice from eva_compact.eva_report_rows(target_company,first_day,last_day) r
  where eva_compact.eva_report_filter(r.invoice,filters,target_company)
  order by
    case when sort_by='date-asc' then r.day end,
    case when sort_by='amount-asc' then (r.invoice->>'amount')::numeric end,
    case when sort_by='amount-desc' then (r.invoice->>'amount')::numeric end desc,
    case when right(sort_by,4)='-asc' then r.invoice->>case split_part(sort_by,'-',1)
      when 'customer' then 'customer' when 'number' then 'number' when 'route' then 'route'
      when 'payment' then 'paymentMethod' when 'seller' then 'seller' when 'location' then 'location' end end,
    case when right(sort_by,5)='-desc' then r.invoice->>case split_part(sort_by,'-',1)
      when 'customer' then 'customer' when 'number' then 'number' when 'route' then 'route'
      when 'payment' then 'paymentMethod' when 'seller' then 'seller' when 'location' then 'location' end end desc,
    r.day desc,
    r.invoice->>'number',
    r.invoice->>'id'
  limit 25 offset greatest(0,page_number)::bigint*25;
end
$function$
;
CREATE OR REPLACE FUNCTION eva_compact.eva_report_filter(invoice jsonb, filters jsonb, target_company uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  select (coalesce(filters->>'seller','')='' or invoice->>'seller'=filters->>'seller')
    and (coalesce(filters->>'location','')='' or private.location_key(invoice->>'location')=any((select private.eva_sales_location_keys(target_company,array[filters->>'location']))::text[]))
    and (coalesce(filters->>'route','')='' or btrim(invoice->>'route')=filters->>'route')
    and (coalesce(filters->>'payment','')='' or lower(btrim(invoice->>'paymentMethod'))=filters->>'payment')
    and (coalesce(filters->>'customer','')='' or lower(btrim(invoice->>'customer'))=lower(btrim(filters->>'customer')))
    and (filters->>'minimum' is null or (invoice->>'amount')::numeric >= (filters->>'minimum')::numeric)
    and (filters->>'maximum' is null or (invoice->>'amount')::numeric <= (filters->>'maximum')::numeric)
    and strpos(lower(concat_ws(' ',invoice->>'customer',invoice->>'number')),lower(btrim(coalesce(filters->>'query',''))))>0
$function$
;
CREATE OR REPLACE FUNCTION private.eva_sales_locations(c uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.eva_sales_location_keys(c,coalesce((
    select p.locations from private.eva_employee_permissions(c,auth.uid()) p where private.eva_sales_seller(c)
  ),'{}'))
$function$
;
CREATE OR REPLACE FUNCTION private.eva_sales_location_keys(c uuid, requested text[])
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with names as materialized (
    select location_key as full_key from public.customers where company_id=c
    union
    select private.location_key(location) from public.company_location_settings where company_id=c
  ), aliases as (
    select btrim(regexp_replace(full_key,'^.*:','')) as short_key,min(full_key) as full_key
    from names where nullif(full_key,'') is not null
    group by 1 having count(*)=1
  ), requested_keys as (
    select distinct private.location_key(raw) as key from unnest(requested) raw
    where nullif(btrim(raw),'') is not null
  )
  select coalesce(array_agg(distinct result.key),'{}')
  from (
    select key from requested_keys
    union all
    select a.short_key from aliases a join requested_keys r on r.key=a.full_key
    union all
    select a.full_key from aliases a join requested_keys r on r.key=a.short_key
  ) result where nullif(result.key,'') is not null
$function$
;
CREATE OR REPLACE FUNCTION private.eva_settlement_amount(raw text)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE STRICT
 SET search_path TO ''
AS $function$
  select case when
    btrim(raw) ~ '^[+-]?([0-9]+(\.[0-9]{1,2})?|[0-9]{1,3}(,[0-9]{3})+(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    and replace(btrim(raw),',','') ~ '^[+-]?([0-9]{1,14}(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    then replace(btrim(raw),',','')::numeric end
$function$
;
CREATE OR REPLACE FUNCTION private.eva_customer_workbook_key(value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select regexp_replace(lower(btrim(value)), '[^[:alnum:]]+', '', 'g')
$function$
;
CREATE OR REPLACE FUNCTION private.eva_verified_invoice_settlements(c uuid, customer text, earliest date, latest date)
 RETURNS TABLE(id text, issued date, due date, settled date)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with docs as materialized (
    select i.internal_id id,i.payload->>'document_number' number,i.payload->>'currency' currency,
      private.legacy_route_date(i.payload->>'transaction_date') issued,
      private.legacy_route_date(i.payload->>'due_date') due,
      private.eva_settlement_amount(i.payload->>'amount') original
    from eva_sync.invoices i
    where i.company_id=c and i.payload->>'customer_id'=customer
      and lower(btrim(i.payload->>'status'))='paid in full'
      and (i.payload->>'amount_remaining') ~ '^\+?(0+(\.0+)?|\.0+)$'
      and i.payload->>'currency' ~ '^[A-Z]{3}$'
      and not eva_sync.document_excluded(c,'invoice',i.internal_id)
  ), applications as (
    select d.id,d.issued,d.due,d.original,a.payment_id,a.line_unique_key,
      private.eva_settlement_amount(a.payload->>'applied_amount') applied,
      private.legacy_route_date(p.payload->>'transaction_date') payment_day,
      (
        p.internal_id is not null and p.payload->>'customer_id'=customer and a.payload->>'customer_id'=customer
        and p.payload->>'currency'=d.currency and p.payload->>'status'='Deposited'
        and a.payload->>'applied_document_number'=d.number and a.payload->>'applied_transaction_type'='Invoice'
        and a.payload->>'transaction_type'='Payment' and a.applied_link_type='Payment' and a.payload->>'is_posting'='Yes'
        and a.payload->>'exchange_rate' ~ '^1(\.0+)?$' and nullif(a.line_unique_key,'') is not null
        and private.legacy_route_date(a.payload->>'payment_date')=private.legacy_route_date(p.payload->>'transaction_date')
        and not eva_sync.document_excluded(c,'payment',a.payment_id)
      ) is true admissible
    from docs d
    join eva_sync.payment_applications a on (a.company_id,a.applied_transaction_id)=(c,d.id)
    left join eva_sync.payments p on (p.company_id,p.internal_id)=(c,a.payment_id)
    where d.issued between earliest and latest and d.due>=d.issued and d.original>0
  )
  select a.id,a.issued,a.due,max(a.payment_day)
  from applications a group by a.id,a.issued,a.due,a.original
  having bool_and((a.admissible and a.applied>0 and a.payment_day between a.issued and latest) is true)
    and count(*)=count(distinct (a.payment_id,a.line_unique_key)) and sum(a.applied)=a.original
$function$
;
CREATE OR REPLACE FUNCTION private.customer_search_score(needle text, candidate text)
 RETURNS real
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with normalized as (
    select private.followup_name_key(needle) as q, private.followup_name_key(candidate) as c
  )
  select case
    when q = '' or c = '' then 0
    when q = c then 1
    when replace(q, ' ', '') = replace(c, ' ', '') then 0.98
    when length(q) >= 5 and regexp_replace(q, '([[:alpha:]])\1+', '\1', 'g')
       = regexp_replace(c, '([[:alpha:]])\1+', '\1', 'g') then 0.96
    when strpos(' ' || c || ' ', ' ' || q || ' ') > 0 then 0.93
    when length(q) < 4 then case when strpos(c, q) > 0 then 0.8 else 0 end
    else greatest(
      extensions.similarity(q, c),
      extensions.word_similarity(q, c) * 0.89,
      case when strpos(c, q) > 0 then 0.86 else 0 end
    )
  end::real from normalized
$function$
;
CREATE OR REPLACE FUNCTION private.eva_synced_customer_open(target_company uuid, target_customer text)
 RETURNS TABLE(kind text, documents jsonb, queried_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r record;
begin
 for r in
  with raw as (
   select 'invoices'::text as k,i.internal_id,i.payload,i.updated_at,1 as sign
   from eva_sync.invoices i where i.company_id=target_company and i.payload->>'customer_id'=target_customer
   union all
   select 'credits',c.internal_id,c.payload,c.updated_at,-1
   from eva_sync.credit_memos c where c.company_id=target_company and c.payload->>'customer_id'=target_customer
  ), parsed as (
   select *,case when btrim(payload->>'amount_remaining') ~ '^[+-]?(([0-9]+|[0-9]{1,3}(,[0-9]{3})+)(\.[0-9]+)?|\.[0-9]+)$'
     then eva_sync.ev_numeric(payload->>'amount_remaining') end as remaining,
     btrim(regexp_replace(lower(coalesce(payload->>'status','')), '^.*:', '')) as status_key
   from raw
  )
  select p.k,coalesce(jsonb_agg(jsonb_build_object('number',p.payload->>'document_number','id',p.internal_id,'memo',nullif(p.payload->>'memo',''),'cents',round(abs(p.remaining)*100)::bigint*p.sign) order by p.internal_id)
    filter(where (case when p.k='invoices' then p.remaining>0 else p.remaining<>0 end) and p.status_key not in ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad')
      and (p.k='invoices' or p.status_key in ('open','abierto','abierta'))),'[]'::jsonb) as docs,max(p.updated_at) as stamp
  from parsed p group by p.k
  having count(*) filter(where (case when p.k='invoices' then p.remaining>0 else p.remaining<>0 end) and p.status_key not in ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad') and (p.k='invoices' or p.status_key in ('open','abierto','abierta')))>0 and bool_and(p.remaining is not null and coalesce(upper(btrim(p.payload->>'currency')),'') in ('USD','US DOLLAR','US DOLLARS','USA DOLLAR','USA DOLLARS') and nullif(btrim(p.payload->>'document_number'),'') is not null)
 loop
  kind:=r.k; documents:=r.docs; queried_at:=r.stamp; return next;
 end loop;
end $function$
;
CREATE OR REPLACE FUNCTION private.eva_verified_zero_exposure(c uuid, k text, open_run uuid, as_of timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists(
    select from eva_sync.publication_pilot op
    join eva_sync.publication_pilot bp on (bp.company_id,bp.source)=(op.company_id,'customerBalances')
    join eva_sync.sync_runs br on (br.company_id,br.source,br.id)=(bp.company_id,bp.source,bp.run_id)
    join eva_sync.customer_balances b on (b.company_id,b.customer_id)=(bp.company_id,k)
    left join eva_sync.staging_rows st on (st.company_id,st.run_id,st.row_key)=(bp.company_id,bp.run_id,jsonb_build_array(k))
    where (op.company_id,op.source,op.run_id,op.published_at)=(c,'openInvoices',open_run,as_of)
      and bp.published_at between now()-interval '48 hours' and now()
      and br.finished_at between now()-interval '48 hours' and now()
      and br.status in ('validated','published')
      and br.received_rows=br.expected_rows and br.expected_rows::text=bp.result->>'rows'
      and br.expected_rows>0 and br.stage_manifest is not null
      and (b.run_id=bp.run_id or st.payload=b.payload)
      and private.eva_settlement_amount(b.payload->>'balance')=0
      and private.eva_settlement_amount(b.payload->>'current_balance')=0
      and private.eva_settlement_amount(b.payload->>'overdue_balance')=0
  )
$function$
;
CREATE OR REPLACE FUNCTION private.eva_confirmed_invoice_exclusion(c uuid, id text, cutoff timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists(
    select from eva_sync.document_exclusions x join eva_sync.document_events e using(event_key)
    where (x.company_id,x.document_type,x.internal_id)=(c,'invoice',id)
      and (e.company_id,e.document_type,e.internal_id)=(c,'invoice',id)
      and e.origin='netsuite_saved_search_2890' and e.decision='confirmed'
      and e.effective_at<=cutoff and e.last_review_at<=cutoff
  )
$function$
;
CREATE OR REPLACE FUNCTION public.load_customer_financial_summary_legacy_20261208(target_company uuid, target_customer text)
 RETURNS TABLE(kind text, documents jsonb, queried_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with permitted as (
    select c.fields from public.customers c where c.company_id=target_company and c.internal_id=target_customer
      and private.customer_quick_financial_access(target_company,target_customer)
  ), names as (
    select distinct private.followup_name_key(raw.name) as key from permitted p
    cross join lateral unnest(array[p.fields->>'Name',p.fields->>'Company Name']) raw(name)
    where nullif(private.followup_name_key(raw.name),'') is not null
      and not exists(select 1 from public.customers other where other.company_id=target_company and other.internal_id<>target_customer
        and private.followup_name_key(raw.name) in(private.followup_name_key(other.fields->>'Name'),private.followup_name_key(other.fields->>'Company Name')))
  ), portfolio as (
    select s.payload,s.updated_at from public.receivables_snapshots s
    where s.company_id=target_company and s.scope='business' and exists(select 1 from names)
    order by s.updated_at desc,s.user_id limit 1
  ), archive_state as (
    select completed_at from public.eva_transaction_archive_state where company_id=target_company
  ), sources as (
    select s.kind,s.documents,s.queried_at,0 as priority from public.customer_financial_snapshots s
    where s.company_id=target_company and s.customer_id=target_customer and s.user_id=auth.uid() and exists(select 1 from permitted) and not exists(select 1 from archive_state)
    union all
    select s.kind,s.documents,s.queried_at,2 as priority from public.customer_financial_snapshots s
    join public.company_members admin on admin.company_id=s.company_id and admin.user_id=s.user_id and admin.active
    join public.company_roles role on role.company_id=admin.company_id and role.id=admin.role_id
    where s.company_id=target_company and s.customer_id=target_customer and s.kind='credits'
      and s.user_id<>auth.uid() and role.access_level in ('owner','admin') and exists(select 1 from permitted) and not exists(select 1 from archive_state)
    union all
    select k.summary_kind, coalesce((select jsonb_agg(jsonb_build_object('number',a.document->>'number',
      'id',a.record_id,'cents',(a.document->>'balance')::bigint * k.sign) order by a.transaction_date desc,a.record_id)
      from (
        select a.* from public.eva_transaction_archive a where a.company_id=target_company and a.kind=k.archive_kind and a.document->>'customerId'=target_customer
        union all
        select a.* from public.eva_transaction_archive a join names n on private.followup_name_key(a.document->>'customer')=n.key
        where a.company_id=target_company and a.kind=k.archive_kind and nullif(a.document->>'customerId','') is null
      ) a where (a.document->>'balance')::bigint>0
        and (a.kind<>'credit' or btrim(regexp_replace(lower(coalesce(a.document->>'status','')), '^.*:', '')) in ('open','abierto','abierta'))
        and btrim(regexp_replace(lower(coalesce(a.document->>'status','')), '^.*:', '')) not in
          ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad')
), '[]'::jsonb),
      st.completed_at, -1
    from archive_state st cross join (values ('invoice','invoices',1),('credit','credits',-1)) k(archive_kind,summary_kind,sign)
    where exists(select 1 from permitted) and (exists(select 1 from names)
      or exists(select 1 from public.eva_transaction_archive a
        where a.company_id=target_company and a.kind=k.archive_kind and a.document->>'customerId'=target_customer))
    union all
    select 'invoices',coalesce((select jsonb_agg(distinct jsonb_build_object('number',i->>'number','id',i->>'id','cents',i->'balance'))
      from jsonb_array_elements(p.payload->'customers') c cross join lateral jsonb_array_elements(c->'invoices') i
      where private.followup_name_key(c->>'name') in(select key from names)),'[]'::jsonb),p.updated_at,1 from portfolio p
    where not exists(select 1 from archive_state) and ( coalesce((p.payload->>'missing')::integer,0)=0 or exists(
      select 1 from jsonb_array_elements(p.payload->'customers') row
      where private.followup_name_key(row->>'name') in(select key from names)))
    union all
    select 'credits',coalesce((select jsonb_agg(d-'customer') from jsonb_array_elements(cc.documents) d
      where private.followup_name_key(d->>'customer') in(select key from names)),'[]'::jsonb),cc.queried_at,1
    from public.company_credit_cache cc where cc.company_id=target_company and exists(select 1 from names) and not exists(select 1 from archive_state)
  )
  select distinct on (s.kind) s.kind,s.documents,s.queried_at from sources s order by s.kind,s.queried_at desc,s.priority
$function$
;
CREATE OR REPLACE FUNCTION public.eva_sales_live_status(target_company uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with calendar as (
    select (now() at time zone 'America/New_York')::date today
  ), historical as (
    select count(*) blocks,max(b.committed_at) stamp,range_agg(daterange(b.date_from,b.date_to,'[]')) covered
    from eva_compact.import_blocks b cross join calendar
    where b.company_id=target_company and b.source='salesDetails' and b.date_from<=today
      and b.date_to>=date_trunc('month',today::timestamp)::date
  )
  select jsonb_build_object('day',today,'baseline_day',c.baseline_day,
    'modified_day', c.modified_day, 'observed_at', greatest(c.observed_at,c.baseline_at,c.priority_at),
    'priority_day',c.priority_day, 'priority_at',c.priority_at,
    'current_covered',coalesce(c.baseline_day=today and c.modified_day=today
      and c.observed_at>=now()-interval '10 minutes'
      and (extract(day from today)=1 or h.covered @> daterange(date_trunc('month',today::timestamp)::date,today,'[)'))
      and exists(select from eva_compact.sales_reporting_months s
        join eva_compact.reporting_indexed_months i using(company_id,month_start)
        where s.company_id=target_company and s.month_start=date_trunc('month',today::timestamp)::date
          and s.built_at=i.built_at and s.block_count=h.blocks and s.last_block_at is not distinct from h.stamp),false),
    'data_version', (select max(i.built_at) from eva_compact.reporting_indexed_months i where i.company_id=target_company),
    'last_closed_block', (select max(b.date_to) from eva_compact.import_blocks b
      where b.company_id=target_company and b.source='salesDetails'))
  from (select target_company company_id) requested left join eva_compact.sales_live_checkpoint c using(company_id)
  cross join calendar cross join historical h
  where private.company_access(target_company) is not null
$function$
;
CREATE OR REPLACE FUNCTION eva_sync.filter_document_array(c uuid, k text, original jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(r.doc order by r.ordinality),'[]'::jsonb)
  from jsonb_array_elements(original) with ordinality r(doc,ordinality)
  where not eva_sync.document_excluded(c,k,r.doc->>'id')
$function$
;
CREATE OR REPLACE FUNCTION private.eva_driver_followup_recipients(c uuid, customer text)
 RETURNS TABLE(user_id uuid, receives_calendar boolean, receives_sales boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select m.user_id,p.collections,s.seller
  from public.customers x join public.company_members m on m.company_id=x.company_id and m.active
  cross join lateral private.eva_employee_permissions(c,m.user_id) p
  cross join lateral (select p.sales_rep_key=x.sales_rep_key and exists(
    select from public.company_roles r where r.company_id=c and (r.id=m.role_id or r.id=any(m.additional_role_ids))
      and private.role_assignment(r.name)='sales'
  ) seller) s
  where (x.company_id,x.internal_id)=(c,customer) and (
    p.access_level in ('owner','admin') or (x.location_key=any(p.locations) and
      (p.collections or p.billing or private.eva_dispatch_member(c,m.user_id)
        or s.seller))
  )
$function$
;
CREATE OR REPLACE FUNCTION private.sales_visit_access(target_company uuid, seller text, location text, write_access boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.company_members m join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
    where m.company_id=target_company and m.user_id=auth.uid() and m.active and (
      (r.access_level in ('owner','admin') or (not write_access and private.general_sales_location_allowed(target_company,location)))
      or (private.field_workspace(target_company)='seller' and nullif(btrim(m.sales_rep),'') is not null
          and private.followup_name_key(m.sales_rep)=private.followup_name_key(seller))
      or (not write_access and private.field_workspace(target_company)='other' and ('collections'=any(m.operational_roles) or private.followup_name_key(r.name)='cuentas por cobrar')
          and location=any(array_append(m.additional_locations,m.customer_location)))
    )
  )
$function$
;
CREATE OR REPLACE FUNCTION private.billing_access(target_company uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select p.billing from private.eva_employee_permissions(target_company,auth.uid()) p),false)
$function$
;
CREATE OR REPLACE FUNCTION private.eva_driver_route_matches(c uuid, d date, s text, linked text, sheet_driver text, u uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (d<(now() at time zone 'America/New_York')::date or (private.eva_driver_link_enabled(c,u,linked) and exists(
      select from public.driver_route_assignments l cross join private.eva_employee_permissions(c,u) p
      join public.route_catalog r on (r.company_id,r.resource_id)=(c,l.resource_id)
      where (l.company_id,l.user_id)=(c,u) and private.location_key(r.territory)=any(p.locations)
    )))
    and coalesce((select a.driver_id=u and (d<(now() at time zone 'America/New_York')::date or exists(
      select from public.driver_route_assignments l where (l.company_id,l.user_id)=(c,u)
        and case when a.resource_id is not null then l.resource_id=a.resource_id
          when a.driver_label is not null then l.route_label=a.driver_label else false end
    )) from private.eva_route_dispatch a where (a.company_id,a.day,a.sheet_id)=(c,d,s)),
      (not exists(select from private.eva_route_cancellations x
    where (x.company_id,x.day,x.sheet_id)=(c,d,s)) and private.driver_sheet_matches(c,linked,sheet_driver)))
$function$
;
CREATE OR REPLACE FUNCTION eva_compact.eva_sales_summary_detail(target_company uuid, first_day date, last_day date, portfolio_from date, portfolio_to date, filters jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
with scoped as materialized (
 select day,(invoice->>'amount')::numeric amount,invoice->>'customer' raw_customer,
 invoice->>'seller' seller_name,invoice->>'location' location_name,btrim(invoice->>'route') raw_route,
 lower(btrim(invoice->>'paymentMethod')) payment_method,
 coalesce(nullif(invoice->>'customer',''),'Cliente sin nombre') customer,
 coalesce(nullif(btrim(invoice->>'route'),''),'Sin ruta') route,
 eva_compact.eva_report_filter(invoice,filters,target_company) matches
 from eva_compact.eva_report_rows(target_company,greatest(portfolio_from,date '2025-01-01'),portfolio_to)
), filtered as materialized (
  select day,amount,raw_customer,seller_name,location_name,customer,route from scoped where matches
), period as materialized (
  select * from filtered where day between first_day and last_day
), customer_stats as (
  select customer as name,sum(amount) amount,count(*) count,min(day) first,max(day) last from filtered group by 1
), route_stats as (
  select route name,sum(amount) amount,count(*) count,count(distinct raw_customer) customers
  from period group by 1
), months as (
  select date_trunc('month',d)::date as month,greatest(d::date,first_day) start_day,
    least((d+interval '1 month - 1 day')::date,last_day) end_day
  from generate_series(date_trunc('month',greatest(first_day,date '2025-01-01')::timestamp),
    date_trunc('month',last_day::timestamp),interval '1 month') d
), pending as (
  select m.month from months m
  cross join lateral (
    select count(*) n,max(b.committed_at) stamp,range_agg(daterange(b.date_from,b.date_to,'[]')) coverage
    from eva_compact.import_blocks b where b.company_id=target_company and b.source='salesDetails'
      and b.date_from <= (m.month+interval '1 month - 1 day')::date and b.date_to>=m.month
  ) marks
  where (coalesce(private.company_access(target_company),'') in ('owner','admin')
     or private.field_workspace(target_company)='seller')
    and (not coalesce(marks.coverage @> daterange(m.start_day,m.end_day,'[]'),false)
      or not exists(select from eva_compact.sales_reporting_months s
        join eva_compact.reporting_indexed_months i using(company_id,month_start)
        where s.company_id=target_company and s.month_start=m.month and i.built_at=s.built_at
        and s.block_count=marks.n and s.last_block_at is not distinct from marks.stamp))
)
select jsonb_build_object(
  'count',(select count(*) from period),'available',(select count(*) from scoped),
  'customers_count',(select count(distinct raw_customer) from period),
  'total',(select coalesce(sum(amount),0) from period),
  'months',coalesce((select jsonb_object_agg(m,total) from (
    select date_trunc('month',day::timestamp)::date m,sum(amount) total from period group by 1
  ) q),'{}'::jsonb),
  'pending',coalesce((select jsonb_agg(month order by month) from pending),'[]'::jsonb),
  'customers',coalesce((select jsonb_agg(to_jsonb(x)) from customer_stats x),'[]'::jsonb),
  'routes',coalesce((select jsonb_agg(to_jsonb(x)) from route_stats x),'[]'::jsonb),
  'sellers',coalesce((select jsonb_object_agg(label,value) from (select seller_name label,sum(amount) value from period where coalesce(seller_name,'')<>'' group by 1) x),'{}'::jsonb),
  'locations',coalesce((select jsonb_object_agg(label,value) from (select location_name label,sum(amount) value from period where coalesce(location_name,'')<>'' group by 1) x),'{}'::jsonb),
  'period_customers',coalesce((select jsonb_object_agg(customer,amount) from (select customer,sum(amount) amount from period group by 1 order by amount desc limit 8) x),'{}'::jsonb),
  'options',jsonb_strip_nulls(jsonb_build_object('seller',(select jsonb_agg(distinct seller_name order by seller_name) from scoped where coalesce(seller_name,'')<>''),
'location',(select jsonb_agg(distinct location_name order by location_name) from scoped where coalesce(location_name,'')<>''),
'customer',(select jsonb_agg(distinct raw_customer order by raw_customer) from scoped where coalesce(raw_customer,'')<>''),
'route',(select jsonb_agg(distinct raw_route order by raw_route) from scoped where coalesce(raw_route,'')<>''),
'payment',(select jsonb_agg(distinct payment_method order by payment_method) from scoped where coalesce(payment_method,'')<>'')))
);
$function$
;
CREATE OR REPLACE FUNCTION public.eva_card_observation(c uuid, k text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
 if k is null or btrim(k)='' or not exists (
   select from private.eva_intelligence_customers(c,k) x join public.companies co on x.company_id=co.id
   where x.company_id=c and x.internal_id=k and co.netsuite_account='5616726'
 ) then raise insufficient_privilege; end if;
 select jsonb_build_object(
  'documents',max(p.published_at) filter(where p.source in ('invoices','creditMemos','openInvoices','openCreditMemos','salesDetails')),
  'financial',max(p.published_at) filter(where p.source in ('customerBalances','payments','paymentApplications','openInvoices','unappliedPayments')),
  'evaluated',(select max(s.evaluated_at) from private.eva_score_current s where s.company_id=c and s.customer_id=k),
  'balance',(select jsonb_build_object('value',private.eva_settlement_amount(b.payload->>'balance'),'updated',b.updated_at)
   from eva_sync.customer_balances b where b.company_id=c and b.customer_id=k and b.payload->>'customer_id'=k)
 ) into result from eva_sync.publication_pilot p where p.company_id=c;
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.eva_find_documents(target_company uuid, exact_reference text, lookup_context text)
 RETURNS TABLE(id text, kind text, document jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select r.id,r.kind,r.document from private.eva_exact_document_rows(target_company,exact_reference,lookup_context) r
$function$
;
CREATE OR REPLACE FUNCTION public.eva_exact_document_detail(target_company uuid, exact_reference text, lookup_context text, document_id text, document_kind text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('document',r.document,'lines',lines.items,'applications',applications.items)
  from private.eva_exact_document_rows(target_company,exact_reference,lookup_context) r
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('item',n.value,'quantity',l.quantity,'unit',u.value,
      'unitPrice',l.unit_price,'amount',l.amount) ||
      case when r.can_export_costs then jsonb_build_object('estimatedCost',l.estimated_cost,
        'estimatedProfit',l.estimated_gross_profit,
        'margin',round(100*l.estimated_gross_profit/nullif(l.amount,0),2)) else '{}'::jsonb end order by l.line),'[]'::jsonb) items
    from eva_compact.sales_details_header h join eva_compact.sales_details_line l
      on (l.company_id,l.doc)=(h.company_id,h.doc)
    left join eva_compact.dictionary n on (n.company_id,n.id)=(l.company_id,l.item_name)
    left join eva_compact.dictionary u on (u.company_id,u.id)=(l.company_id,l.units)
    where r.show_financial_detail and h.company_id=target_company and h.doc=case when r.id ~ '^[0-9]{1,18}$' then r.id::bigint end
      and h.customer_id=case when r.document->>'customerId' ~ '^[0-9]{1,18}$' then (r.document->>'customerId')::bigint end
  ) lines
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('number',p.payload->>'payment_number','date',p.payload->>'payment_date',
      'type',p.payload->>'transaction_type','linkType',p.applied_link_type,'appliedTo',p.payload->>'applied_document_number',
      'amount',round(eva_sync.ev_numeric(p.payload->>'applied_amount')*100))
      order by p.payment_id,p.applied_transaction_id,p.line_unique_key,p.applied_link_type),'[]'::jsonb) items
    from eva_sync.payment_applications p
    where r.show_financial_detail and p.company_id=target_company and p.payload->>'customer_id'=r.document->>'customerId'
      and (p.applied_transaction_id=r.id or (r.kind='credit' and p.payment_id=r.id))
      and not eva_sync.document_excluded(target_company,'payment',p.payment_id)
  ) applications
  where (r.id,r.kind)=(document_id,document_kind)
$function$
;
CREATE OR REPLACE FUNCTION public.read_eva_personal_sales_reporting(target_company uuid, first_day date, last_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare rep text;
begin
  if private.field_workspace(target_company) is distinct from 'seller' then
    raise exception 'Sin acceso al reporte personal de ventas.' using errcode='42501';
  end if;
  select private.followup_name_key(m.sales_rep) into rep from public.company_members m
  where m.company_id=target_company and m.user_id=auth.uid() and m.active;
  if coalesce(rep,'')='' then raise exception 'No tienes un vendedor asignado.' using errcode='42501'; end if;
  return (with archived as materialized (
    select date_trunc('month',a.transaction_date)::date as month, max(st.completed_at) as updated_at,
      jsonb_agg(a.document || jsonb_build_object('id',a.record_id) order by a.transaction_date,a.record_id) as invoices
    from public.eva_transaction_archive a
    join public.eva_transaction_archive_state st on st.company_id=a.company_id
    where a.company_id=target_company and a.kind='invoice' and a.transaction_date between first_day and last_day
      and private.followup_name_key(a.document->>'seller')=rep and a.document->>'amount' is not null
    group by 1
  ), cached as materialized (
    select s.month_start as month,s.built_at as updated_at,
      coalesce((select jsonb_agg(i) from jsonb_array_elements(s.invoices) i
        where private.followup_name_key(i->>'seller')=rep and not exists (
          select 1 from public.eva_transaction_archive a where a.company_id=target_company and a.kind='invoice'
          and a.transaction_date between s.month_start and (s.month_start+interval '1 month - 1 day')::date
          and a.document->>'number'=i->>'number' and a.document->>'date'=i->>'date'
        )), '[]'::jsonb) as invoices
    from eva_compact.sales_reporting_months s where s.company_id=target_company
      and s.month_start between date_trunc('month',first_day)::date and last_day
  ), combined as (
    select month,updated_at,invoices,'archive'::text as source from archived
    union all select month,updated_at,invoices,'compact' from cached
  ), pending as (
    select m.day::date as month from generate_series(date_trunc('month',first_day),date_trunc('month',last_day),interval '1 month') m(day)
    cross join lateral (select count(*) n,max(b.committed_at) stamp from eva_compact.import_blocks b
      where b.company_id=target_company and b.source='salesDetails' and b.date_from <= (m.day+interval '1 month - 1 day')::date and b.date_to>=m.day::date) marks
    where marks.n>0 and not exists(select 1 from eva_compact.sales_reporting_months s where s.company_id=target_company and s.month_start=m.day::date and s.block_count=marks.n and s.last_block_at is not distinct from marks.stamp)
  ) select jsonb_build_object('months',coalesce((select jsonb_agg((to_jsonb(c)||jsonb_build_object('invoices',eva_sync.filter_document_array(target_company,'invoice',c.invoices))) order by c.month) from combined c where jsonb_array_length(c.invoices)>0),'[]'::jsonb),'pending',coalesce((select jsonb_agg(p.month order by p.month) from pending p),'[]'::jsonb)));
end $function$
;
CREATE OR REPLACE FUNCTION public.ev_customer_reconciliation(target_company uuid, target_customer text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare official numeric; calculated numeric; kinds integer;
begin
 if not coalesce(private.customer_quick_financial_access(target_company,target_customer),false) then return null; end if;
 select eva_sync.ev_numeric(payload->>'balance') into official from eva_sync.customer_balances where company_id=target_company and customer_id=target_customer;
 select count(distinct s.kind),coalesce(sum((d.value->>'cents')::numeric),0)/100 into kinds,calculated from public.load_customer_financial_summary(target_company,target_customer) s left join lateral jsonb_array_elements(s.documents) d on true;
 if kinds<>3 then calculated:=null; end if;
 return jsonb_build_object('official',official,'calculated',calculated,'difference',official-calculated);
end $function$
;
CREATE OR REPLACE FUNCTION eva_compact.kpi_archive_free(company uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select not exists(select from public.eva_transaction_archive_state where company_id=company)
    and not exists(select from public.sales_invoice_months where company_id=company)
$function$
;
CREATE OR REPLACE FUNCTION public.eva_sales_csv_rows(target_company uuid, first_day date, last_day date, filters jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare payload jsonb;
begin
  if first_day is null or last_day is null or last_day-first_day not between 0 and 366 then
    raise exception 'Selecciona un intervalo de exportación de hasta 367 días';
  end if;
  select coalesce(jsonb_agg(r.invoice order by r.day,r.invoice->>'id'),'[]'::jsonb) into payload
  from (
    select i.day,i.invoice
    from eva_compact.eva_report_rows(target_company,greatest(first_day,date '2025-01-01'),last_day) i
    where eva_compact.eva_report_filter(i.invoice,filters,target_company)
    limit 10001
  ) r;
  if jsonb_array_length(payload)>10000 then
    raise exception 'Selecciona un intervalo o filtro más específico para exportar las facturas';
  end if;
  return payload;
end $function$
;
CREATE OR REPLACE FUNCTION public.eva_sales_trend(c uuid, first_day date, last_day date, filters jsonb, daily boolean)
 RETURNS TABLE(period date, cents bigint, invoices integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when daily then r.day else date_trunc('month',r.day::timestamp)::date end,
    sum((r.invoice->>'amount')::bigint),count(*)::integer
  from eva_compact.eva_report_rows(c,first_day,last_day) r
  where last_day-first_day between 0 and 366 and eva_compact.eva_report_filter(r.invoice,filters,c)
  group by 1 order by 1
$function$
;
CREATE OR REPLACE FUNCTION public.credit_customer_choices(target_company uuid, term text)
 RETURNS TABLE(internal_id text, fields jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.internal_id, jsonb_build_object('Name', c.fields->'Name', 'Company Name', c.fields->'Company Name',
    'Customer Location', c.fields->'Customer Location', 'Sales Rep', c.fields->'Sales Rep',
    'Shipping Address', coalesce(
      nullif(btrim(c.fields->>'Shipping Address'), ''),
      nullif(btrim(c.fields->>'Default Shipping Address'), ''),
      nullif(concat_ws(', ', coalesce(nullif(btrim(c.fields->>'Shipping Address 1'), ''),
        nullif(btrim(c.fields->>'Shipping Address1'), ''), nullif(btrim(c.fields->>'Ship Address 1'), ''),
        nullif(btrim(c.fields->>'Address'), '')), nullif(btrim(c.fields->>'City'), '')), '')
    ))
  from public.customers c
  where c.company_id = target_company and char_length(btrim(term)) between 2 and 100 and private.followup_name_key(term) <> ''
    and private.can_manage_credit_products(target_company)
    and (strpos(private.followup_name_key(c.fields->>'Name'), private.followup_name_key(term)) > 0
      or strpos(private.followup_name_key(c.fields->>'Company Name'), private.followup_name_key(term)) > 0
      or c.internal_id = btrim(term))
  order by c.fields->>'Name', c.internal_id
  limit 30
$function$
;
CREATE OR REPLACE FUNCTION public.billing_route_customer_details(target_company uuid, customer_names text[])
 RETURNS TABLE(customer_name text, address text, price_level text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with requested as materialized (
    select distinct name, private.followup_name_key(name) as name_key
    from unnest(customer_names[1:500]) as names(name)
    where cardinality(customer_names) <= 500 and char_length(name) <= 250
      and public.can_export_route_to_google(target_company)
  ), matching_ids as (
    select r.name, c.internal_id
    from requested r join public.customers c on c.company_id = target_company
      and private.followup_name_key(c.fields->>'Name') = r.name_key
    where r.name_key <> ''
    union
    select r.name, c.internal_id
    from requested r join public.customers c on c.company_id = target_company
      and private.followup_name_key(c.fields->>'Company Name') = r.name_key
    where r.name_key <> ''
  ), details as (
    select m.name, c.fields,
      coalesce(nullif(btrim(c.fields->>'Shipping Address 1'), ''), nullif(btrim(c.fields->>'Shipping Address1'), ''),
        nullif(btrim(c.fields->>'Ship Address 1'), ''), nullif(btrim(c.fields->>'Shipping Address'), ''),
        nullif(btrim(c.fields->>'Default Shipping Address'), '')) as shipping,
      coalesce(nullif(btrim(c.fields->>'Billing Address 1'), ''), nullif(btrim(c.fields->>'Billing Address1'), ''),
        nullif(btrim(c.fields->>'Billing Address'), ''), nullif(btrim(c.fields->>'Default Billing Address'), '')) as billing
    from matching_ids m join public.customers c on c.company_id = target_company and c.internal_id = m.internal_id
  )
  select d.name,
    max(case
      when d.shipping is not null then concat_ws(', ', d.shipping, nullif(d.fields->>'Shipping City', ''),
        nullif(d.fields->>'Shipping State', ''), nullif(coalesce(d.fields->>'Shipping Zip', d.fields->>'Shipping Zip Code'), ''))
      when d.billing is not null then concat_ws(', ', d.billing, nullif(d.fields->>'Billing City', ''),
        nullif(d.fields->>'Billing State', ''), nullif(coalesce(d.fields->>'Billing Zip', d.fields->>'Billing Zip Code'), ''))
    end),
    max(coalesce(nullif(btrim(d.fields->>'Price Level'), ''), nullif(btrim(d.fields->>'Price level'), ''),
      nullif(btrim(d.fields->>'Pricing Level'), ''), nullif(btrim(d.fields->>'Customer Price Level'), '')))
  from details d group by d.name having count(*) = 1
$function$
;
CREATE OR REPLACE FUNCTION public.load_receivables_snapshot(target_company uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare viewer_scope text := private.receivables_snapshot_scope(target_company);
  source jsonb;
  archive_at timestamptz;
  visible jsonb;
begin
  if viewer_scope is null then raise exception 'Sin acceso a Cobranzas.'; end if;
  select st.completed_at into archive_at from public.eva_transaction_archive_state st where st.company_id=target_company;
  if archive_at is null then
    select s.payload into source from public.receivables_snapshots s
    where s.company_id=target_company and (s.scope='business' or (s.user_id=auth.uid() and s.scope=viewer_scope))
    order by s.updated_at desc, (s.scope='business') desc, s.user_id limit 1;
  end if;
  if archive_at is not null then
    with grouped as (
      select a.document->>'customer' as name,max(a.document->>'location') as location,max(a.document->>'seller') as seller,
        jsonb_agg(jsonb_build_object('id',a.record_id,'number',a.document->>'number','balance',a.document->'balance',
          'daysOpen','', 'created',coalesce(nullif(a.document->>'created',''),a.transaction_date::text),
          'due',coalesce(a.document->>'due','')) order by a.transaction_date desc,a.record_id) as invoices
      from public.eva_transaction_archive a where a.company_id=target_company and a.kind='invoice'
        and (a.document->>'balance')::bigint>0
        and btrim(regexp_replace(lower(coalesce(a.document->>'status','')), '^.*:', '')) not in
          ('paid in full','voided','pagada en su totalidad','pagado en su totalidad')
        group by a.document->>'customer'
    )
    select jsonb_build_object('updated',archive_at,'missing',0,'customers',coalesce(jsonb_agg(
      jsonb_build_object('name',g.name,'location',coalesce(g.location,''),'seller',coalesce(g.seller,''),'route','',
        'invoices',g.invoices)),'[]'::jsonb))
    into source from grouped g;
  end if;
  if source is null then return source; end if;

  with entries as materialized (
    select entry.value,entry.ordinality,private.followup_name_key(entry.value->>'name') as name_key
    from jsonb_array_elements(source->'customers') with ordinality entry(value,ordinality)
  ), requested_names as (
    select distinct name_key from entries
  ), catalog_matches as (
    select n.name_key,
      max(c.fields->>'Customer Location') as location, max(c.fields->>'Sales Rep') as seller,
      max(c.fields->>'CAD Territory') as route
    from requested_names n
    join public.customers c on c.company_id=target_company
      and (private.followup_name_key(c.fields->>'Name')=n.name_key
        or private.followup_name_key(c.fields->>'Company Name')=n.name_key)
    where n.name_key<>''
    group by n.name_key
    having count(distinct c.internal_id)=1
  ), allowed as (
    select entry.value, entry.ordinality, m.location,m.seller,m.route
    from entries entry
    left join catalog_matches m on m.name_key=entry.name_key
    join public.company_members viewer on viewer.company_id=target_company and viewer.user_id=auth.uid()
    where viewer_scope='business' or m.location=any(array_append(viewer.additional_locations,viewer.customer_location))
  )
  select coalesce(jsonb_agg(value || jsonb_build_object('location',coalesce(location,value->>'location'),
    'seller',coalesce(seller,value->>'seller'),'route',coalesce(route,value->>'route')) order by ordinality),'[]'::jsonb)
    into visible from allowed;
  return source || jsonb_build_object('customers',visible,'missing',case when viewer_scope='business' then coalesce((source->>'missing')::integer,0) else 0 end);
end
$function$
;
CREATE OR REPLACE FUNCTION public.receivables_customer_assignments(target_company uuid, customer_names text[])
 RETURNS TABLE(customer_name text, customer_location text, route text, seller text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with viewer as (
    select array_append(m.additional_locations, m.customer_location) as locations, r.access_level in ('owner', 'admin') as unrestricted
    from public.company_members m join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
    where m.company_id=target_company and m.user_id=auth.uid() and m.active
      and (r.access_level in ('owner','admin') or 'collections'=any(m.operational_roles)
        or (r.access_level='employee' and private.followup_name_key(r.name)='cuentas por cobrar'))
  ), requested as (
    select distinct name, private.followup_name_key(left(name,250)) as name_key from unnest(customer_names) as names(name)
    where cardinality(customer_names) between 1 and 250
  ), matched as (
    select q.name, c.fields from requested q join public.customers c on c.company_id=target_company and q.name_key <> ''
      and q.name_key in (private.followup_name_key(c.fields->>'Name'), private.followup_name_key(c.fields->>'Company Name'))
  )
  select m.name, max(m.fields->>'Customer Location'), max(m.fields->>'CAD Territory'), max(m.fields->>'Sales Rep')
  from matched m cross join viewer v group by m.name,v.unrestricted,v.locations
  having count(*)=1 and (v.unrestricted or max(m.fields->>'Customer Location')=any(v.locations))
$function$
;
CREATE OR REPLACE FUNCTION public.read_eva_billing_documents(target_company uuid, first_day date, last_day date)
 RETURNS TABLE(id text, document jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with access as materialized (
    select 1 where private.can_manage_route_catalog(target_company)
      and first_day<=last_day
  ), invoice_dates as materialized (
    select d::date invoice_day, spelling
    from access cross join generate_series(first_day::timestamp,last_day::timestamp,interval '1 day') d
    cross join lateral (
      select distinct spelling from unnest(array[to_char(d,'YYYY-MM-DD'),to_char(d,'MM/DD/YYYY'),
        to_char(d,'FMMM/FMDD/YYYY'),to_char(d,'FMMM/DD/YYYY'),to_char(d,'MM/FMDD/YYYY')]) spelling
    ) date_spellings
  ), current_invoices as (
    select i.internal_id id, a.invoice_day, 'invoice' kind, b.doc
    from invoice_dates a
    join eva_sync.invoices i on i.company_id=target_company and i.payload->>'transaction_date'=a.spelling
    cross join lateral (select private.eva_billing_synced_invoice(target_company,i.internal_id,i.payload,a.invoice_day) doc) b
    where b.doc is not null and private.eva_archive_document_access(target_company,b.doc,'invoice')
  ), legacy as (
    select a.record_id id,a.transaction_date invoice_day,a.kind,
      a.document || jsonb_strip_nulls(jsonb_build_object(
        'territory',coalesce(nullif(btrim(a.document->>'territory'),''),nullif(btrim(c.fields->>'CAD Territory'),'')),
        'seller',coalesce(nullif(btrim(a.document->>'seller'),''),nullif(btrim(c.fields->>'Sales Rep'),'')),
        'location',coalesce(nullif(btrim(a.document->>'location'),''),nullif(btrim(c.fields->>'Customer Location'),'')))) doc
    from access cross join public.eva_transaction_archive a
    left join public.customers c on c.company_id=a.company_id and c.internal_id=nullif(btrim(a.document->>'customerId'),'')
    where a.company_id=target_company and a.kind in ('invoice','credit')
      and a.transaction_date between first_day and last_day and lower(btrim(a.document->>'status'))='open'
      and not eva_sync.document_excluded(target_company,a.kind,a.record_id)
      and private.eva_archive_document_access(target_company,a.document,a.kind)
      and (a.kind<>'invoice' or not exists(select from eva_sync.invoices i
        where (i.company_id,i.internal_id)=(a.company_id,a.record_id)))
  )
  select r.id,r.doc from (select * from current_invoices union all select * from legacy) r
  order by r.invoice_day,r.kind,r.id
$function$
;
CREATE OR REPLACE FUNCTION private.can_manage_credit_products(target_company uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.company_members m join public.company_roles r on r.company_id=m.company_id
    and (r.id=m.role_id or r.id=any(m.additional_role_ids))
    where m.company_id=target_company and m.user_id=auth.uid() and m.active
      and (r.access_level in ('owner','admin') or 'credits_returns'=any(m.operational_roles)
        or private.followup_name_key(r.name) in ('creditos y retornos','credits and returns')))
$function$
;
CREATE OR REPLACE FUNCTION public.can_export_route_to_google(target_company uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.can_manage_route_catalog(target_company)
$function$
;
CREATE OR REPLACE FUNCTION private.can_manage_route_catalog(target_company uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.billing_access(target_company)
$function$
;
CREATE OR REPLACE FUNCTION private.eva_billing_synced_invoice(c uuid, invoice_id text, payload jsonb, invoice_day date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id',invoice_id,'kind','invoice','type','Invoice',
    'number',payload->>'document_number','date',invoice_day,'dateSource','transaction',
    'customerId',x.internal_id,'customer',coalesce(nullif(btrim(payload->>'customer_name'),''),
      nullif(btrim(x.fields->>'Company Name'),''),x.fields->>'Name'),
    'status','Open','amount',round(eva_sync.ev_numeric(payload->>'amount')*100),
    'balance',round(eva_sync.ev_numeric(payload->>'amount_remaining')*100),
    'seller',coalesce(nullif(btrim(payload->>'sales_rep'),''),x.fields->>'Sales Rep'),
    'territory',coalesce(nullif(btrim(payload->>'territory'),''),x.fields->>'CAD Territory'),
    'location',coalesce(nullif(btrim(x.fields->>'Customer Location'),''),nullif(btrim(payload->>'customer_location'),''),payload->>'location'))
  from public.customers x cross join private.eva_employee_permissions(c,auth.uid()) p
  where (x.company_id,x.internal_id)=(c,nullif(btrim(payload->>'customer_id'),''))
    and p.billing and (p.access_level in ('owner','admin') or x.location_key=any(p.locations))
    and lower(btrim(payload->>'status'))='open' and upper(btrim(payload->>'currency'))='USD'
    and nullif(btrim(payload->>'document_number'),'') is not null
    and eva_sync.ev_numeric(payload->>'amount_remaining')>0
    and not eva_sync.document_excluded(c,'invoice',invoice_id)
$function$
;
CREATE OR REPLACE FUNCTION public.invite_employee_with_locations(target_company uuid, employee_email text, target_role uuid, target_location text, target_sales_rep text, extra_roles text[], additional_role_ids uuid[], additional_locations text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform public.invite_employee_with_company_roles(target_company, employee_email, target_role, target_location,
    target_sales_rep, extra_roles, additional_role_ids);
  update public.company_invitations i
  set sales_rep = case when nullif(btrim(target_sales_rep),'') is not null and
    exists(select 1 from public.company_roles r where r.company_id=target_company and r.id=any(invite_employee_with_locations.additional_role_ids)
      and private.role_assignment(r.name)='sales') then private.resolve_sales_rep(target_company,target_sales_rep,null)
    else i.sales_rep end,
  additional_locations = private.resolve_additional_locations(target_company, target_location, invite_employee_with_locations.additional_locations)
  where i.company_id = target_company and i.email = lower(btrim(employee_email));
end
$function$
;
CREATE OR REPLACE FUNCTION public.update_employee_with_locations(target_company uuid, employee uuid, target_role uuid, target_location text, target_sales_rep text, employee_active boolean, extra_roles text[], additional_role_ids uuid[], additional_locations text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform public.update_employee_with_company_roles(target_company, employee, target_role, target_location,
    target_sales_rep, employee_active, extra_roles, additional_role_ids);
  update public.company_members m
  set sales_rep = case when nullif(btrim(target_sales_rep),'') is not null and
    exists(select 1 from public.company_roles r where r.company_id=target_company
      and r.id=any(update_employee_with_locations.additional_role_ids) and private.role_assignment(r.name)='sales')
      then private.resolve_sales_rep(target_company,target_sales_rep,m.sales_rep)
    else m.sales_rep end,
  customer_location = case when nullif(btrim(target_location),'') is not null and exists(
          select from public.company_roles r where r.company_id=target_company
            and (r.id=m.role_id or r.id=any(m.additional_role_ids)) and private.role_assignment(r.name)='sales')
          then private.resolve_customer_location(target_company,target_location,m.customer_location) else m.customer_location end,
         additional_locations = private.resolve_additional_locations(target_company, target_location, update_employee_with_locations.additional_locations)
  where m.company_id = target_company and m.user_id = employee;
end
$function$
;
CREATE OR REPLACE FUNCTION private.resolve_sales_rep(target_company uuid, rep text, previous text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  lookup_key text := private.location_key(rep);
  resolved text;
begin
  select min(btrim(c.fields->>'Sales Rep')) into resolved
  from public.customers c where c.company_id = target_company and c.sales_rep_key = lookup_key;
  if resolved is not null then
    return resolved;
  end if;
  if lookup_key = private.location_key(previous) then
    return previous;
  end if;
  raise exception 'Selecciona un Sales Rep del catálogo de esta empresa.';
end
$function$
;
