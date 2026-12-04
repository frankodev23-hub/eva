begin;

create table private.eva_netsuite_sync_schedule (
  company_id uuid primary key references public.companies(id) on delete cascade,
  worker_id uuid not null,
  lease_id uuid not null,
  started_at timestamptz not null,
  leased_until timestamptz not null,
  completed_at timestamptz
);

create function public.claim_eva_netsuite_sync(target_company uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  claimed uuid;
  attempt_time timestamptz := now();
begin
  if not private.can_sync_eva_netsuite(target_company) then
    raise exception using errcode='42501', message='Sin acceso a sincronizar NetSuite.';
  end if;
  insert into private.eva_netsuite_sync_schedule as schedule
    (company_id, worker_id, lease_id, started_at, leased_until)
  values (target_company, auth.uid(), gen_random_uuid(), attempt_time, attempt_time + interval '15 minutes')
  on conflict (company_id) do update
    set worker_id=excluded.worker_id, lease_id=excluded.lease_id,
        started_at=excluded.started_at, leased_until=excluded.leased_until
    where schedule.leased_until<=attempt_time
      and schedule.started_at<=attempt_time - interval '5 minutes'
  returning lease_id into claimed;
  return claimed;
end
$$;

create function public.release_eva_netsuite_sync(target_company uuid, lease uuid, succeeded boolean)
returns void language sql security definer set search_path='' as $$
  update private.eva_netsuite_sync_schedule
  set leased_until=now(),
      completed_at=case when succeeded then now() else completed_at end
  where company_id=target_company and worker_id=auth.uid() and lease_id=lease;
$$;

revoke all on function public.claim_eva_netsuite_sync(uuid), public.release_eva_netsuite_sync(uuid,uuid,boolean)
  from public,anon,authenticated;
grant execute on function public.claim_eva_netsuite_sync(uuid), public.release_eva_netsuite_sync(uuid,uuid,boolean)
  to authenticated;

create function public.last_eva_netsuite_sync(target_company uuid)
returns timestamptz language sql stable security definer set search_path='' as $$
  select s.completed_at from private.eva_netsuite_sync_schedule s
  where s.company_id=target_company and private.can_sync_eva_netsuite(target_company)
$$;
revoke all on function public.last_eva_netsuite_sync(uuid) from public,anon,authenticated;
grant execute on function public.last_eva_netsuite_sync(uuid) to authenticated;

commit;
