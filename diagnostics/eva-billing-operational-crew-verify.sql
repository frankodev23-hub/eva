do $verify$
begin
  if not has_function_privilege('authenticated','public.eva_billing_driver_options(uuid)','execute')
    or has_function_privilege('anon','public.eva_billing_driver_options(uuid)','execute')
    or has_function_privilege('authenticated','private.eva_billing_route_documents_exist(uuid,jsonb)','execute')
  then raise exception 'Unexpected billing roster grants'; end if;
  if strpos(pg_get_functiondef('private.eva_sync_route_publication()'::regprocedure),
     'private.eva_dispatch_scope(c,jsonb_build_array(prior,revised))')=0
    or strpos(pg_get_functiondef('private.eva_sync_route_publication()'::regprocedure),
     'private.eva_billing_route_documents_exist(c,revised)')=0
  then raise exception 'Missing publication scope or exact document verification'; end if;
end
$verify$;
