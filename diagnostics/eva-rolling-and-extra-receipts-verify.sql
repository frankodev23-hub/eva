do $verify$
declare
  w record;
  cad uuid;
  f regprocedure;
begin
  select id into strict cad from public.companies where netsuite_account='5616726' and lower(btrim(name))='cad import inc';
  select * into strict w from private.eva_financial_period_at(cad,'2028-02-29 17:00:00+00');
  if not exists(select from private.eva_201_release_gates where company_id=cad and not rolling_year and not verified_history and not extra_receipts) then
    raise exception 'Expected dormant EVA 2.0.1 release gates';
  end if;
  if (w.first_day,w.last_day,w.zone) is distinct from
     (date '2027-02-28',date '2028-02-29','America/New_York'::text) then
    raise exception 'Unexpected rolling year';
  end if;
  for f in select unnest(array[
    'public.eva_driver_extra_invoices(uuid,date,text,text)'::regprocedure,
    'public.eva_report_driver_extra_receipt(uuid,date,text,text,uuid,jsonb)'::regprocedure,
    'public.eva_extra_receipts_review_page(uuid,date)'::regprocedure,
    'public.eva_review_extra_receipt(uuid,uuid,integer,text,text,jsonb)'::regprocedure,
    'public.eva_extra_receipt_file(uuid,uuid)'::regprocedure,
    'public.eva_driver_extra_receipts_summary(uuid,date,text)'::regprocedure
  ]) loop
    if has_function_privilege('anon',f,'execute') or not has_function_privilege('authenticated',f,'execute') then
      raise exception 'Unexpected permission for %',f;
    end if;
  end loop;
  if has_table_privilege('authenticated','private.eva_driver_extra_evidence','select')
    or has_table_privilege('authenticated','private.eva_driver_extra_receipts','insert')
    or not exists(select from pg_trigger where tgrelid='public.driver_delivery_results'::regclass
      and tgname='eva_guard_driver_existing_extra_receipt') then
    raise exception 'Unexpected evidence access or missing delivery guard';
  end if;
end
$verify$;
