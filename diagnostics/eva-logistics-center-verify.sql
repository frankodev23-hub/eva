\set ON_ERROR_STOP on
begin read only;
do $$
begin
  if (select count(*) from private.eva_logistics_rollback)<>5
    or not has_function_privilege('authenticated','public.eva_logistics_routes(uuid,date)','execute')
    or has_function_privilege('anon','public.eva_logistics_receipt(uuid,date,text,text)','execute')
    or has_function_privilege('anon','public.eva_save_logistics_resource(uuid,uuid,text,text,text,boolean,text,uuid,uuid)','execute')
    or not exists (select from pg_index where indexrelid='public.eva_driver_resource_one_link'::regclass and indisvalid)
    or not exists (select from pg_constraint where conname='eva_dispatch_resource_fk' and convalidated)
  then raise exception 'La instalación del centro logístico no coincide con el contrato'; end if;
end $$;
commit;
