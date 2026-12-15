begin;
set local lock_timeout = '2s';

-- Keep the current window and permissions. The legacy worker also benefits
-- because it has to request a window before downloading report 2875.
create or replace function public.eva_sales_live_window(target_company uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.ev_stage_authorize(target_company);
  if eva_compact.capacity()->>'state' = 'stop' then
    raise exception 'Capacity stop';
  end if;
  return eva_compact.sales_minute_plan(target_company,clock_timestamp());
end
$$;

create function public.eva_sync_operations_status(c uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.eva_admin_can_view_sync(c),false) then
    raise insufficient_privilege;
  end if;
  return jsonb_build_object(
    'capacity',eva_compact.capacity(),
    'commercial',public.eva_sales_live_status(c)
  );
end
$$;

revoke all on function public.eva_sync_operations_status(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.eva_sync_operations_status(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
