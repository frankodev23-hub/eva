begin read only;
do $$
begin
  if has_table_privilege('authenticated','private.eva_customer_notes','select')
     or has_table_privilege('authenticated','private.eva_customer_note_import','select')
     or has_function_privilege('authenticated','private.eva_import_customer_note(uuid,text,text,integer,text,numeric,text)','execute')
     or has_function_privilege('anon','public.eva_customer_comment_history(uuid,text)','execute')
     or has_function_privilege('anon','public.eva_append_customer_comment(uuid,text,text,uuid)','execute') then
    raise exception 'Permisos de comentarios incorrectos';
  end if;
  if exists(select from public.eva_customer_comment_history('00000000-0000-4000-8000-000000000000','unknown'))
     or public.eva_driver_stop_card('00000000-0000-4000-8000-000000000000',current_date,'unknown','unknown') is not null then
    raise exception 'Ficha disponible fuera del ámbito permitido';
  end if;
end $$;
rollback;
