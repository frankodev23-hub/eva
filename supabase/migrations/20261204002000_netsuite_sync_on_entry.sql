begin;

create function public.claim_eva_netsuite_sync(target_company uuid, on_entry boolean)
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
      and (on_entry is true or schedule.started_at<=attempt_time - interval '5 minutes')
  returning lease_id into claimed;
  return claimed;
end
$$;

revoke all on function public.claim_eva_netsuite_sync(uuid,boolean) from public,anon,authenticated;
grant execute on function public.claim_eva_netsuite_sync(uuid,boolean) to authenticated;

create or replace function public.claim_eva_netsuite_sync(target_company uuid)
returns uuid language sql security definer set search_path='' as $$
  select public.claim_eva_netsuite_sync(target_company,false)
$$;

commit;
