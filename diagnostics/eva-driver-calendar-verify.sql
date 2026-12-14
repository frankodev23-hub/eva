\set ON_ERROR_STOP on
begin read only;
do $$
begin
  if (select count(*) from private.eva_driver_calendar_rollback) <> 2
    or not has_function_privilege('authenticated','public.driver_route_day(uuid,date)','EXECUTE')
    or not has_function_privilege('authenticated','public.driver_route_dates(uuid,date,date)','EXECUTE')
    or has_function_privilege('authenticated','private.eva_driver_future_sheets(uuid,date,date)','EXECUTE')
    or has_function_privilege('anon','public.driver_route_day(uuid,date)','EXECUTE')
    or strpos(pg_get_functiondef('public.driver_delivery_stops(uuid,date)'::regprocedure),
      'target_day <= (now() at time zone ''America/New_York'')::date')=0 then
    raise exception 'Permisos o límites de actividad inesperados';
  end if;
end $$;
commit;
