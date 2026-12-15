begin;
drop function public.eva_edit_driver_delivery(uuid,date,text,text,timestamptz,jsonb,uuid);
drop function public.eva_delivery_edit_state(uuid,date,text,text);
do $$
declare saved text; installed text;
begin
 select definition into strict saved from private.eva_operational_edit_rollback where signature='public.accept_company_invitation(uuid)';
 select definition into strict installed from private.eva_operational_edit_rollback where signature='installed';
 if installed<>pg_get_functiondef('public.accept_company_invitation(uuid)'::regprocedure) then
   raise exception 'La aceptación de invitaciones cambió después de la instalación.';
 end if;
 execute saved;
end $$;
drop table private.eva_operational_edit_rollback;
-- Keep payment_reference, invitation receipts and delivery history to preserve recorded data.
notify pgrst,'reload schema';
commit;