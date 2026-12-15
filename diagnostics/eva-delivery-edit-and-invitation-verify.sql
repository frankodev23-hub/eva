begin;
do $$
declare signature text;
begin
 foreach signature in array array[
  'public.eva_delivery_edit_state(uuid,date,text,text)',
  'public.eva_edit_driver_delivery(uuid,date,text,text,timestamptz,jsonb,uuid)'
 ] loop
  if not has_function_privilege('authenticated',signature,'execute') or has_function_privilege('anon',signature,'execute') then
   raise exception 'Permisos inesperados: %',signature;
  end if;
 end loop;
 if has_table_privilege('authenticated','private.eva_delivery_edit_history','select')
    or has_table_privilege('authenticated','private.eva_invitation_location_receipts','select') then
   raise exception 'Los registros de auditoría no deben quedar expuestos.';
 end if;
end $$;
rollback;