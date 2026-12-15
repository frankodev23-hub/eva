begin read only;
do $$
declare dependency text;
begin
  foreach dependency in array array[
    'private.eva_employee_permissions(uuid,uuid)','private.eva_employee_customer_keys(uuid,uuid,text,text)',
    'private.legacy_route_date(text)','eva_sync.ev_numeric(text)','eva_sync.document_excluded(uuid,text,text)'
  ] loop
    if to_regprocedure(dependency) is null then raise exception 'Dependencia ausente: %',dependency;end if;
  end loop;
  if to_regclass('private.eva_score_policy') is not null then raise exception 'EVA Score ya existe.';end if;
  if to_regclass('public.customers') is null or to_regclass('eva_sync.open_balance_seen') is null or
     to_regclass('eva_sync.publication_pilot') is null or to_regclass('eva_sync.invoices') is null
     then raise exception 'Falta una fuente financiera.';end if;
end $$;
rollback;
