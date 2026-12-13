\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
do $$
declare entry record;
begin
  if exists(select from private.eva_route_activity) or exists(select from private.eva_route_dispatch) then
    raise exception 'Hay rutas o actividades operativas. Conserva los datos y prepara una reversión coordinada.';
  end if;
  for entry in select definition from private.eva_driver_operations_rollback loop
    execute entry.definition;
  end loop;
end $$;
grant execute on function public.record_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text) to authenticated;
drop trigger eva_audit_delivery on public.driver_delivery_results;
drop trigger eva_guard_delivery on public.driver_delivery_results;
drop function public.eva_driver_event(uuid,date,text,text,text,text,timestamptz,uuid),
  public.eva_driver_activity(uuid,date),public.eva_dispatch_assign(uuid,date,text,uuid,uuid),
  public.eva_dispatch_candidates(uuid,date),private.eva_audit_delivery(),private.eva_guard_delivery(),
  private.eva_driver_route_matches(uuid,date,text,text,text,uuid),
  private.eva_driver_notice_allowed(uuid,uuid,text,boolean),private.eva_driver_followup_recipients(uuid,text),
  private.eva_dispatch_scope(uuid,jsonb),private.eva_dispatch_member(uuid,uuid);
drop table private.eva_route_dispatch,private.eva_route_activity,private.eva_driver_operations_rollback;
commit;
