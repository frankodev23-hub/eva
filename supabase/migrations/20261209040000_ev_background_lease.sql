begin;
-- Separate lease API: legacy/manual callers retain their original 15-minute contract.
create or replace function public.ev_background_lease(target_company uuid, holder uuid, renew_only boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 perform public.ev_stage_authorize(target_company);
 if holder is null or renew_only is null then raise exception 'Lease inválido'; end if;
 if renew_only then
  update eva_sync.scheduler_pilot set expires_at=clock_timestamp()+interval '3 minutes'
  where company_id=target_company and lease_id=holder and expires_at>clock_timestamp();
 else
  insert into eva_sync.scheduler_pilot as l(company_id,lease_id,expires_at)
  values(target_company,holder,clock_timestamp()+interval '3 minutes')
  on conflict(company_id) do update set lease_id=excluded.lease_id,expires_at=excluded.expires_at
  where l.expires_at<clock_timestamp();
 end if;
 get diagnostics n=row_count;
 return n=1;
end $$;
revoke all on function public.ev_background_lease(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.ev_background_lease(uuid,uuid,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
