\set ON_ERROR_STOP on
begin read only;
do $$
begin
  if (select count(*) from private.eva_billing_synced_rollback) <> 4
    or not has_function_privilege('authenticated','public.read_eva_billing_documents(uuid,date,date)','execute')
    or has_function_privilege('anon','public.read_eva_billing_documents(uuid,date,date)','execute')
    or has_function_privilege('authenticated','private.eva_billing_synced_invoice(uuid,text,jsonb,date)','execute')
    or strpos(pg_get_functiondef('public.eva_validate_route_export(uuid,jsonb)'::regprocedure),
      'private.eva_billing_synced_invoice')=0
  then raise exception 'La corrección de Facturación no coincide con el contrato'; end if;
end $$;
commit;
