begin;

-- Capture the references and the reconciliation in one MVCC statement.
-- Close publication compatibility conservatively: the NetSuite reports do not
-- provide a common, authoritative as-of timestamp for the underlying records.
-- Existing authorization, lease, throttling and retention are preserved.
create or replace function public.ev_financial_check(target_company uuid, holder uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; previous jsonb; last_check timestamptz;
begin
 perform public.ev_stage_authorize(target_company);
 if not exists(select 1 from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder and expires_at>clock_timestamp()) then raise exception 'Turno inválido'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':financial_checks',0));
 select checked_at,result into last_check,previous from eva_sync.financial_checks where company_id=target_company order by checked_at desc limit 1;
 if last_check>clock_timestamp()-interval '5 minutes' then return previous; end if;
 with versions as materialized (
   select p.source,p.run_id,p.published_at,r.started_at,r.finished_at,r.completeness_verified,
     j.mode,j.date_from,j.date_to,p.result->>'missing_retained' as missing_retained
   from eva_sync.publication_pilot p join eva_sync.sync_runs r on (r.company_id,r.id)=(p.company_id,p.run_id)
   join eva_sync.sync_jobs j on (j.company_id,j.id)=(r.company_id,r.job_id)
   where p.company_id=target_company
     and p.source in ('invoices','creditMemos','unappliedPayments','customerBalances','openInvoices','openCreditMemos')
 ), generation as (
   select count(*) coverage,min(published_at) oldest_source,max(published_at) newest_source,
     bool_and(mode<>'modified' or date_to=(statement_timestamp() at time zone 'America/New_York')::date) current_windows,
     jsonb_object_agg(source,to_jsonb(versions)-'source') sources
   from versions
 ), docs as (
 select payload->>'customer_id' customer_id,eva_sync.ev_numeric(payload->>'amount_remaining') amount from eva_sync.invoices where company_id=target_company and upper(trim(payload->>'currency')) in ('USD','US DOLLAR','US DOLLARS','USA DOLLAR','USA DOLLARS')
 union all select payload->>'customer_id',-abs(eva_sync.ev_numeric(payload->>'amount_remaining')) from eva_sync.credit_memos where company_id=target_company and upper(trim(payload->>'currency')) in ('USD','US DOLLAR','US DOLLARS','USA DOLLAR','USA DOLLARS')
 union all select customer_id,-eva_sync.ev_numeric(payload->>'unapplied_amount') from eva_sync.unapplied_payments where company_id=target_company and active
 ), totals as (select customer_id,sum(amount) amount,count(*) filter(where amount is null) invalid from docs group by customer_id), balances as (select customer_id,eva_sync.ev_numeric(payload->>'balance') amount from eva_sync.customer_balances where company_id=target_company), comparison as (select b.amount reference,coalesce(t.invalid,0) invalid,round(coalesce(t.amount,0)-b.amount,2) difference from balances b full join totals t using(customer_id))
 select jsonb_build_object('status','provisional','total',count(*),'matched',count(*) filter(where difference=0 and invalid=0),'different',count(*) filter(where difference<>0),'missing',count(*) filter(where reference is null),'invalid',coalesce(sum(invalid),0),'absolute',coalesce(sum(abs(difference)),0),'net',coalesce(sum(difference),0),'pending_documents',(select count(*) from eva_sync.ev_open_document_review where company_id=target_company)+(select count(*) from eva_sync.ev_unapplied_review where company_id=target_company)) || (select jsonb_build_object('oldest_source',g.oldest_source,'newest_source',g.newest_source,
   'generation',jsonb_build_object('id',md5(g.sources::text),'sources',g.sources,
     'comparison_snapshot_at',statement_timestamp(),'source_cutoff_verified',false,
     'compatible',coalesce(g.coverage=6 and g.current_windows and
       g.oldest_source >= statement_timestamp()-interval '20 minutes' and
       g.newest_source-g.oldest_source<=interval '2 minutes',false),
     'reason',case when g.coverage<>6 then 'missing_sources'
       when g.oldest_source < statement_timestamp()-interval '20 minutes' then 'stale_sources'
       when not g.current_windows then 'different_windows'
       when g.newest_source-g.oldest_source>interval '2 minutes' then 'publication_skew'
       else 'source_cutoff_unverified' end)) from generation g) into r from comparison;
 if r#>>'{generation,reason}' in ('missing_sources','stale_sources') then
   return r||jsonb_build_object('status','waiting');
 end if;
 r:=r||jsonb_build_object('checked_at',clock_timestamp(),'consecutive_discrepancies',case when (r->>'different')::int+(r->>'missing')::int+(r->>'invalid')::int>0 then coalesce((previous->>'consecutive_discrepancies')::int,0)+1 else 0 end);
 insert into eva_sync.financial_checks(company_id,result) values(target_company,r);
 delete from eva_sync.financial_checks where company_id=target_company and checked_at<clock_timestamp()-interval '30 days';
 return r;
