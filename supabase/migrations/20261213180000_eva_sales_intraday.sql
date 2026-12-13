begin;
set local lock_timeout = '2s';

create table eva_compact.sales_live_checkpoint (
  company_id uuid primary key references public.companies(id),
  modified_day date not null,
  observed_at timestamptz not null,
  run_id uuid not null,
  baseline_day date,
  baseline_at timestamptz,
  baseline_run uuid
);
create table eva_compact.sales_live_document (
  company_id uuid not null references public.companies(id),
  doc bigint not null,
  source_modified timestamp not null,
  observed_at timestamptz not null,
  fingerprint text not null,
  primary key (company_id, doc)
);
alter table eva_compact.sales_live_checkpoint enable row level security;
alter table eva_compact.sales_live_document enable row level security;
revoke all on eva_compact.sales_live_checkpoint, eva_compact.sales_live_document from public, anon, authenticated, service_role;

-- Keep the lossless dictionary/line encoder and reconstruction check used by historical imports.
-- The new entry point supplies only the accepted documents in the temporary input relation.
do $install$
declare
  original text := pg_get_functiondef('eva_compact.load_sales_details(uuid,uuid,date,date)'::regprocedure);
  start_encoder text := ' INSERT INTO eva_compact.dictionary';
  end_encoder text := ' INSERT INTO eva_compact.import_blocks';
  a integer;
  b integer;
