begin read only;
do $$
declare signature text;
begin
  if has_function_privilege('anon','public.eva_score_read(uuid,text,text,integer,text)','execute')
    or not has_function_privilege('authenticated','public.eva_score_read(uuid,text,text,integer,text)','execute')
    then raise exception 'Permisos de lectura inesperados.';end if;
  foreach signature in array array['public.eva_score_enqueue(uuid,text,integer)','public.eva_score_process(uuid,integer)'] loop
    if has_function_privilege('authenticated',signature,'execute') or has_function_privilege('anon',signature,'execute')
      or not has_function_privilege('service_role',signature,'execute') then raise exception 'Permiso de escritura inesperado: %',signature;end if;
  end loop;
  if exists(select from pg_class x join pg_namespace ns on ns.oid=x.relnamespace
    where ns.nspname='private' and x.relkind='r' and x.relname like 'eva_score_%' and
      (not x.relrowsecurity or has_table_privilege('authenticated',x.oid,'select'))) then raise exception 'Tablas privadas expuestas.';end if;
end $$;
rollback;
