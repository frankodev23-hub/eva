\set ON_ERROR_STOP on
begin read only;
do $$
begin
  if (select count(*) from private.eva_delivery_operating_card_rollback) <> 1
    or not has_function_privilege('authenticated','public.eva_driver_stop_card(uuid,date,text,text)','EXECUTE')
    or has_function_privilege('anon','public.eva_driver_stop_card(uuid,date,text,text)','EXECUTE')
    or not has_function_privilege('authenticated','public.eva_seller_delivery_progress(uuid,date)','EXECUTE')
    or has_function_privilege('anon','public.eva_seller_delivery_progress(uuid,date)','EXECUTE')
  then raise exception 'Permisos o reversión de la ficha operativa inesperados'; end if;
end $$;
commit;
