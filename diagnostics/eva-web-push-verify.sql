\set ON_ERROR_STOP on
begin read only;
do $$
begin
  if (select count(*) from pg_trigger where tgname in ('eva_push_queue_route','eva_push_queue_followup') and tgenabled='O')<>2
    or has_table_privilege('authenticated','private.eva_push_devices','SELECT')
    or has_table_privilege('anon','private.eva_push_jobs','SELECT')
    or has_function_privilege('anon','public.eva_push_register(text,text,text)','EXECUTE')
    or not has_function_privilege('authenticated','public.eva_push_test(text)','EXECUTE') then
    raise exception 'Configuración de cola o permisos Web Push inesperados';
  end if;
end $$;
select exists(select from private.eva_push_worker_config) as sender_token_configured;
commit;
