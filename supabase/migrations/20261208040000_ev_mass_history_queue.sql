begin;

-- Resume existing plans, make plans only for gaps, and skip pilot blocks
-- individually by source instead of treating one source as coverage for all.
create function public.ev_compact_history_queue(target_company uuid, window_from date, window_to date)
returns table(plan_id uuid, date_from date, date_to date, pending_days bigint)
language plpgsql security definer set search_path='' as $$
declare job uuid; gap daterange;
begin
  perform public.ev_stage_authorize(target_company);
  if window_from is null or window_to is null or window_to-window_from not between 0 and 36525
      or window_to >= (clock_timestamp() at time zone 'America/New_York')::date then
    raise exception 'Indica un período válido de días cerrados.';
  end if;

  perform pg_advisory_xact_lock(816203001);
  if exists (
    select 1 from eva_compact.historical_jobs j
    join eva_compact.historical_blocks b on b.job_id=j.id and b.state='pending'
    where j.company_id=target_company and j.date_from<=window_to and j.date_to>=window_from
      and (j.date_from<window_from or j.date_to>window_to)
  ) then
    raise exception 'Un plan pendiente cruza el límite del rango. Incluye sus fechas completas para reanudarlo.';
  end if;

  for gap in
    select unnest(daterange(window_from,window_to,'[]')::datemultirange
      - coalesce(range_agg(daterange(j.date_from,j.date_to,'[]')),'{}'::datemultirange))
    from eva_compact.historical_jobs j
    where j.company_id=target_company and j.date_from<=window_to and j.date_to>=window_from
  loop
    insert into eva_compact.historical_jobs(company_id,date_from,date_to)
      values(target_company,lower(gap),upper(gap)-1) returning id into job;

    insert into eva_compact.historical_blocks(job_id,source,date_from,date_to)
    select job,source.name,lower(part.period)+offsets.day,least(upper(part.period)-1,lower(part.period)+offsets.day+6)
    from unnest(array['fulfillments','salesDetails','salesOrders']) source(name)
    cross join lateral (
      select unnest(gap::datemultirange - coalesce(range_agg(daterange(b.date_from,b.date_to,'[]')),'{}'::datemultirange)) as period
      from eva_compact.import_blocks b where b.company_id=target_company and b.source=source.name
        and daterange(b.date_from,b.date_to,'[]') && gap
    ) part
    cross join lateral generate_series(0,upper(part.period)-lower(part.period)-1,7) offsets(day);
  end loop;

  return query
    select j.id,j.date_from,j.date_to,sum(b.date_to-b.date_from+1)
    from eva_compact.historical_jobs j
    join eva_compact.historical_blocks b on b.job_id=j.id and b.state='pending'
    where j.company_id=target_company and j.date_from>=window_from and j.date_to<=window_to
    group by j.id,j.date_from,j.date_to order by j.date_from;
end $$;

-- Record a header-only CSV as an empty export, with its scope and audit run.
create function public.ev_compact_history_empty(target_company uuid,target_block bigint, csv_headers text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  b eva_compact.historical_blocks;
  j eva_compact.historical_jobs;
  expected text[];
  source_job uuid;
  run uuid;
  manifest text;
  outcome jsonb;
begin
  perform public.ev_stage_authorize(target_company);
  perform pg_advisory_xact_lock(816203001);
  select hb.* into strict b from eva_compact.historical_blocks hb
    join eva_compact.historical_jobs hj on hj.id=hb.job_id
    where hj.company_id=target_company and hb.id=target_block for update of hb;
  select * into strict j from eva_compact.historical_jobs where id=b.job_id for update;
  if b.state='confirmed' and b.result->>'empty_window'='true' then return b.result; end if;
  if b.state<>'pending' or j.paused or eva_compact.capacity()->>'state'='stop' then
    raise exception 'Bloque no disponible.';
  end if;
  select expected_headers into strict expected from eva_sync.sync_sources where source=b.source;
  if csv_headers is null or not (csv_headers @> expected)
    or not (csv_headers <@ (expected || case when b.source='salesDetails' then array['rate'] else array[]::text[] end))
    or cardinality(csv_headers)<>(select count(distinct h) from unnest(csv_headers) h) then
    raise exception 'El CSV vacío no tiene los encabezados de la fuente.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||b.source,0));
  if exists (
    select 1 from eva_sync.sync_runs r join eva_sync.sync_jobs sj
      on sj.id=r.job_id and sj.company_id=r.company_id
    where r.company_id=target_company and r.source=b.source and sj.mode='historical'
      and sj.date_from=b.date_from and sj.date_to=b.date_to
      and (r.status='running' or (r.status='validated' and r.expected_rows>0))
  ) then raise exception 'Ya existe una captura para verificar en ese bloque.'; end if;
  if exists(select 1 from eva_compact.import_blocks ib where ib.company_id=target_company
    and ib.source=b.source and ib.date_from<=b.date_to and ib.date_to>=b.date_from) then
    raise exception 'Existe un bloque compacto confirmado en ese período.';
  end if;
  manifest:=encode(sha256(convert_to(to_jsonb(csv_headers)::text,'UTF8')),'hex');
  insert into eva_sync.sync_jobs(company_id,source,mode,status,date_from,date_to)
    values(target_company,b.source,'historical','succeeded',b.date_from,b.date_to) returning id into source_job;
  insert into eva_sync.sync_runs(company_id,job_id,source,status,expected_rows,received_rows,stage_manifest,started_at,finished_at)
    values(target_company,source_job,b.source,'validated',0,0,manifest,now(),now()) returning id into run;
  insert into eva_compact.import_blocks(company_id,source,date_from,date_to,manifest_sha256,row_count)
    values(target_company,b.source,b.date_from,b.date_to,manifest,0);
  outcome:=jsonb_build_object('rows',0,'matched',0,'empty_window',true,'provisional',true);
  update eva_compact.historical_blocks set state='confirmed',run_id=run,result=outcome
    where id=b.id;
  return outcome;
end $$;

revoke all on function public.ev_compact_history_queue(uuid,date,date),
  public.ev_compact_history_empty(uuid,bigint,text[]) from public,anon,authenticated;
grant execute on function public.ev_compact_history_queue(uuid,date,date),
  public.ev_compact_history_empty(uuid,bigint,text[]) to authenticated;

alter function public.ev_compact_history_confirm(uuid,bigint,uuid) set statement_timeout to '55s';
notify pgrst, 'reload schema';

commit;