end $$;

create table eva_sync.ingest_observations (
  company_id uuid not null,
  source text not null,
  record_key text not null,
  detected_at timestamptz,
  published_at timestamptz,
  primary key (company_id, source, record_key)
);
alter table eva_sync.ingest_observations enable row level security;
revoke all on eva_sync.ingest_observations from public, anon, authenticated, service_role;

create function eva_sync.observe_eva_staging() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into eva_sync.ingest_observations (company_id, source, record_key, detected_at)
  select distinct n.company_id, r.source, n.row_key::text, statement_timestamp()
  from inserted n join eva_sync.sync_runs r on (r.company_id,r.id)=(n.company_id,n.run_id)
  where r.source in ('customers','customerBalances','invoices','creditMemos','payments','paymentApplications')
    and not case r.source
      when 'customers' then exists (select from eva_sync.customers t where t.company_id=n.company_id and t.internal_id=n.payload->>'internal_id')
      when 'customerBalances' then exists (select from eva_sync.customer_balances t where t.company_id=n.company_id and t.customer_id=n.payload->>'customer_id')
      when 'invoices' then exists (select from eva_sync.invoices t where t.company_id=n.company_id and t.internal_id=n.payload->>'internal_id')
      when 'creditMemos' then exists (select from eva_sync.credit_memos t where t.company_id=n.company_id and t.internal_id=n.payload->>'internal_id')
      when 'payments' then exists (select from eva_sync.payments t where t.company_id=n.company_id and t.internal_id=n.payload->>'internal_id')
      when 'paymentApplications' then exists (select from eva_sync.payment_applications t where t.company_id=n.company_id
        and (t.payment_id,t.applied_transaction_id,t.line_unique_key,t.applied_link_type) =
        (n.payload->>'payment_id',n.payload->>'applied_transaction_id',n.payload->>'line_unique_key',n.payload->>'applied_link_type'))
      else true end
  on conflict do nothing;
  return null;
end $$;
create trigger ev_observe_staging after insert on eva_sync.staging_rows
referencing new table as inserted for each statement execute function eva_sync.observe_eva_staging();

create function eva_sync.observe_eva_publication() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.source in ('customers','customerBalances','invoices','creditMemos','payments','paymentApplications') then
    update eva_sync.ingest_observations o
    set published_at=new.published_at
    from eva_sync.staging_rows s
    where (s.company_id,s.run_id)=(new.company_id,new.run_id)
      and (o.company_id,o.source,o.record_key)=(s.company_id,new.source,s.row_key::text)
      and o.published_at is null;
  end if;
  return new;
end $$;
create trigger ev_observe_publication after insert or update on eva_sync.publication_pilot
for each row execute function eva_sync.observe_eva_publication();
revoke all on function eva_sync.observe_eva_staging(), eva_sync.observe_eva_publication()
  from public, anon, authenticated, service_role;

