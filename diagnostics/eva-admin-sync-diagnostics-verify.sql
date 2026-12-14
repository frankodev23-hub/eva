begin read only;
do $$
begin
  if has_function_privilege('authenticated','public.eva_capture_status(uuid)','execute')
     or has_function_privilege('authenticated','public.eva_sync_publication_status(uuid)','execute')
     or has_function_privilege('authenticated','public.last_eva_netsuite_sync(uuid)','execute')
     or has_function_privilege('anon','public.eva_admin_capture_status(uuid)','execute')
     or not has_function_privilege('authenticated','public.eva_admin_capture_status(uuid)','execute') then
    raise exception 'Permisos de diagnóstico incorrectos';
  end if;
  if exists(select from public.eva_admin_capture_status('00000000-0000-4000-8000-000000000000'))
     or public.eva_admin_last_manual_sync('00000000-0000-4000-8000-000000000000') is not null then
    raise exception 'Diagnóstico disponible sin pertenencia autorizada';
  end if;
end $$;
rollback;
