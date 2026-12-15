begin read only;
do $$
declare signature text;
begin
  if to_regclass('private.eva_route_reviews') is not null then
    raise exception 'La revisión de rutas ya existe.';
  end if;
  foreach signature in array array['private.eva_employee_permissions(uuid,uuid)','private.eva_sales_seller(uuid)',
    'private.eva_claim_event(uuid,uuid,jsonb)','private.eva_finish_event(uuid,uuid,integer)',
    'private.eva_delivery_document_customer(uuid,jsonb)','private.assigned_driver_stop_customer(uuid,date,text,text)',
    'private.eva_driver_followup_recipients(uuid,text)','public.driver_delivery_stops(uuid,date)',
    'public.eva_record_driver_delivery_once(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text,uuid)',
    'public.eva_edit_driver_delivery(uuid,date,text,text,timestamptz,jsonb,uuid)']
  loop
    if to_regprocedure(signature) is null then raise exception 'Dependencia ausente: %',signature; end if;
  end loop;
  if to_regclass('private.delivery_sheets') is null or to_regclass('private.eva_route_dispatch') is null
    or not exists(select from pg_attribute where attrelid='public.driver_delivery_results'::regclass and attname='payment_reference' and not attisdropped)
    then raise exception 'Falta la arquitectura de rutas o la edición con referencia.'; end if;
end $$;
rollback;
