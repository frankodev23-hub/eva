\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
do $$
declare entry record;
begin
  if exists(select from public.route_catalog where display_name is not null or not resource_active or plate is not null or usual_driver_id is not null)
  then raise exception 'Hay datos logísticos nuevos. Conserva el catálogo y prepara una reversión compatible con los datos.'; end if;
  for entry in select definition from private.eva_logistics_rollback loop
    execute entry.definition;
  end loop;
end $$;
drop function public.eva_logistics_receipt(uuid,date,text,text),public.eva_logistics_stops(uuid,date,text),
  public.eva_logistics_stop_activity(uuid,date,text),public.eva_logistics_routes(uuid,date),
  public.eva_save_logistics_resource(uuid,uuid,text,text,text,boolean,text,uuid,uuid),
  public.eva_logistics_catalog(uuid),public.eva_logistics_picker(uuid),
  public.eva_sync_publication_status(uuid),public.eva_notification_metadata(uuid,uuid[]);
drop function private.eva_driver_link_enabled(uuid,uuid,text),private.eva_logistics_location(uuid,text);
alter table private.eva_route_dispatch drop column resource_id,drop column driver_label;
alter table public.driver_route_assignments drop column resource_id;
alter table public.route_catalog drop column usual_driver_id,drop column resource_id,
  drop column display_name,drop column resource_active,drop column plate;
drop table private.eva_logistics_rollback;
commit;