begin
  a := strpos(original,start_encoder);
  b := strpos(original,end_encoder);
  if a=0 or b<=a or strpos(original,'Reconstruction mismatch')=0 then
    raise exception 'Incompatible salesDetails loader';
  end if;
  execute replace(original,'FUNCTION eva_compact.load_sales_details(', 'FUNCTION eva_compact.load_sales_details_closed_original(');
  execute 'create function eva_compact.encode_staged_sales(c uuid,n bigint) returns void
    language plpgsql set search_path='''' as $encoder$
    declare matched bigint;
    begin
    ' || substring(original from a for b-a) || '
    drop table pg_temp.ev_load_decoded;
    end $encoder$';
end
$install$;

create function eva_compact.apply_staged_sales(c uuid,r uuid,d1 date,d2 date,commercial boolean,observed timestamptz,by_date boolean default false)
returns jsonb language plpgsql set search_path='' as $$
declare
  capture eva_sync.sync_runs%rowtype;
  prior eva_compact.import_blocks%rowtype;
  input_count bigint;
  accepted_lines bigint;
  documents bigint;
  affected date[];
  months date[];
begin
  perform pg_advisory_xact_lock(816203001);
  if d1 is null or d2 is null or d2-d1 not between 0 and 30 then raise exception 'Invalid date range'; end if;
  if eva_compact.capacity()->>'state'='stop' then raise exception 'Capacity stop'; end if;
  select * into strict capture from eva_sync.sync_runs where company_id=c and id=r and source='salesDetails'
    and status='validated' and stage_manifest is not null for update;
  if not commercial then
    select * into prior from eva_compact.import_blocks where company_id=c and source='salesDetails' and date_from=d1 and date_to=d2;
    if found then
      if prior.manifest_sha256=capture.stage_manifest then return jsonb_build_object('reused',true,'rows',prior.row_count); end if;
      raise exception 'Block already committed with different manifest';
    end if;
    if exists(select from eva_compact.import_blocks where company_id=c and source='salesDetails' and date_from<=d2 and date_to>=d1) then
      raise exception 'Overlapping block';
    end if;
  end if;

  create temporary table ev_load_rows on commit drop as
    select payload p,(payload->>'internal_id')::bigint doc,(payload->>'line_unique_key')::bigint line
    from eva_sync.staging_rows where company_id=c and run_id=r;
  select count(*) into input_count from pg_temp.ev_load_rows;
  if (commercial and input_count>=30000) or (not commercial and input_count=0)
    or input_count<>capture.expected_rows or input_count<>capture.received_rows then
    raise exception 'Incomplete staging';
  end if;
  alter table pg_temp.ev_load_rows add primary key(doc,line);
  if exists(select from pg_temp.ev_load_rows
    where ((not commercial or by_date) and eva_sync.ev_modified(p->>'transaction_date')::date not between d1 and d2)
      or (commercial and not by_date and eva_sync.ev_modified(p->>'last_modified_at')::date is distinct from d1)
      or eva_sync.ev_modified(p->>'transaction_date') is null
      or eva_sync.ev_modified(p->>'last_modified_at') is null) then
    raise exception 'Row outside date range';
  end if;

  create temporary table ev_sales_documents on commit drop as
    select doc,min(eva_sync.ev_modified(p->>'last_modified_at')) modified,
      min(eva_sync.ev_modified(p->>'transaction_date')::date) sale_day,
      md5(string_agg(p::text, E'\n' order by line)) fingerprint,
      count(distinct jsonb_build_array(p->>'document_number',p->>'transaction_date',p->>'last_modified_at',
        p->>'customer_id',p->>'customer_name',p->>'sales_rep',p->>'location',p->>'customer_location',
        p->>'territory',p->>'currency',p->>'transaction_type')) headers
    from pg_temp.ev_load_rows group by doc;
  if commercial and exists(select from pg_temp.ev_sales_documents where headers<>1) then raise exception 'Conflicting sales document headers'; end if;
  if not commercial and exists(select from pg_temp.ev_sales_documents d
    join eva_compact.sales_details_header h on h.company_id=c and h.doc=d.doc
    where not exists(select from eva_compact.sales_live_document s where s.company_id=c and s.doc=d.doc)) then
    raise exception 'Existing document: incremental update not supported';
  end if;
  -- The stored source version wins over a stale historical capture or an interrupted retry.
  delete from pg_temp.ev_sales_documents d using eva_compact.sales_details_header h
  join eva_compact.dictionary t on (t.company_id,t.id)=(h.company_id,h.last_modified_at)
  left join eva_compact.sales_live_document s on (s.company_id,s.doc)=(h.company_id,h.doc)
  where h.company_id=c and h.doc=d.doc and (
    d.modified<eva_sync.ev_modified(t.value)
    or (d.modified=s.source_modified and (s.fingerprint=d.fingerprint or s.observed_at>=observed)));
  delete from pg_temp.ev_load_rows l where not exists(select from pg_temp.ev_sales_documents d where d.doc=l.doc);
  select array_agg(distinct sale_day order by sale_day) into affected from (
    select d.sale_day from pg_temp.ev_sales_documents d
    union all
    select eva_sync.ev_modified(dd.value)::date from pg_temp.ev_sales_documents d
    join eva_compact.sales_details_header h on h.company_id=c and h.doc=d.doc
    join eva_compact.dictionary dd on (dd.company_id,dd.id)=(h.company_id,h.transaction_date)
  ) days;
  select array_agg(distinct date_trunc('month',sale_day::timestamp)::date) into months from unnest(affected) as sale_day;
  select count(*) into documents from pg_temp.ev_sales_documents;
  select count(*) into accepted_lines from pg_temp.ev_load_rows;

  delete from eva_compact.sales_details_override x using pg_temp.ev_sales_documents d where x.company_id=c and x.doc=d.doc;
  delete from eva_compact.sales_details_line x using pg_temp.ev_sales_documents d where x.company_id=c and x.doc=d.doc;
  delete from eva_compact.sales_details_header x using pg_temp.ev_sales_documents d where x.company_id=c and x.doc=d.doc;
  if accepted_lines>0 then perform eva_compact.encode_staged_sales(c,accepted_lines); end if;
  insert into eva_compact.sales_live_document
  select c,d.doc,d.modified,observed,d.fingerprint from pg_temp.ev_sales_documents d
  where commercial or exists(select from eva_compact.sales_live_document s where s.company_id=c and s.doc=d.doc)
  on conflict(company_id,doc) do update set source_modified=excluded.source_modified,
    observed_at=excluded.observed_at,fingerprint=excluded.fingerprint;
  if not commercial then
    insert into eva_compact.import_blocks(company_id,source,date_from,date_to,manifest_sha256,row_count)
    values(c,'salesDetails',d1,d2,capture.stage_manifest,input_count);
    -- Recompute any earlier month from which a corrected commercial document moved.
    if exists(select from unnest(affected) as sale_day where sale_day not between d1 and d2) then
      perform eva_compact.refresh_sales_live_index(c,affected,months);
    end if;
  end if;
  drop table pg_temp.ev_load_rows,pg_temp.ev_sales_documents;
  return jsonb_build_object('rows',input_count,'matched',input_count,'documents',documents,
    'affected',coalesce(to_jsonb(affected),'[]'::jsonb),'months',coalesce(to_jsonb(months),'[]'::jsonb),
    'capacity',eva_compact.capacity(),'provisional',true);
end $$;

create function eva_compact.refresh_sales_live_index(c uuid,affected date[],months date[])
returns void language plpgsql set search_path='' as $$
declare
  m date;
  day date;
  month_end date;
  stamp timestamptz := clock_timestamp();
  blocks bigint;
  last_block timestamptz;
  full_rebuild boolean;
begin
  for m in select unnest(months) order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended(c::text||':'||m::text,46000));
    month_end := (m+interval '1 month - 1 day')::date;
    select count(*),max(b.committed_at) into blocks,last_block from eva_compact.import_blocks b
      where b.company_id=c and b.source='salesDetails' and b.date_from<=month_end and b.date_to>=m;
    select not exists(select from eva_compact.reporting_indexed_months i
      join eva_compact.sales_reporting_months s using(company_id,month_start)
      where i.company_id=c and i.month_start=m and i.built_at=s.built_at
      and s.block_count=blocks and s.last_block_at is not distinct from last_block) into full_rebuild;
    if full_rebuild then
      delete from eva_compact.reporting_invoice_rows i where (i.company_id,i.month_start)=(c,m);
      insert into eva_compact.reporting_invoice_rows
      select c,m,(invoice->>'date')::date,invoice->>'id',invoice
      from eva_compact.read_eva_compact_invoices(c,m,month_end) a
      cross join lateral jsonb_array_elements(a.invoices) invoice where a.source='compact';
    else
      for day in
      select d::date from generate_series(m::timestamp,month_end::timestamp,interval '1 day') d
      where d::date=any(affected)
      loop
        delete from eva_compact.reporting_invoice_rows i where (i.company_id,i.month_start,i.sale_day)=(c,m,day);
        insert into eva_compact.reporting_invoice_rows
        select c,m,day,invoice->>'id',invoice from eva_compact.read_eva_compact_invoices(c,day,day) a
        cross join lateral jsonb_array_elements(a.invoices) invoice where a.source='compact';
      end loop;
    end if;
    insert into eva_compact.sales_reporting_months(company_id,month_start,block_count,last_block_at,invoices,built_at)
    select c,m,blocks,last_block,coalesce(jsonb_agg(i.invoice order by i.sale_day,i.document_id),'[]'::jsonb),stamp
      from eva_compact.reporting_invoice_rows i where (i.company_id,i.month_start)=(c,m)
    on conflict(company_id,month_start) do update set block_count=excluded.block_count,last_block_at=excluded.last_block_at,
      invoices=excluded.invoices,built_at=excluded.built_at;
    insert into eva_compact.reporting_indexed_months values(c,m,stamp)
      on conflict(company_id,month_start) do update set built_at=excluded.built_at;
    delete from eva_compact.sales_reporting_chunks s where (s.company_id,s.month_start)=(c,m);
    perform eva_compact.kpi_project_month(c,m,stamp);
  end loop;
end $$;

create or replace function eva_compact.load_sales_details(c uuid,r uuid,d1 date,d2 date)
returns jsonb language plpgsql set search_path='' as $$
begin
  perform pg_advisory_xact_lock(816203001);
  if exists(select from eva_sync.staging_rows l
    join eva_compact.sales_live_document s on s.company_id=l.company_id and s.doc=(l.payload->>'internal_id')::bigint
    where l.company_id=c and l.run_id=r) then
    return eva_compact.apply_staged_sales(c,r,d1,d2,false,
      (select started_at from eva_sync.sync_runs where company_id=c and id=r));
  end if;
  return eva_compact.load_sales_details_closed_original(c,r,d1,d2);
end
$$;

create function public.eva_sales_live_window(target_company uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  opened timestamptz := clock_timestamp();
  today date := (opened at time zone 'America/New_York')::date;
  capture_day date;
  baseline date;
begin
  perform public.ev_stage_authorize(target_company);
  if not eva_compact.kpi_archive_free(target_company) then
    raise exception 'El archivo transaccional requiere conciliación antes de activar ventas intradía';
  end if;
  select case when c.modified_day < (c.observed_at at time zone 'America/New_York')::date
    then least(c.modified_day+1,today) else c.modified_day end,c.baseline_day into capture_day,baseline
  from eva_compact.sales_live_checkpoint c where c.company_id=target_company;
  if baseline is distinct from today then
    return jsonb_build_object('mode','historical','from',today,'to',today,'opened_at',opened);
  end if;
  capture_day := coalesce(capture_day,today-1);
  return jsonb_build_object('mode','modified','from',capture_day,'to',capture_day,'opened_at',opened);
end $$;

create function public.eva_sales_live_publish(target_company uuid,holder uuid,target_run uuid,observed_day date,opened_at timestamptz,
  confirmation_runs uuid[] default '{}')
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
  output jsonb;
  plan jsonb;
  baseline boolean;
  previous eva_compact.sales_live_checkpoint%rowtype;
  missing_confirmation date[];
begin
  perform public.ev_stage_authorize(target_company);
  perform 1 from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder and expires_at>clock_timestamp() for update;
  if not found then raise exception 'Turno comercial inválido'; end if;
  perform pg_advisory_xact_lock(816203001);
  select * into previous from eva_compact.sales_live_checkpoint c where c.company_id=target_company;
  if previous.run_id=target_run or previous.baseline_run=target_run then return jsonb_build_object('documents',0,'reused',true); end if;
  plan := public.eva_sales_live_window(target_company);
  baseline := plan->>'mode'='historical';
  if observed_day is distinct from (plan->>'from')::date or opened_at is null or opened_at>clock_timestamp()
    or opened_at<clock_timestamp()-interval '10 minutes' or opened_at<=greatest(previous.observed_at,previous.baseline_at)
    or not exists(select from eva_sync.sync_runs r join eva_sync.sync_jobs j on (j.company_id,j.id)=(r.company_id,r.job_id)
      where r.company_id=target_company and r.id=target_run and r.source='salesDetails' and r.status='validated'
      and r.started_at>=opened_at and j.mode='modified' and j.date_from=observed_day and j.date_to=observed_day) then
    raise exception 'Captura comercial fuera de la ventana activa';
  end if;
  if coalesce(cardinality(confirmation_runs),0)>7 then raise exception 'Demasiadas ventanas de confirmación comercial'; end if;
  if not exists(select from eva_sync.sync_runs r
    where (r.company_id,r.id)=(target_company,target_run) and r.expected_rows=r.received_rows
      and r.expected_rows=(select count(*) from eva_sync.staging_rows s
        where (s.company_id,s.run_id)=(target_company,target_run))) then
    raise exception 'Incomplete staging';
  end if;
  -- If line keys disappeared from a document, cross-check the whole document using
  -- the other available date criterion. Never infer a deletion from an absent invoice.
  with documents as (
    select (s.payload->>'internal_id')::bigint doc,
      min(eva_sync.ev_modified(s.payload->>case when baseline then 'last_modified_at' else 'transaction_date' end)::date) as check_day,
      min(eva_sync.ev_modified(s.payload->>'last_modified_at')) as source_modified,
      jsonb_object_agg(s.payload->>'line_unique_key',s.payload) as data
    from eva_sync.staging_rows s where s.company_id=target_company and s.run_id=target_run
    group by 1
  )
  select array_agg(distinct d.check_day order by d.check_day) into missing_confirmation
  from documents d
  where exists(select from eva_compact.sales_details_line l
    where (l.company_id,l.doc)=(target_company,d.doc) and not (d.data ? l.line::text))
    and not exists(select from eva_compact.sales_details_header h
      join eva_compact.dictionary t on (t.company_id,t.id)=(h.company_id,h.last_modified_at)
      where (h.company_id,h.doc)=(target_company,d.doc) and d.source_modified<eva_sync.ev_modified(t.value))
    and not exists (
      select from eva_sync.sync_runs r
      join eva_sync.sync_jobs j on (j.company_id,j.id)=(r.company_id,r.job_id)
      where r.company_id=target_company and r.id=any(confirmation_runs) and r.id<>target_run
        and r.source='salesDetails' and r.status='validated' and r.started_at>=opened_at
        and r.expected_rows=r.received_rows and r.expected_rows<30000
        and j.mode='modified' and j.date_from=d.check_day and j.date_to=d.check_day
        and d.data=(select jsonb_object_agg(s.payload->>'line_unique_key',s.payload) from eva_sync.staging_rows s
          where s.company_id=target_company and s.run_id=r.id and s.payload->>'internal_id'=d.doc::text)
    );
  if missing_confirmation is not null then
    if array_position(missing_confirmation,null) is not null or cardinality(missing_confirmation)>7 then
      raise exception 'No se pueden confirmar las fechas de las líneas retiradas';
    end if;
    return jsonb_build_object('confirmation_dates',missing_confirmation,
      'confirmation_mode',case when baseline then 'modified' else 'historical' end);
  end if;
  output := eva_compact.apply_staged_sales(target_company,target_run,observed_day,observed_day,true,opened_at,baseline);
  perform eva_compact.refresh_sales_live_index(target_company,
    array(select v::date from jsonb_array_elements_text(output->'affected') v),
    array(select v::date from jsonb_array_elements_text(output->'months') v
      union select date_trunc('month',observed_day::timestamp)::date
        where baseline and not exists(select from eva_compact.reporting_indexed_months i
          where i.company_id=target_company and i.month_start=date_trunc('month',observed_day::timestamp)::date)));
  if baseline then
    insert into eva_compact.sales_live_checkpoint
      values(target_company,observed_day-1,((observed_day-1)::timestamp at time zone 'America/New_York'),
        target_run,observed_day,opened_at,target_run)
    on conflict(company_id) do update set baseline_day=excluded.baseline_day,baseline_at=excluded.baseline_at,
      baseline_run=excluded.baseline_run;
  else
    update eva_compact.sales_live_checkpoint set modified_day=observed_day,observed_at=opened_at,run_id=target_run
    where company_id=target_company;
  end if;
  delete from eva_sync.staging_rows where company_id=target_company and run_id=target_run;
  return output;
end $$;

create function public.eva_sales_live_status(target_company uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  with calendar as (
    select (now() at time zone 'America/New_York')::date today
  ), historical as (
    select count(*) blocks,max(b.committed_at) stamp,range_agg(daterange(b.date_from,b.date_to,'[]')) covered
    from eva_compact.import_blocks b cross join calendar
    where b.company_id=target_company and b.source='salesDetails' and b.date_from<=today
      and b.date_to>=date_trunc('month',today::timestamp)::date
  )
  select jsonb_build_object('day',today,'baseline_day',c.baseline_day,
    'modified_day', c.modified_day, 'observed_at', greatest(c.observed_at,c.baseline_at),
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
$$;

create function public.eva_sales_csv_rows(target_company uuid,first_day date,last_day date,filters jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare payload jsonb;
begin
  if first_day is null or last_day is null or last_day-first_day not between 0 and 366 then
    raise exception 'Selecciona un intervalo de exportación de hasta 367 días';
  end if;
  select coalesce(jsonb_agg(r.invoice order by r.day,r.invoice->>'id'),'[]'::jsonb) into payload
  from (
    select i.day,i.invoice
    from eva_compact.eva_report_rows(target_company,greatest(first_day,date '2025-01-01'),last_day) i
    where eva_compact.eva_report_filter(i.invoice,filters)
    limit 10001
  ) r;
  if jsonb_array_length(payload)>10000 then
    raise exception 'Selecciona un intervalo o filtro más específico para exportar las facturas';
  end if;
  return payload;
end $$;

create function public.eva_customer_sales_today(target_company uuid,target_customer text)
returns jsonb language sql stable security definer set search_path='' as $$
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
$$;

revoke all on function eva_compact.encode_staged_sales(uuid,bigint),
  eva_compact.load_sales_details_closed_original(uuid,uuid,date,date),
  eva_compact.apply_staged_sales(uuid,uuid,date,date,boolean,timestamptz,boolean),
  eva_compact.refresh_sales_live_index(uuid,date[],date[]),
  public.eva_sales_live_window(uuid), public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[]),
  public.eva_sales_live_status(uuid), public.eva_sales_csv_rows(uuid,date,date,jsonb),
  public.eva_customer_sales_today(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.eva_sales_live_window(uuid), public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[]),
  public.eva_sales_live_status(uuid), public.eva_sales_csv_rows(uuid,date,date,jsonb),
  public.eva_customer_sales_today(uuid,text) to authenticated;
commit;
