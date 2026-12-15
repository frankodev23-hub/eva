begin;
set local lock_timeout = '2s';

create or replace function public.eva_open_cert_claim(c uuid,h uuid)
returns uuid language plpgsql security definer set search_path='' set lock_timeout='1s' as $$
declare claimed uuid;
begin
  perform public.ev_stage_authorize(c);
  perform 1 from eva_sync.scheduler_pilot
    where company_id=c and lease_id=h and expires_at>clock_timestamp() for update;
  if not found then return null; end if;

  -- A fresh holder can close only old, unbound attempts from a different holder.
  -- Do not change the schedule or evidence of an already bound publication.
  with expired as (
    select a.id from private.eva_open_cert_attempts a
    where a.company_id=c and a.holder<>h and a.run_id is null
      and a.published_at is null and a.finished_at is null
      and a.started_at<clock_timestamp()-interval '12 minutes'
    order by a.started_at asc limit 20 for update skip locked
  )
  update private.eva_open_cert_attempts a
    set finished_at=clock_timestamp(),reasons=array['capture_rejected'],
        evidence=coalesce(a.evidence,jsonb_build_object('diagnostic',jsonb_build_object(
          'message','Intento documental vencido sin publicación vinculada',
          'code','expired_unbound_attempt')))
  from expired e where (a.company_id,a.id)=(c,e.id);

  insert into private.eva_open_cert_schedule(company_id) values(c) on conflict do nothing;
  update private.eva_open_cert_schedule set last_attempt=clock_timestamp(),forced=false
    where company_id=c and (forced or last_attempt is null or last_attempt<=now()-interval '60 minutes');
  if not found then return null; end if;
  insert into private.eva_open_cert_attempts(company_id,holder) values(c,h) returning id into claimed;
  return claimed;
end $$;

notify pgrst,'reload schema';
commit;
