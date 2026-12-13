\set ON_ERROR_STOP on
begin read only;
do $$
begin
  if (select count(*) from private.eva_driver_operations_rollback) <> 14
    or not has_function_privilege('authenticated','public.eva_dispatch_assign(uuid,date,text,uuid,uuid)','execute')
    or has_function_privilege('anon','public.eva_dispatch_assign(uuid,date,text,uuid,uuid)','execute')
    or has_function_privilege('authenticated','public.record_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text)','execute')
    or has_table_privilege('authenticated','private.eva_route_activity','select')
    or (select count(*) from pg_trigger where tgrelid='public.driver_delivery_results'::regclass
      and tgname in ('eva_guard_delivery','eva_audit_delivery') and tgenabled in ('O','A')) <> 2
  then raise exception 'La instalación de operaciones de conductor no coincide con el contrato'; end if;
end $$;
commit;
