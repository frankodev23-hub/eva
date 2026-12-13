begin;
set local lock_timeout='1s';
set local statement_timeout='15s';

do $$ begin
  if not pg_try_advisory_xact_lock(816204200) then
    raise exception 'Worker de caché ocupado; reintente entre turnos';
  end if;
end $$;

create table if not exists eva_sync.document_feed (
  company_id uuid primary key references public.companies(id),
  account text not null check (account ~ '^[0-9]+$'),
  writer uuid not null,
  source_zone text not null,
  enabled boolean not null default false,
  accept_number_binding boolean not null default false
);
create table if not exists eva_sync.document_events (
  event_key text primary key,
  company_id uuid not null,
  account text not null,
  origin text not null,
  document_type text not null,
  document_number text,
  effective_at timestamptz not null,
  received_at timestamptz not null default clock_timestamp(),
  last_review_at timestamptz not null default clock_timestamp(),
  last_seen_at timestamptz,
  internal_id text,
  decision text not null,
  evidence jsonb not null
);
create table if not exists eva_sync.document_exclusions (
  company_id uuid not null,
  document_type text not null,
  internal_id text not null,
  customer_id text not null,
  first_affected_day date not null,
  financial_day date not null,
  event_key text not null references eva_sync.document_events(event_key),
  primary key(company_id,document_type,internal_id)
);
create table if not exists eva_sync.document_consumer_definitions (
  signature text primary key,
  original_definition text not null,
  patched_fingerprint text not null
);
alter table eva_sync.document_feed enable row level security;
alter table eva_sync.document_events enable row level security;
alter table eva_sync.document_exclusions enable row level security;
alter table eva_sync.document_consumer_definitions enable row level security;
revoke all on eva_sync.document_feed,eva_sync.document_events,eva_sync.document_exclusions,
  eva_sync.document_consumer_definitions from public,anon,authenticated,service_role;

create or replace function eva_sync.document_excluded(c uuid,k text,id text) returns boolean
language sql stable set search_path='' as $$
  select exists(select from eva_sync.document_exclusions e
    where (e.company_id,e.document_type,e.internal_id)=(c,k,id))
$$;

create or replace function eva_sync.filter_document_array(c uuid,k text,original jsonb) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(r.doc order by r.ordinality),'[]'::jsonb)
  from jsonb_array_elements(original) with ordinality r(doc,ordinality)
  where not eva_sync.document_excluded(c,k,r.doc->>'id')
$$;
create or replace function eva_sync.product_document_excluded(c uuid,customer text,sale_day date,document text)
returns boolean language sql stable set search_path='' as $$
  select exists(select from eva_sync.document_exclusions x join eva_sync.document_events e using(event_key)
    where x.company_id=c and x.document_type='invoice' and x.customer_id=customer
      and sale_day in (x.first_affected_day,x.financial_day) and e.document_number=document
      and not exists(select from eva_sync.invoices i where i.company_id=c and i.internal_id<>x.internal_id
        and i.payload->>'document_number'=document))
$$;
revoke all on function eva_sync.document_excluded(uuid,text,text),
  eva_sync.filter_document_array(uuid,text,jsonb),
  eva_sync.product_document_excluded(uuid,text,date,text) from public,anon,authenticated,service_role;

create or replace view eva_compact.current_sales_detail_lines as
  select l.* from eva_compact.sales_details_line l
  where not eva_sync.document_excluded(l.company_id,'invoice',l.doc::text);
revoke all on eva_compact.current_sales_detail_lines from public,anon,authenticated,service_role;

