\set ON_ERROR_STOP on
begin read only;
do $$
begin
  if not exists(select from pg_trigger where tgname='eva_sync_route_publication'
      and tgrelid='public.billing_route_folders'::regclass and tgenabled='O')
    or not exists(select from pg_trigger where tgname='eva_protect_route_dispatch'
      and tgrelid='private.eva_route_dispatch'::regclass and tgenabled='O')
    or has_function_privilege('authenticated','private.eva_sync_route_publication()','EXECUTE')
    or has_function_privilege('authenticated','private.eva_protect_route_dispatch()','EXECUTE')
  then raise exception 'Controles de publicación incompletos'; end if;
end $$;
commit;