create or replace function eva_compact.read_eva_compact_invoices(
  target_company uuid, first_day date, last_day date
)
returns table(month date, updated_at timestamptz, invoices jsonb, source text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if first_day is null or last_day is null or last_day < first_day then
    return;
  end if;

  return query
  with archived as materialized (
    select null::date as month,null::timestamptz as updated_at,null::jsonb as invoices where false
  ), requested_days as (
    select day::date as day, date_trunc('month', day)::date as month_start
    from generate_series(first_day::timestamp, last_day::timestamp, interval '1 day') day
    where not exists (select 1 from archived a where a.month = date_trunc('month', day)::date)
  ), missing_dates as materialized (
    select d.id, r.day, r.month_start, d.value as original_date
    from requested_days r
    cross join lateral (
      select distinct value
      from unnest(array[
        to_char(r.day, 'YYYY-MM-DD'),
        to_char(r.day, 'MM/DD/YYYY'),
        to_char(r.day, 'FMMM/FMDD/YYYY'),
        to_char(r.day, 'MM/FMDD/YYYY'),
        to_char(r.day, 'FMMM/DD/YYYY')
      ]) as spellings(value)
    ) keys
    join eva_compact.dictionary d on d.company_id = target_company
      and d.field = 'transaction_date' and d.value = keys.value
  ), candidates as materialized (
    select d.month_start, d.day, h.doc,
      n.value as invoice_number, c.value as customer_name,
      coalesce(s.value, '') as seller_name,
      coalesce(nullif(cl.value, ''), loc.value, '') as location_name,
      coalesce(r.value, '') as route_name, d.original_date
    from missing_dates d
    cross join lateral (
      select *
      from eva_compact.sales_details_header h
      where h.company_id = target_company and h.transaction_date = d.id
      offset 0
    ) h
    join eva_compact.dictionary typ on typ.company_id = h.company_id and typ.id = h.transaction_type
    join eva_compact.dictionary cur on cur.company_id = h.company_id and cur.id = h.currency
    join eva_compact.dictionary n on n.company_id = h.company_id and n.id = h.document_number
    join eva_compact.dictionary c on c.company_id = h.company_id and c.id = h.customer_name
    left join eva_compact.dictionary s on s.company_id = h.company_id and s.id = h.sales_rep
    left join eva_compact.dictionary cl on cl.company_id = h.company_id and cl.id = h.customer_location
    left join eva_compact.dictionary loc on loc.company_id = h.company_id and loc.id = h.location
    left join eva_compact.dictionary r on r.company_id = h.company_id and r.id = h.territory
    where lower(btrim(typ.value)) = 'invoice' and upper(btrim(cur.value)) = 'USD'
      and nullif(btrim(n.value), '') is not null and nullif(btrim(c.value), '') is not null
  ), documents as (
    select c.*, l.amount
    from candidates c
    cross join lateral (
      select round(sum(li.amount) * 100) as amount
      from eva_compact.sales_details_line li
      where li.company_id = target_company and li.doc = c.doc
      having count(*) > 0 and count(li.amount) = count(*)
    ) l
    left join lateral (
      select true as conflict
      from eva_compact.sales_details_override o
      where o.company_id = target_company and o.doc = c.doc and (
        (o.fields ? 'transaction_type' and lower(btrim(o.fields->>'transaction_type')) is distinct from 'invoice')
        or (o.fields ? 'currency' and upper(btrim(o.fields->>'currency')) is distinct from 'USD')
        or (o.fields ? 'transaction_date' and btrim(o.fields->>'transaction_date') is distinct from c.original_date)
      )
      limit 1
    ) o on true
    where o.conflict is null
  )
  select a.month, a.updated_at, a.invoices, 'archive'::text from archived a
  union all
  select d.month_start, null::timestamptz,
    jsonb_agg(jsonb_build_object(
      'id', d.doc::text, 'number', d.invoice_number, 'date', d.day,
      'customer', d.customer_name, 'seller', d.seller_name,
      'location', d.location_name, 'route', d.route_name, 'amount', d.amount
    ) order by d.day, d.doc), 'compact'::text
  from documents d group by d.month_start
  order by 1;
end;
$$;
create function eva_compact.step_eva_compact_month(target_company uuid, target_month date, span_days integer)
returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
declare
  end_month date := (target_month + interval '1 month - 1 day')::date;
  first_missing date;
  last_day date;
  block_total bigint;
  last_commit timestamptz;
  actual_total bigint;
  actual_commit timestamptz;
begin
  if target_month is null or extract(day from target_month) <> 1
    or span_days is null or span_days not between 1 and 7 then
    raise exception 'Mes o tamaño de tramo inválido.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(target_company::text || ':' || target_month::text, 46000));

  select count(*), max(b.committed_at) into block_total, last_commit
  from eva_compact.import_blocks b
  where b.company_id = target_company and b.source = 'salesDetails'
    and b.date_from <= end_month and b.date_to >= target_month;

  if exists (
    select 1 from eva_compact.sales_reporting_months s
    where s.company_id = target_company and s.month_start = target_month
      and s.block_count = block_total and s.last_block_at is not distinct from last_commit
  ) then return true; end if;

  delete from eva_compact.sales_reporting_chunks s
  where s.company_id = target_company and s.month_start = target_month
    and (s.block_count <> block_total or s.last_block_at is distinct from last_commit);

  select coalesce(max(s.to_day) + 1, target_month) into first_missing
  from eva_compact.sales_reporting_chunks s
  where s.company_id = target_company and s.month_start = target_month;

  if first_missing <= end_month then
    last_day := least(first_missing + span_days - 1, end_month);
    insert into eva_compact.sales_reporting_chunks
      (company_id, month_start, from_day, to_day, block_count, last_block_at, invoices, has_archive)
    select target_company, target_month, first_missing, last_day, block_total, last_commit,
      coalesce(jsonb_agg(i.invoice) filter (where r.source = 'compact'), '[]'::jsonb),
      coalesce(bool_or(r.source = 'archive'), false)
    from eva_compact.read_eva_compact_invoices(target_company, first_missing, last_day) r
    left join lateral jsonb_array_elements(r.invoices) i(invoice) on true;

    if last_day < end_month then return false; end if;
  end if;

  select count(*), max(b.committed_at) into actual_total, actual_commit
  from eva_compact.import_blocks b
  where b.company_id = target_company and b.source = 'salesDetails'
    and b.date_from <= end_month and b.date_to >= target_month;
  if actual_total <> block_total or actual_commit is distinct from last_commit then
    return false;
  end if;

  insert into eva_compact.sales_reporting_months(company_id, month_start, block_count, last_block_at, invoices)
  select target_company, target_month, block_total, last_commit,
    coalesce(jsonb_agg(i.invoice order by s.from_day, i.ordinality) filter (where i.invoice is not null), '[]'::jsonb)
  from eva_compact.sales_reporting_chunks s
  left join lateral jsonb_array_elements(s.invoices) with ordinality i(invoice, ordinality) on true
  where s.company_id = target_company and s.month_start = target_month
  having not coalesce(bool_or(s.has_archive), false)
  on conflict (company_id, month_start) do update
    set block_count = excluded.block_count, last_block_at = excluded.last_block_at,
        invoices = excluded.invoices, built_at = excluded.built_at;

  delete from eva_compact.sales_reporting_chunks s
  where s.company_id = target_company and s.month_start = target_month;
  return true;
end;
$$;

create table eva_compact.reporting_invoice_rows (
  company_id uuid not null,
  month_start date not null,
  sale_day date not null,
  document_id text not null,
  invoice jsonb not null,
  primary key (company_id, month_start, sale_day, document_id)
);
create table eva_compact.reporting_indexed_months (
  company_id uuid not null,
  month_start date not null,
  built_at timestamptz not null,
  primary key (company_id, month_start)
);
create table eva_compact.reporting_retry (
  company_id uuid not null,
  month_start date not null,
  ready_at timestamptz not null,
  span_days int not null,
  error_state text not null,
  primary key (company_id, month_start)
);
revoke all on eva_compact.reporting_invoice_rows, eva_compact.reporting_indexed_months, eva_compact.reporting_retry
from public, anon, authenticated, service_role;

create function eva_compact.index_eva_reporting_month(target_company uuid,target_month date)
returns void language plpgsql set search_path='' as $$
declare snapshot eva_compact.sales_reporting_months%rowtype;
begin
  select * into strict snapshot from eva_compact.sales_reporting_months s
  where (s.company_id,s.month_start)=(target_company,target_month);
  delete from eva_compact.reporting_invoice_rows r where (r.company_id,r.month_start)=(target_company,target_month);
  insert into eva_compact.reporting_invoice_rows
  select target_company,target_month,(i->>'date')::date,i->>'id',i
  from jsonb_array_elements(snapshot.invoices) i;
  insert into eva_compact.reporting_indexed_months values(target_company,target_month,snapshot.built_at)
  on conflict(company_id,month_start) do update set built_at=excluded.built_at;
end $$;

create function eva_compact.prepare_next_eva_report() returns jsonb
language plpgsql set search_path='' set lock_timeout='250ms' as $$
declare task record; prepared boolean;
begin
  if not pg_try_advisory_xact_lock(816204200) or
    exists(select 1 from eva_sync.scheduler_pilot where expires_at>clock_timestamp()) then
    return jsonb_build_object('status','busy');
  end if;
  select m.company_id,m.month_start,coalesce(retry.span_days,5) as span_days,
    coalesce(s.block_count=m.n and s.last_block_at is not distinct from m.last_block,false) as fresh
  into task
  from (
    select b.company_id, month_start::date, count(*) n, max(b.committed_at) last_block
    from eva_compact.import_blocks b
    cross join lateral generate_series(date_trunc('month',greatest(b.date_from,date '2025-01-01')::timestamp),
      date_trunc('month',b.date_to::timestamp), interval '1 month') month_start
    where b.source='salesDetails' and b.date_to>=date '2025-01-01'
    group by 1,2
  ) m
  left join eva_compact.sales_reporting_months s using(company_id,month_start)
  left join eva_compact.reporting_indexed_months i using(company_id,month_start)
  left join eva_compact.reporting_retry retry using(company_id,month_start)
  where (s.block_count is distinct from m.n or s.last_block_at is distinct from m.last_block
    or i.built_at is distinct from s.built_at)
    and (retry.ready_at is null or retry.ready_at<=clock_timestamp())
  order by m.month_start desc,m.company_id limit 1;
  if not found then return jsonb_build_object('status','idle'); end if;
  if not pg_try_advisory_xact_lock(hashtextextended(task.company_id::text||':'||task.month_start::text,46000)) then
    return jsonb_build_object('status','busy');
  end if;
  begin
    prepared := task.fresh or eva_compact.step_eva_compact_month(task.company_id,task.month_start,task.span_days);
    if prepared then
      perform eva_compact.index_eva_reporting_month(task.company_id,task.month_start);
      delete from eva_compact.reporting_retry where (company_id,month_start)=(task.company_id,task.month_start);
    end if;
    return jsonb_build_object('status',case when prepared then 'completed' else 'progress' end,'month',task.month_start);
  exception when query_canceled or others then
    insert into eva_compact.reporting_retry values(task.company_id,task.month_start,
      clock_timestamp()+case when sqlstate in ('57014','55P03','40P01','40001')
        then interval '3 minutes' else interval '30 minutes' end,1,sqlstate)
    on conflict(company_id,month_start) do update set ready_at=excluded.ready_at,span_days=1,error_state=excluded.error_state;
    return jsonb_build_object('status','deferred','month',task.month_start,'sqlstate',sqlstate);
  end;
end $$;

do $$
declare existing bigint;
begin
  select jobid into strict existing from cron.job where jobname='eva-ev-daily-maintenance' and database=current_database();
  if exists(select 1 from cron.job where jobname='eva-200-sales-reporting') then
    raise exception 'EVA 2.0 reporting job already exists';
  end if;
  -- One bounded step per minute, except when the existing maintenance is due.
  perform cron.schedule('eva-200-sales-reporting','1-4,6-9,11-14,16-19,21-24,26-29,31-34,36-39,41-44,46-49,51-54,56-59 * * * *',
    'SET statement_timeout = ''8s''; SELECT eva_compact.prepare_next_eva_report();');
end $$;
revoke all on function eva_compact.read_eva_compact_invoices(uuid,date,date),
  eva_compact.step_eva_compact_month(uuid,date,integer),
  eva_compact.index_eva_reporting_month(uuid,date),eva_compact.prepare_next_eva_report()
from public, anon, authenticated, service_role;

create function eva_compact.eva_report_rows(target_company uuid, first_day date,last_day date)
returns table(day date, invoice jsonb) language plpgsql stable security definer set search_path='' as $$
declare management boolean; seller text;
begin
  management := coalesce(private.company_access(target_company),'') in ('owner','admin');
  if not management and private.field_workspace(target_company)='seller' then
    select private.followup_name_key(m.sales_rep) into seller from public.company_members m
    where m.company_id=target_company and m.user_id=auth.uid() and m.active;
    if coalesce(seller,'')='' then raise exception 'No tienes un vendedor asignado.' using errcode='42501'; end if;
  end if;
  return query
  with archive as materialized (
    select (i->>'date')::date d,i
    from public.read_eva_sales_archive(target_company,first_day,last_day) a
    cross join lateral jsonb_array_elements(a.invoices) i
    where seller is null
    union all
    select a.transaction_date,a.document||jsonb_build_object('id',a.record_id)
    from public.eva_transaction_archive a
    where seller is not null and a.company_id=target_company and a.kind='invoice'
      and a.transaction_date between first_day and last_day and a.document->>'amount' is not null
      and private.followup_name_key(a.document->>'seller')=seller
      and exists(select from public.eva_transaction_archive_state s where s.company_id=target_company)
  ), archive_months as (
    select distinct date_trunc('month',d::timestamp)::date as month from archive
  )
  select a.d,a.i from archive a
  union all
  select r.sale_day,r.invoice from eva_compact.reporting_invoice_rows r
  where (management or seller is not null) and r.company_id=target_company
    and r.month_start between date_trunc('month',first_day::timestamp)::date and last_day
    and r.sale_day between first_day and last_day
    and ((management and not exists(select from archive_months a where a.month=r.month_start))
      or (seller is not null and private.followup_name_key(r.invoice->>'seller')=seller
        and not exists(select from archive a where a.d=r.sale_day and a.i->>'number'=r.invoice->>'number')));
end $$;
revoke all on function eva_compact.eva_report_rows(uuid,date,date) from public,anon,authenticated,service_role;

create function eva_compact.eva_filter_invoice(invoice jsonb, filters jsonb) returns boolean
language sql immutable set search_path='' as $$
  select (coalesce(filters->>'seller','')='' or invoice->>'seller'=filters->>'seller')
    and (coalesce(filters->>'location','')='' or lower(btrim(invoice->>'location'))=lower(btrim(filters->>'location')))
    and (coalesce(filters->>'route','')='' or btrim(invoice->>'route')=filters->>'route')
    and (coalesce(filters->>'payment','')='' or lower(btrim(invoice->>'paymentMethod'))=filters->>'payment')
    and (coalesce(filters->>'customer','')='' or lower(btrim(invoice->>'customer'))=lower(btrim(filters->>'customer')))
    and (filters->>'minimum' is null or (invoice->>'amount')::numeric >= (filters->>'minimum')::numeric)
    and (filters->>'maximum' is null or (invoice->>'amount')::numeric <= (filters->>'maximum')::numeric)
    and strpos(lower(concat_ws(' ',invoice->>'customer',invoice->>'number')),lower(btrim(coalesce(filters->>'query',''))))>0
$$;

create function public.eva_sales_summary(target_company uuid,first_day date,last_day date,portfolio_from date,portfolio_to date, filters jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
with scoped as materialized (
  select day, invoice, (invoice->>'amount')::numeric amount,
    coalesce(nullif(invoice->>'customer',''),'Cliente sin nombre') customer,
    coalesce(nullif(btrim(invoice->>'route'),''),'Sin ruta') route
  from eva_compact.eva_report_rows(target_company,greatest(portfolio_from,date '2025-01-01'),portfolio_to)
), filtered as materialized (
  select * from scoped where eva_compact.eva_filter_invoice(invoice,filters)
), period as materialized (
  select * from filtered where day between first_day and last_day
), customer_stats as (
  select customer as name,sum(amount) amount,count(*) count,min(day) first,max(day) last from filtered group by 1
), route_stats as (
  select route name,sum(amount) amount,count(*) count,count(distinct invoice->>'customer') customers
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
  'customers_count',(select count(distinct invoice->>'customer') from period),
  'total',(select coalesce(sum(amount),0) from period),
  'months',coalesce((select jsonb_object_agg(m,total) from (
    select date_trunc('month',day::timestamp)::date m,sum(amount) total from period group by 1
  ) q),'{}'::jsonb),
  'pending',coalesce((select jsonb_agg(month order by month) from pending),'[]'::jsonb),
  'customers',coalesce((select jsonb_agg(to_jsonb(x)) from customer_stats x),'[]'::jsonb),
  'routes',coalesce((select jsonb_agg(to_jsonb(x)) from route_stats x),'[]'::jsonb),
  'sellers',coalesce((select jsonb_object_agg(label,value) from (select invoice->>'seller' label,sum(amount) value from period where coalesce(invoice->>'seller','')<>'' group by 1) x),'{}'::jsonb),
  'locations',coalesce((select jsonb_object_agg(label,value) from (select invoice->>'location' label,sum(amount) value from period where coalesce(invoice->>'location','')<>'' group by 1) x),'{}'::jsonb),
  'period_customers',coalesce((select jsonb_object_agg(customer,amount) from (select customer,sum(amount) amount from period group by 1 order by amount desc limit 8) x),'{}'::jsonb),
  'options',coalesce((select jsonb_object_agg(key,option_values) from (
    select key,jsonb_agg(distinct value order by value) as option_values
    from scoped cross join lateral (values
      ('seller',invoice->>'seller'),('location',invoice->>'location'),('customer',invoice->>'customer'),
      ('route',btrim(invoice->>'route')),('payment',lower(btrim(invoice->>'paymentMethod')))
    ) fields(key,value) where coalesce(value,'')<>'' group by key
  ) x),'{}'::jsonb)
);
$$;

create function public.eva_sales_page(target_company uuid,first_day date,last_day date,filters jsonb,sort_by text,page_number int)
returns jsonb language sql stable security definer set search_path='' as $$
select coalesce(jsonb_agg(invoice),'[]'::jsonb) from (
  select r.invoice from eva_compact.eva_report_rows(target_company,greatest(first_day,date '2025-01-01'),last_day) r
  where eva_compact.eva_filter_invoice(r.invoice,filters)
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
    r.day desc,r.invoice->>'number',r.invoice->>'id'
  limit 25 offset (greatest(0,page_number)::bigint*25)
) p;
$$;
revoke all on function public.eva_sales_summary(uuid,date,date,date,date,jsonb),
  public.eva_sales_page(uuid,date,date,jsonb,text,integer) from public,anon;
grant execute on function public.eva_sales_summary(uuid,date,date,date,date,jsonb),
  public.eva_sales_page(uuid,date,date,jsonb,text,integer) to authenticated;
create table eva_sync.ingest_phase_timings (
  id bigint generated always as identity primary key,
  company_id uuid not null,
  source text not null references eva_sync.sync_sources(source),
  recorded_at timestamptz not null default clock_timestamp(),
  succeeded boolean not null,
  phases jsonb not null
);
create index ev_ingest_phase_retention_idx on eva_sync.ingest_phase_timings(recorded_at,id);
alter table eva_sync.ingest_phase_timings enable row level security;
revoke all on eva_sync.ingest_phase_timings from public, anon, authenticated, service_role;

create function public.ev_record_ingest_phases(target_company uuid, holder uuid, target_source text,
  succeeded boolean, phases jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform public.ev_stage_authorize(target_company);
  if not exists(select from eva_sync.scheduler_pilot s where s.company_id=target_company
    and s.lease_id=holder and s.expires_at>clock_timestamp()) then return; end if;
  if jsonb_typeof(phases) is distinct from 'object' or pg_column_size(phases)>512 then
    raise exception 'Métricas no válidas' using errcode='22023';
  end if;
  if exists (select from jsonb_each(phases) p
    where p.key not in ('download','processing','staging','publication')
      or jsonb_typeof(p.value)<>'number'
      or case when jsonb_typeof(p.value)='number' then (p.value::text)::numeric not between 0 and 3600000 else true end) then
    raise exception 'Métricas no válidas' using errcode='22023';
  end if;
  insert into eva_sync.ingest_phase_timings(company_id,source,succeeded,phases)
    values(target_company,target_source,succeeded,phases);
end $$;
revoke all on function public.ev_record_ingest_phases(uuid,uuid,text,boolean,jsonb) from public,anon;
grant execute on function public.ev_record_ingest_phases(uuid,uuid,text,boolean,jsonb) to authenticated;

notify pgrst,'reload schema';
commit;
