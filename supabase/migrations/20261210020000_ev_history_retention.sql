begin;
create or replace function public.ev_compact_history_queue_range(target_company uuid, window_from date, window_to date)
returns table(plan_id uuid, date_from date, date_to date, pending_days bigint)
language plpgsql security definer set search_path='' as $$
declare job uuid; gap daterange;
begin
  perform public.ev_stage_authorize(target_company);
  if window_from < date '2025-01-01' or window_from is null or window_to is null or window_to-window_from not between 0 and 36525
      or window_to >= (clock_timestamp() at time zone 'America/New_York')::date then
    raise exception 'Indica un período válido de días cerrados.';
  end if;

  perform pg_advisory_xact_lock(816203001);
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
    where j.company_id=target_company and b.date_from<=window_to and b.date_to>=window_from
    group by j.id,j.date_from,j.date_to order by j.date_from;
end $$;


create or replace function public.ev_compact_history_control_range(target_company uuid, target_plan uuid, window_from date, window_to date, should_pause boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j eva_compact.historical_jobs;
begin
  perform public.ev_stage_authorize(target_company);
  if window_from < date '2025-01-01' or window_from is null or window_to is null or window_to < window_from then raise exception 'Rango inválido.'; end if;
  perform pg_advisory_xact_lock(816203001);
  select * into strict j from eva_compact.historical_jobs where company_id=target_company and id=target_plan;
  if should_pause is not null then j.paused:=eva_compact.pause_history(j.id,should_pause); end if;
  return jsonb_build_object('paused',j.paused,'capacity',eva_compact.capacity(),'next',(
    select to_jsonb(b)||jsonb_build_object('staged_run',(
      select r.id from eva_sync.sync_runs r join eva_sync.sync_jobs sj
        on sj.company_id=r.company_id and sj.id=r.job_id
      where r.company_id=target_company and r.source=b.source and r.status='validated'
        and sj.mode='historical' and sj.date_from=b.date_from and sj.date_to=b.date_to
        and r.stage_manifest is not null and r.expected_rows>0 and r.expected_rows=r.received_rows
        and exists(select 1 from eva_sync.staging_rows x where x.company_id=r.company_id and x.run_id=r.id)
      order by r.started_at desc,r.id desc limit 1
    ), 'finish_run',(
      select r.id from eva_sync.sync_runs r join eva_sync.sync_jobs sj on sj.company_id=r.company_id and sj.id=r.job_id
      where r.company_id=target_company and r.source=b.source and r.status='running' and sj.mode='historical'
        and sj.date_from=b.date_from and sj.date_to=b.date_to and r.stage_manifest is not null
        and r.expected_rows>0 and r.expected_rows=r.received_rows
        and exists(select 1 from eva_sync.staging_rows x where x.company_id=r.company_id and x.run_id=r.id)
      order by r.started_at desc,r.id desc limit 1
    )) from (select hb.id as block_id,hb.source,hb.date_from,hb.date_to from eva_compact.historical_blocks hb where hb.job_id=j.id and not j.paused and hb.state='pending' and hb.date_from>=window_from and hb.date_to<=window_to order by hb.date_from,hb.source,hb.date_to,hb.id limit 1) b
  ),'progress',(
    select jsonb_agg(to_jsonb(p) order by p.source) from eva_compact.historical_progress p where p.job_id=j.id
  ));
end $$;


-- Prevent historical publication by older clients as well.
create function eva_compact.enforce_retention() returns trigger language plpgsql set search_path='' as $$
begin
 if new.date_from < date '2025-01-01' then raise exception 'Historical retention: before 2025'; end if;
 return new;
end $$;
create trigger ev_retention_import before insert on eva_compact.import_blocks for each row execute function eva_compact.enforce_retention();
create trigger ev_retention_queue before insert on eva_compact.historical_blocks for each row execute function eva_compact.enforce_retention();
notify pgrst, 'reload schema';
commit;
