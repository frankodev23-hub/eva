\set ON_ERROR_STOP on
begin read only;
do $$
begin
  if not exists(select from pg_trigger where tgrelid='public.billing_route_folders'::regclass
      and tgname='eva_sync_route_publication' and tgenabled='O' and (tgtype & 4)=4)
    or not exists(select from pg_trigger where tgrelid='public.driver_route_assignments'::regclass
      and tgname='eva_attach_pending_routes' and tgenabled='O')
    or has_function_privilege('anon','public.eva_route_notices(uuid)','EXECUTE')
    or has_function_privilege('authenticated','private.eva_queue_route_notice(uuid,uuid,date,jsonb,text)','EXECUTE')
    or has_table_privilege('authenticated','private.eva_route_notices','SELECT')
    or has_table_privilege('authenticated','private.eva_sales_rep_contacts','SELECT')
    or not has_function_privilege('authenticated','public.eva_capture_status(uuid)','EXECUTE') then
    raise exception 'Asignaciones, avisos o permisos incompletos.';
  end if;
end $$;
commit;
