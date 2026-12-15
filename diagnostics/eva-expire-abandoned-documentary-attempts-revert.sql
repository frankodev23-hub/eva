begin;
set local lock_timeout = '2s';
create or replace function public.eva_open_cert_claim(c uuid,h uuid)
returns uuid language plpgsql security definer set search_path='' set lock_timeout='1s' as $$
declare claimed uuid;
begin
 perform public.ev_stage_authorize(c);
 if not private.eva_open_cert_lease(c,h) then return null; end if;
 insert into private.eva_open_cert_schedule(company_id) values(c) on conflict do nothing;
 update private.eva_open_cert_schedule set last_attempt=clock_timestamp(),forced=false
  where company_id=c and (forced or last_attempt is null or last_attempt<=now()-interval '60 minutes');
 if not found then return null; end if;
 insert into private.eva_open_cert_attempts(company_id,holder) values(c,h) returning id into claimed;
 return claimed;
end $$;
notify pgrst,'reload schema';
commit;
