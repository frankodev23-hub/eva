begin;
-- Narrow index for exact staging counts; retains original primary key and all checks.
create index if not exists ev_staging_run_batch_idx on eva_sync.staging_rows(company_id,run_id,batch_no);
create or replace function public.ev_compact_history_control_range(target_company uuid, target_plan uuid, window_from date, window_to date, should_pause boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j eva_compact.historical_jobs;
begin
  perform public.ev_stage_authorize(target_company);
  if window_from is null or window_to is null or window_to < window_from then raise exception 'Rango inválido.'; end if;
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
    )) from (select hb.id as block_id,hb.source,hb.date_from,hb.date_to from eva_compact.historical_blocks hb where hb.job_id=j.id and not j.paused and hb.state='pending' and hb.date_from<=window_to and hb.date_to>=window_from order by hb.date_from,hb.source,hb.date_to,hb.id limit 1) b
  ),'progress',(
    select jsonb_agg(to_jsonb(p) order by p.source) from eva_compact.historical_progress p where p.job_id=j.id
  ));
end $$;

notify pgrst, 'reload schema';
commit;