create or replace function public.ev_document_sync_plan(target_company uuid,holder uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform public.ev_stage_authorize(target_company);
  if not exists(select from eva_sync.scheduler_pilot l
      where (l.company_id,l.lease_id)=(target_company,holder) and l.expires_at>clock_timestamp()) then
    raise exception 'Turno documental inválido' using errcode='42501';
  end if;
  return jsonb_build_object('enabled',exists(select from eva_sync.document_feed f
    join public.companies c on c.id=f.company_id and c.netsuite_account=f.account
    where f.company_id=target_company and f.writer=auth.uid() and f.enabled and f.account='5616726'));
end $$;

create or replace function public.ev_ingest_document_deletions(target_company uuid,holder uuid,capture jsonb) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='250ms' as $$
declare
  f eva_sync.document_feed%rowtype;
  row_data jsonb;
  record_type text; doc_number text; event_digest text; effective timestamptz;
  named_id text; binding record; matched_ids text[]; decision text; last_seen timestamptz;
  affected date; day_candidate date; local_time timestamp;
  newly_confirmed integer:=0; pending integer:=0; applied integer;
begin
  if not (public.ev_document_sync_plan(target_company,holder)->>'enabled')::boolean then
    raise exception 'Origen documental deshabilitado o no autorizado' using errcode='42501';
  end if;
  select * into strict f from eva_sync.document_feed
    where company_id=target_company and enabled and writer=auth.uid() for share;
  -- Serialize with financial publication for this company.
  perform pg_advisory_xact_lock(hashtextextended(target_company::text||':invoices',0));
  if jsonb_typeof(capture) is distinct from 'array' or jsonb_array_length(capture)>100 then
    raise exception 'Lote documental inválido';
  end if;
  for row_data in select value from jsonb_array_elements(capture) loop
    if jsonb_typeof(row_data) is distinct from 'object' or pg_column_size(row_data)>4096
      or coalesce(row_data->>'deleted_local','')!~'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$'
      or coalesce(row_data->>'precision','') not in ('minute','second')
      or coalesce(length(row_data->>'name'),0) not between 1 and 160
      or coalesce(length(row_data->>'type'),0) not between 1 and 64
      or coalesce(length(row_data->>'context'),0) not between 1 and 64 then
      raise exception 'Evidencia 2890 inválida';
    end if;
    local_time:=(row_data->>'deleted_local')::timestamp;
    effective:=local_time at time zone f.source_zone;
    if effective>clock_timestamp()+interval '2 minutes' then raise exception 'Fecha de eliminación futura'; end if;
    record_type:=lower(btrim(row_data->>'type'));
    doc_number:=case when record_type='invoice' then substring(row_data->>'name' from '^Invoice #([A-Za-z0-9][A-Za-z0-9._/-]{0,79})$') end;
    named_id:=row_data->>'internal_id';
    event_digest:=encode(sha256(convert_to(jsonb_build_array(target_company,f.account,'netsuite_deleted_search_2890',record_type,
      row_data->>'name',extract(epoch from effective),row_data->>'context',row_data->>'actor')::text,'UTF8')),'hex');
    last_seen:=null;
    if exists(select from eva_sync.document_events e where e.event_key=event_digest
       and e.decision='confirmed') then continue; end if;
    decision:='unrecognized_identity';
    matched_ids:='{}';
    if doc_number is not null then
      -- Check every known representation, including the independent archive. Exact equality is intentional.
      select coalesce(array_agg(distinct x.id),'{}') into matched_ids from (
        select i.internal_id id from eva_sync.invoices i
        where i.company_id=target_company and i.payload->>'document_number'=doc_number
        union all
        select h.doc::text from eva_compact.dictionary d
        join eva_compact.sales_details_header h on (h.company_id,h.document_number)=(d.company_id,d.id)
        join eva_compact.dictionary t on (t.company_id,t.id)=(h.company_id,h.transaction_type)
        where d.company_id=target_company and d.field='document_number' and d.value=doc_number and lower(t.value)='invoice'
        union all
        select a.record_id from public.eva_transaction_archive a where a.company_id=target_company
          and a.kind='invoice' and a.document->>'number'=doc_number
      ) x;
      decision:=case when cardinality(matched_ids)>1 then 'ambiguous'
        when cardinality(matched_ids)=0 then 'unknown_document' else 'needs_corroboration' end;
    end if;
    if decision='needs_corroboration' and (
       (effective at time zone f.source_zone)<>local_time or
       ((effective-interval '1 hour') at time zone f.source_zone)=local_time or
       ((effective+interval '1 hour') at time zone f.source_zone)=local_time) then
      decision:='ambiguous_time';
    end if;
    if decision='needs_corroboration' and f.accept_number_binding
       and (named_id is null or named_id=matched_ids[1]) and matched_ids[1]~'^[1-9][0-9]{0,17}$' then
      select i.payload->>'customer_id' customer_id, i.payload->>'transaction_date' invoice_day,
        dd.value sales_day, coalesce(eva_sync.ev_modified(i.payload->>'last_modified_at'),s.modified) original_modified,
        s.modified open_modified, last.published_at seen_at, latest.published_at latest_at
      into binding
      from eva_sync.invoices i
      join eva_compact.sales_details_header h on (h.company_id,h.doc)=(i.company_id,matched_ids[1]::bigint)
      join eva_compact.dictionary dn on (dn.company_id,dn.id)=(h.company_id,h.document_number)
      join eva_compact.dictionary dd on (dd.company_id,dd.id)=(h.company_id,h.transaction_date)
      join eva_compact.dictionary kind on (kind.company_id,kind.id)=(h.company_id,h.transaction_type)
      join eva_sync.open_balance_seen s on (s.company_id,s.source,s.internal_id)=(i.company_id,'openInvoices',i.internal_id)
      join eva_sync.publication_history last on (last.company_id,last.source,last.run_id)=(s.company_id,s.source,s.last_seen_run)
      join eva_sync.publication_pilot latest on (latest.company_id,latest.source)=(s.company_id,s.source)
      where i.company_id=target_company and i.internal_id=matched_ids[1] and i.payload->>'document_number'=doc_number
        and dn.value=doc_number and lower(kind.value)='invoice' and h.customer_id::text=i.payload->>'customer_id'
        and latest.run_id<>s.last_seen_run;
      if found then
        last_seen:=binding.seen_at;
        if binding.seen_at<effective and binding.latest_at>effective
           and binding.original_modified<local_time and binding.open_modified<local_time
           and binding.sales_day~'^\d{1,2}/\d{1,2}/\d{4}$'
           and binding.invoice_day~'^\d{1,2}/\d{1,2}/\d{4}$' then
          decision:='confirmed';
        end if;
      end if;
    end if;
    insert into eva_sync.document_events as e(event_key,company_id,account,origin,document_type,document_number,
      effective_at,last_seen_at,internal_id,decision,evidence)
    values(event_digest,target_company,f.account,'netsuite_saved_search_2890',record_type,doc_number,effective,
      last_seen,case when decision='confirmed' then matched_ids[1] end,decision,row_data)
    on conflict on constraint document_events_pkey do update set
      last_review_at=clock_timestamp(),last_seen_at=excluded.last_seen_at,internal_id=excluded.internal_id,
      decision=excluded.decision where e.decision<>'confirmed';
    if decision<>'confirmed' then pending:=pending+1; continue; end if;
    affected:=to_date(binding.sales_day,'MM/DD/YYYY');
    insert into eva_sync.document_exclusions(company_id,document_type,internal_id,customer_id,first_affected_day,financial_day,event_key)
    values(target_company,'invoice',matched_ids[1],binding.customer_id,affected,to_date(binding.invoice_day,'MM/DD/YYYY'),event_digest)
    on conflict on constraint document_exclusions_pkey do nothing;
    get diagnostics applied=row_count;
    if applied=0 then continue; end if;
    newly_confirmed:=newly_confirmed+1;
    for day_candidate in
      select distinct date_trunc('month',d)::date from unnest(array[affected,to_date(binding.invoice_day,'MM/DD/YYYY')]) d order by 1
    loop
      if not pg_try_advisory_xact_lock(hashtextextended(target_company::text||':'||day_candidate::text,46000)) then
        raise exception 'Mes ocupado; reintentar evidencia documental' using errcode='55P03';
      end if;
      -- Only derived data. The loaders rebuild from compact originals and the exclusion ledger.
      delete from eva_compact.reporting_indexed_months where company_id=target_company and month_start=day_candidate;
      delete from eva_compact.sales_reporting_months where company_id=target_company and month_start=day_candidate;
      delete from eva_compact.sales_reporting_chunks where company_id=target_company and month_start=day_candidate;
      delete from eva_compact.reporting_invoice_rows where company_id=target_company and month_start=day_candidate;
    end loop;
  end loop;
  return jsonb_build_object('confirmed',newly_confirmed,'review',pending);
end $$;

revoke all on function public.ev_document_sync_plan(uuid,uuid),
  public.ev_ingest_document_deletions(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.ev_document_sync_plan(uuid,uuid),
  public.ev_ingest_document_deletions(uuid,uuid,jsonb) to authenticated;

-- Replace only verified read-path anchors in installed 2.0 functions. Save originals for rollback.
create function pg_temp.patch_document_consumer(sig text, anchors text[], replacements text[])
returns void language plpgsql as $$
declare oid_fn regprocedure:=to_regprocedure(sig); original text; revised text; saved record; i int;
begin
  if oid_fn is null then raise exception 'Falta función requerida %',sig; end if;
  original:=pg_get_functiondef(oid_fn);
  select * into saved from eva_sync.document_consumer_definitions where signature=sig;
  if found then
    if md5(original)<>saved.patched_fingerprint then raise exception 'La función % cambió después de la instalación',sig; end if;
    return;
  end if;
  revised:=original;
  for i in 1..cardinality(anchors) loop
    if (length(revised)-length(replace(revised,anchors[i],'')))/length(anchors[i])<>1 then
      raise exception 'Definición no reconocida de % (ancla %)',sig,i;
    end if;
    revised:=replace(revised,anchors[i],replacements[i]);
  end loop;
  execute revised;
  insert into eva_sync.document_consumer_definitions values(sig,original,md5(pg_get_functiondef(oid_fn)));
end $$;

select pg_temp.patch_document_consumer('public.ev_financial_check(uuid,uuid)',
  array['from eva_sync.invoices where company_id=target_company',
        '(select count(*) from eva_sync.ev_open_document_review where company_id=target_company)',
        'if last_check>clock_timestamp()-interval ''5 minutes'' then'],
  array['from eva_sync.invoices where company_id=target_company and not eva_sync.document_excluded(target_company,''invoice'',internal_id)',
        '(select count(*) from eva_sync.ev_open_document_review where company_id=target_company and not (source=''openInvoices'' and eva_sync.document_excluded(target_company,''invoice'',internal_id)))',
        'if last_check>clock_timestamp()-interval ''5 minutes'' and not exists(select from eva_sync.document_exclusions x join eva_sync.document_events e using(event_key) where x.company_id=target_company and e.last_review_at>last_check) then']);
select pg_temp.patch_document_consumer('public.load_customer_financial_summary(uuid,text)',
  array['return query select * from public.load_customer_financial_summary_pre2886(target_company,target_customer);'],
  array['return query select s.kind,case when s.kind=''invoices'' then eva_sync.filter_document_array(target_company,''invoice'',s.documents) else s.documents end,s.queried_at from public.load_customer_financial_summary_pre2886(target_company,target_customer) s;']);
select pg_temp.patch_document_consumer('eva_compact.read_eva_compact_invoices(uuid,date,date)',
  array['where h.company_id = target_company and h.transaction_date = d.id'],
  array['where h.company_id = target_company and h.transaction_date = d.id and not eva_sync.document_excluded(target_company,''invoice'',h.doc::text)']);
select pg_temp.patch_document_consumer('public.read_eva_management_invoicing(uuid,date,date)',
  array['where h.company_id = target_company and h.transaction_date = d.id'],
  array['where h.company_id = target_company and h.transaction_date = d.id and not eva_sync.document_excluded(target_company,''invoice'',h.doc::text)']);
select pg_temp.patch_document_consumer('public.read_eva_sales_archive(uuid,date,date)',
  array['r.month,r.updated_at,r.invoices'],
  array['r.month,r.updated_at,eva_sync.filter_document_array(target_company,''invoice'',r.invoices)']);
select pg_temp.patch_document_consumer('public.read_eva_seller_sales_archive(uuid,date,date)',
  array['FROM enriched e'],
  array['FROM enriched e WHERE NOT eva_sync.document_excluded(target_company,''invoice'',e.invoice->>''id'')']);
select pg_temp.patch_document_consumer('public.read_eva_personal_sales_reporting(uuid,date,date)',
  array['to_jsonb(c) order by c.month'],
  array['(to_jsonb(c)||jsonb_build_object(''invoices'',eva_sync.filter_document_array(target_company,''invoice'',c.invoices))) order by c.month']);
select pg_temp.patch_document_consumer('public.read_eva_sales_reporting(uuid,date,date)',
  array['to_jsonb(a) order by a.month'],
  array['(to_jsonb(a)||jsonb_build_object(''invoices'',eva_sync.filter_document_array(target_company,''invoice'',a.invoices))) order by a.month']);
select pg_temp.patch_document_consumer('eva_compact.eva_report_rows(uuid,date,date)',
  array['select a.d,a.i from archive a',
    'and r.sale_day between first_day and last_day'],
  array['select a.d,a.i from archive a where not eva_sync.document_excluded(target_company,''invoice'',a.i->>''id'')',
    'and r.sale_day between first_day and last_day and not eva_sync.document_excluded(target_company,''invoice'',r.document_id)']);
select pg_temp.patch_document_consumer('public.read_eva_customer_documents(uuid,text,text,integer)',
  array['and a.kind=document_kind'],array['and a.kind=document_kind and not eva_sync.document_excluded(target_company,a.kind,a.record_id)']);
select pg_temp.patch_document_consumer('public.read_eva_transaction_archive(uuid,text,text)',
  array['and a.kind=document_kind'],array['and a.kind=document_kind and not eva_sync.document_excluded(target_company,a.kind,a.record_id)']);
select pg_temp.patch_document_consumer('public.read_eva_billing_documents(uuid,date,date)',
  array['and a.kind in (''invoice'',''credit'')'],
  array['and a.kind in (''invoice'',''credit'') and not eva_sync.document_excluded(target_company,a.kind,a.record_id)']);
select pg_temp.patch_document_consumer('public.ev_compact_monthly_volume(uuid,integer)',
  array['on h.company_id = target_company and h.transaction_date = d.id'],
  array['on h.company_id = target_company and h.transaction_date = d.id and not eva_sync.document_excluded(target_company,''invoice'',h.doc::text)']);
select pg_temp.patch_document_consumer('public.read_eva_customer_products(uuid,text,text,date,date,integer)',
  array['where p.company_id=target_company and p.customer_id=target_customer'],
  array['where p.company_id=target_company and p.customer_id=target_customer and not eva_sync.product_document_excluded(target_company,p.customer_id,p.sale_date,p.invoice)']);
select pg_temp.patch_document_consumer('public.read_eva_credit_product_sales(uuid,text,text[],integer)',
  array['where p.unit_price >= 0'],
  array['where not eva_sync.product_document_excluded(target_company,p.customer_id,p.sale_date,p.invoice) and p.unit_price >= 0']);

drop function pg_temp.patch_document_consumer(text,text[],text[]);
notify pgrst,'reload schema';
commit;
