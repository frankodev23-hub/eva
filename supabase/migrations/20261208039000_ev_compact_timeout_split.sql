begin;

create or replace function public.ev_compact_history_split(target_company uuid, target_block bigint)
returns void language plpgsql security definer set search_path='' as $$
declare parent eva_compact.historical_blocks;
begin
  perform public.ev_stage_authorize(target_company);
  perform pg_advisory_xact_lock(816203001);
  select b.* into strict parent
    from eva_compact.historical_blocks b join eva_compact.historical_jobs j on j.id=b.job_id
    where j.company_id=target_company and b.id=target_block;
  perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||parent.source,0));

  perform eva_compact.split_history_block(target_block);

  -- Supersede only staging for the exact parent window. Its children can
  -- start independently, and the regular retention policy can purge staging.
  with superseded as (
    update eva_sync.sync_runs r set status='cancelled',finished_at=now()
    from eva_sync.sync_jobs j
    where r.company_id=target_company and r.source=parent.source
      and r.status in ('running','validated')
      and j.company_id=r.company_id and j.id=r.job_id and j.mode='historical'
      and j.date_from=parent.date_from and j.date_to=parent.date_to
    returning r.job_id
  )
  update eva_sync.sync_jobs j set status='cancelled'
    where j.company_id=target_company and j.id in (select job_id from superseded);
end $$;

commit;
