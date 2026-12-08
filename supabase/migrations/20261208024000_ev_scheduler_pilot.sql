begin;
create table eva_sync.scheduler_pilot (
 company_id uuid primary key references public.companies(id),
 lease_id uuid not null, expires_at timestamptz not null
);
alter table eva_sync.scheduler_pilot enable row level security;
revoke all on eva_sync.scheduler_pilot from public,anon,authenticated;
create function public.ev_scheduler_lease(target_company uuid, holder uuid, release_lease boolean default false) returns boolean
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 perform public.ev_stage_authorize(target_company);
 if holder is null or release_lease is null then raise exception 'Lease inválido'; end if;
 if release_lease then
  delete from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder;
 else
  insert into eva_sync.scheduler_pilot as l values(target_company,holder,clock_timestamp()+interval '15 minutes')
  on conflict(company_id) do update set lease_id=excluded.lease_id,expires_at=excluded.expires_at
  where l.lease_id=holder or l.expires_at<clock_timestamp();
 end if;
 get diagnostics n=row_count;
 return n=1;
end $$;
revoke all on function public.ev_scheduler_lease(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.ev_scheduler_lease(uuid,uuid,boolean) to authenticated;
commit;
