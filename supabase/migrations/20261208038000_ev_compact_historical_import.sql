begin;

create function public.ev_compact_history_plan(target_company uuid, date_from date, date_to date)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  perform public.ev_stage_authorize(target_company);
  if date_to >= (clock_timestamp() at time zone 'America/New_York')::date then
    raise exception 'El histórico requiere días cerrados.';
  end if;
  return eva_compact.plan_history(target_company,date_from,date_to,7);
end $$;

create function public.ev_compact_history_control(target_company uuid, target_plan uuid, should_pause boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j eva_compact.historical_jobs;
begin
  perform public.ev_stage_authorize(target_company);
  select * into strict j from eva_compact.historical_jobs where company_id=target_company and id=target_plan;
  if should_pause is not null then j.paused:=eva_compact.pause_history(j.id,should_pause); end if;
  return jsonb_build_object('paused',j.paused,'capacity',eva_compact.capacity(),'next',(
    select to_jsonb(b)||jsonb_build_object('staged_run',(
      select r.id from eva_sync.sync_runs r join eva_sync.sync_jobs sj
        on sj.company_id=r.company_id and sj.id=r.job_id
      where r.company_id=target_company and r.source=b.source and r.status='validated'
        and sj.mode='historical' and sj.date_from=b.date_from and sj.date_to=b.date_to
        and r.expected_rows>0 and r.expected_rows=r.received_rows
        and exists(select 1 from eva_sync.staging_rows x where x.company_id=r.company_id and x.run_id=r.id)
      order by r.started_at desc,r.id desc limit 1
    )) from eva_compact.next_history_block(j.id) b
  ),'progress',(
    select jsonb_agg(to_jsonb(p) order by p.source) from eva_compact.historical_progress p where p.job_id=j.id
  ));
end $$;

create function public.ev_compact_history_split(target_company uuid, target_block bigint)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform public.ev_stage_authorize(target_company);
  perform 1 from eva_compact.historical_blocks b join eva_compact.historical_jobs j on j.id=b.job_id
    where j.company_id=target_company and b.id=target_block;
  if not found then raise exception 'Bloque no disponible.'; end if;
  perform eva_compact.split_history_block(target_block);
end $$;

create function public.ev_stage_begin_history(target_company uuid,target_source text,target_block bigint,
  window_from date,window_to date,total_rows integer,manifest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b eva_compact.historical_blocks; j eva_compact.historical_jobs;
  prior eva_sync.sync_runs; job uuid; run uuid;
begin
  perform public.ev_stage_authorize(target_company);
  if total_rows is null or total_rows not between 1 and 30000 or manifest is null or manifest !~ '^[0-9a-f]{64}$' then
    raise exception 'Captura histórica inválida.';
  end if;
  perform pg_advisory_xact_lock(816203001);
  select hb.* into strict b from eva_compact.historical_blocks hb join eva_compact.historical_jobs hj on hj.id=hb.job_id
    where hj.company_id=target_company and hb.id=target_block and hb.source=target_source
      and hb.date_from=window_from and hb.date_to=window_to for update of hb;
  select * into strict j from eva_compact.historical_jobs where id=b.job_id for update;
  if b.state='confirmed' then
    return jsonb_build_object('run_id',b.run_id,'confirmed',b.result);
  end if;
  if j.paused or b.state<>'pending' or eva_compact.capacity()->>'state'='stop' then
    raise exception 'Bloque pausado, dividido o limitado por capacidad.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||target_source,0));
  select r.* into prior from eva_sync.sync_runs r join eva_sync.sync_jobs sj
    on sj.company_id=r.company_id and sj.id=r.job_id
  where r.company_id=target_company and r.source=target_source and r.status in ('running','validated')
    and sj.mode='historical' and sj.date_from=window_from and sj.date_to=window_to
    and r.stage_manifest=manifest and r.expected_rows=total_rows
  order by r.started_at desc limit 1;
  if found then return jsonb_build_object('run_id',prior.id); end if;
  select * into prior from eva_sync.sync_runs
    where company_id=target_company and source=target_source and status='running' for update;
  if found then
    if not exists(select 1 from eva_sync.sync_jobs sj where sj.company_id=target_company and sj.id=prior.job_id
      and sj.mode='historical' and sj.date_from=window_from and sj.date_to=window_to) then
      raise exception 'Hay otra captura activa de esta fuente.';
    end if;
    -- A refreshed CSV may differ after an interrupted upload. Keep the old run for audit.
    update eva_sync.sync_runs set status='cancelled',finished_at=now()
      where company_id=target_company and id=prior.id;
    update eva_sync.sync_jobs set status='cancelled' where company_id=target_company and id=prior.job_id;
  end if;
  insert into eva_sync.sync_jobs(company_id,source,mode,status,date_from,date_to)
    values(target_company,target_source,'historical','running',window_from,window_to) returning id into job;
  insert into eva_sync.sync_runs(company_id,job_id,source,expected_rows,received_rows,stage_manifest)
    values(target_company,job,target_source,total_rows,0,manifest) returning id into run;
  return jsonb_build_object('run_id',run);
end $$;

create function public.ev_compact_history_confirm(target_company uuid,target_block bigint,target_run uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b eva_compact.historical_blocks; result jsonb;
begin
  perform public.ev_stage_authorize(target_company);
  perform pg_advisory_xact_lock(816203001);
  select hb.* into strict b from eva_compact.historical_blocks hb join eva_compact.historical_jobs hj on hj.id=hb.job_id
    where hj.company_id=target_company and hb.id=target_block for update of hb;
  if b.state='confirmed' and b.run_id=target_run then return b.result; end if;
  perform 1 from eva_sync.sync_runs r join eva_sync.sync_jobs j on j.company_id=r.company_id and j.id=r.job_id
    where r.company_id=target_company and r.id=target_run and r.source=b.source and r.status='validated'
      and j.mode='historical' and j.date_from=b.date_from and j.date_to=b.date_to;
  if not found then raise exception 'La captura no corresponde a este bloque histórico.'; end if;

  result:=eva_compact.confirm_history_block(b.id,target_run);
  -- The permanent block, manifest, run, batch digests and counts remain for audit.
  delete from eva_sync.staging_rows where company_id=target_company and run_id=target_run;
  return result;
end $$;

revoke all on function public.ev_compact_history_plan(uuid,date,date),
  public.ev_compact_history_control(uuid,uuid,boolean), public.ev_compact_history_split(uuid,bigint),
  public.ev_stage_begin_history(uuid,text,bigint,date,date,integer,text),
  public.ev_compact_history_confirm(uuid,bigint,uuid) from public,anon,authenticated;
grant execute on function public.ev_compact_history_plan(uuid,date,date),
  public.ev_compact_history_control(uuid,uuid,boolean), public.ev_compact_history_split(uuid,bigint),
  public.ev_stage_begin_history(uuid,text,bigint,date,date,integer,text),
  public.ev_compact_history_confirm(uuid,bigint,uuid) to authenticated;

-- Keep incremental ingestion from cancelling or reusing historical staging.
create or replace function public.ev_stage_begin_window(target_company uuid,target_source text,target_mode text,total_rows integer,manifest text, window_from date, window_to date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s eva_sync.sync_sources%rowtype; r uuid; j uuid; prior eva_sync.sync_runs%rowtype;
begin
 perform public.ev_stage_authorize(target_company);
 select * into strict s from eva_sync.sync_sources where source=target_source;
 if (case when s.snapshot then target_mode is distinct from 'all' or window_from is not null or window_to is not null else target_mode is distinct from 'modified' or window_from is null or window_to is distinct from window_from or window_to > (clock_timestamp() at time zone 'America/New_York')::date end) or total_rows is null or total_rows not between (case when s.snapshot then 1 else 0 end) and 30000 or manifest is null or manifest !~ '^[0-9a-f]{64}$' then raise exception 'Solicitud inválida'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||target_source,0));
 select * into prior from eva_sync.sync_runs where company_id=target_company and source=target_source and status='running';
 if found then
  if exists(select 1 from eva_sync.sync_jobs where company_id=target_company and id=prior.job_id and mode='historical') then
    raise exception 'La fuente tiene una captura histórica en curso.';
  end if;
  -- New capture gets a new run, including identical content.
  -- Preserve interrupted data for audit; never publish it.
  update eva_sync.sync_runs set status='cancelled',finished_at=now() where company_id=target_company and id=prior.id;
  update eva_sync.sync_jobs set status='cancelled' where company_id=target_company and id=prior.job_id;
 end if;
 insert into eva_sync.sync_jobs(company_id,source,mode,status,date_from,date_to) values(target_company,target_source,target_mode,'running',window_from,window_to) returning id into j;
 insert into eva_sync.sync_runs(company_id,job_id,source,expected_rows,received_rows,stage_manifest) values(target_company,j,target_source,total_rows,0,manifest) returning id into r;
 return jsonb_build_object('run_id',r);
end $$;
revoke all on function public.ev_stage_begin_window(uuid,text,text,integer,text,date,date) from public,anon,authenticated;
grant execute on function public.ev_stage_begin_window(uuid,text,text,integer,text,date,date) to authenticated;

create or replace function public.ev_stage_begin(target_company uuid,target_source text,target_mode text,total_rows integer,manifest text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s eva_sync.sync_sources%rowtype; r uuid; j uuid; prior eva_sync.sync_runs%rowtype;
begin
 perform public.ev_stage_authorize(target_company);
 select * into strict s from eva_sync.sync_sources where source=target_source;
 if target_mode is distinct from (case when s.snapshot then 'all' else 'today' end) or total_rows is null or total_rows not between 1 and 30000 or manifest is null or manifest !~ '^[0-9a-f]{64}$' then raise exception 'Solicitud inválida'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||target_source,0));
 select * into prior from eva_sync.sync_runs where company_id=target_company and source=target_source and status='running';
 if found then
  if exists(select 1 from eva_sync.sync_jobs where company_id=target_company and id=prior.job_id and mode='historical') then
    raise exception 'La fuente tiene una captura histórica en curso.';
  end if;
  if prior.stage_manifest=manifest and prior.expected_rows=total_rows then return jsonb_build_object('run_id',prior.id); end if;
  -- Preserve interrupted data for audit; never publish it.
  update eva_sync.sync_runs set status='cancelled',finished_at=now() where company_id=target_company and id=prior.id;
  update eva_sync.sync_jobs set status='cancelled' where company_id=target_company and id=prior.job_id;
 end if;
 select id into r from eva_sync.sync_runs where company_id=target_company and source=target_source and status='validated' and stage_manifest=manifest and expected_rows=total_rows
   and exists(select 1 from eva_sync.sync_jobs j0 where j0.company_id=target_company and j0.id=sync_runs.job_id and j0.mode=target_mode) order by started_at desc limit 1;
 if found then return jsonb_build_object('run_id',r); end if;
 insert into eva_sync.sync_jobs(company_id,source,mode,status) values(target_company,target_source,target_mode,'running') returning id into j;
 insert into eva_sync.sync_runs(company_id,job_id,source,expected_rows,received_rows,stage_manifest) values(target_company,j,target_source,total_rows,0,manifest) returning id into r;
 return jsonb_build_object('run_id',r);
end $$;

commit;
