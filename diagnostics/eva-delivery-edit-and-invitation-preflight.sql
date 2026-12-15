do $$
declare signature text;
begin
 foreach signature in array array[
  'public.accept_company_invitation(uuid)',
  'public.driver_delivery_stops(uuid,date)',
  'private.assigned_driver_stop_customer(uuid,date,text,text)',
  'private.eva_claim_event(uuid,uuid,jsonb)',
  'private.eva_finish_event(uuid,uuid,integer)',
  'private.eva_driver_followup_recipients(uuid,text)'
 ] loop
  if to_regprocedure(signature) is null then raise exception 'Dependencia ausente: %',signature; end if;
 end loop;
 if not exists(select from pg_trigger where tgrelid='public.driver_delivery_results'::regclass
   and not tgisinternal and tgfoid=to_regprocedure('private.eva_audit_delivery()')) then
   raise exception 'Falta el trigger de auditoría de entregas.';
 end if;
end $$;