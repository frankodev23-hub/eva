\set ON_ERROR_STOP on
begin read only;
do $$
begin
  if (select count(*) from private.eva_route_access_rollback)<>4
    or not exists(select from pg_trigger where tgname='eva_record_route_cancellation'
      and tgrelid='private.eva_route_dispatch'::regclass and tgenabled='O')
    or not exists(select from pg_trigger where tgname='eva_protect_delivery_correction'
      and tgrelid='public.driver_delivery_results'::regclass and tgenabled='O')
    or has_table_privilege('authenticated','private.eva_route_cancellations','SELECT')
    or has_function_privilege('anon','public.eva_correct_delivery(uuid,date,text,text,text,text,text,uuid)','EXECUTE')
    or has_function_privilege('anon','public.eva_driver_stop_card(uuid,date,text,text)','EXECUTE')
    or has_function_privilege('anon','public.eva_seller_delivery_day(uuid,date)','EXECUTE')
  then raise exception 'Protecciones de rutas o permisos inesperados'; end if;
end $$;
commit;
