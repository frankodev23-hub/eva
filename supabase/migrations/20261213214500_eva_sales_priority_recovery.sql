begin;
set local lock_timeout='2s';

alter table eva_compact.sales_live_checkpoint
  add column priority_day date,
  add column priority_at timestamptz,
  add column priority_run uuid;

create function eva_compact.sales_live_plan(target_company uuid,opened timestamptz)
returns jsonb language plpgsql set search_path='' as $$
declare
  today date := (opened at time zone 'America/New_York')::date;
  capture_day date;
  baseline date;
  checkpoint eva_compact.sales_live_checkpoint%rowtype;
  pending_previous boolean;
  priority boolean;
begin
  perform public.ev_stage_authorize(target_company);
  if not eva_compact.kpi_archive_free(target_company) then
    raise exception 'El archivo transaccional requiere conciliación antes de activar ventas intradía';
  end if;
  select * into checkpoint from eva_compact.sales_live_checkpoint c where c.company_id=target_company;
  select case when c.modified_day < (c.observed_at at time zone 'America/New_York')::date
    then least(c.modified_day+1,today) else c.modified_day end,c.baseline_day into capture_day,baseline
  from eva_compact.sales_live_checkpoint c where c.company_id=target_company;
  capture_day := coalesce(capture_day,today-1);
  pending_previous := capture_day<today;
  priority := pending_previous and (
    checkpoint.priority_day is distinct from today
    or (checkpoint.priority_at < checkpoint.observed_at and opened-checkpoint.priority_at>=interval '2 minutes')
  );
  if priority then
    return jsonb_build_object('mode','modified','from',today,'to',today,'opened_at',opened,'priority',true);
  end if;
  if baseline is distinct from today then
    return jsonb_build_object('mode','historical','from',today,'to',today,'opened_at',opened);
  end if;
  return jsonb_build_object('mode','modified','from',capture_day,'to',capture_day,'opened_at',opened);
end $$;

revoke all on function eva_compact.sales_live_plan(uuid,timestamptz) from public,anon,authenticated,service_role;

create or replace function public.eva_sales_live_window(target_company uuid)
returns jsonb language sql security definer set search_path='' as $$
  select eva_compact.sales_live_plan(target_company,clock_timestamp())
$$;

create or replace function public.eva_sales_live_publish(target_company uuid,holder uuid,target_run uuid,observed_day date,opened_at timestamptz,
  confirmation_runs uuid[] default '{}')
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
  output jsonb;
  plan jsonb;
  baseline boolean;
  priority boolean;
  previous eva_compact.sales_live_checkpoint%rowtype;
  missing_confirmation date[];
begin
  perform public.ev_stage_authorize(target_company);
  perform 1 from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder and expires_at>clock_timestamp() for update;
  if not found then raise exception 'Turno comercial inválido'; end if;
  perform pg_advisory_xact_lock(816203001);
  select * into previous from eva_compact.sales_live_checkpoint c where c.company_id=target_company;
  if previous.run_id=target_run or previous.baseline_run=target_run or previous.priority_run=target_run then return jsonb_build_object('documents',0,'reused',true); end if;
  plan := eva_compact.sales_live_plan(target_company,opened_at);
  baseline := plan->>'mode'='historical';
  priority := coalesce((plan->>'priority')::boolean,false);
  if observed_day is distinct from (plan->>'from')::date or opened_at is null or opened_at>clock_timestamp()
    or opened_at<clock_timestamp()-interval '10 minutes' or opened_at<=greatest(previous.observed_at,previous.baseline_at,previous.priority_at)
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
  if priority then
    insert into eva_compact.sales_live_checkpoint
      (company_id,modified_day,observed_at,run_id,priority_day,priority_at,priority_run)
    values(target_company,observed_day-1,((observed_day-1)::timestamp at time zone 'America/New_York'),
      target_run,observed_day,opened_at,target_run)
    on conflict(company_id) do update set priority_day=excluded.priority_day,priority_at=excluded.priority_at,
      priority_run=excluded.priority_run;
  elsif baseline then
    insert into eva_compact.sales_live_checkpoint
      (company_id,modified_day,observed_at,run_id,baseline_day,baseline_at,baseline_run)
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

create or replace function public.eva_sales_live_status(target_company uuid)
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
$$;

create or replace function eva_compact.refresh_sales_live_index(c uuid,affected date[],months date[])
returns void language plpgsql set search_path='' as $$
declare
  m date;
  day date;
  month_end date;
  stamp timestamptz := clock_timestamp();
  blocks bigint;
  last_block timestamptz;
  full_rebuild boolean;
  patch_typed boolean;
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
    select not full_rebuild and exists(select from eva_compact.reporting_indexed_months i
      join eva_compact.kpi_typed_month t using(company_id,month_start)
      where i.company_id=c and i.month_start=m and i.built_at=t.built_at) into patch_typed;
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
    if patch_typed then
      delete from eva_compact.kpi_typed_invoice t where (t.company_id,t.month_start)=(c,m) and t.sale_day=any(affected);
      insert into eva_compact.kpi_typed_invoice
      select c,m,i.sale_day,i.document_id,i.invoice->>'number',(i.invoice->>'amount')::numeric,
        i.invoice->>'customer',i.invoice->>'seller',private.followup_name_key(i.invoice->>'seller'),
        i.invoice->>'location',btrim(i.invoice->>'route'),lower(btrim(i.invoice->>'paymentMethod'))
      from eva_compact.reporting_invoice_rows i where (i.company_id,i.month_start)=(c,m) and i.sale_day=any(affected);
      update eva_compact.kpi_typed_month t set built_at=stamp where (t.company_id,t.month_start)=(c,m);
    else
      perform eva_compact.kpi_project_month(c,m,stamp);
    end if;
  end loop;
end $$;

commit;
