begin read only;
do $$
declare
  today constant date := date '2026-12-14';
  approved constant jsonb := '{"balance":-2500,"status":"Open"}';
  trigger_def text;
begin
  if not private.eva_operational_credit(approved,today-89,today)
     or not private.eva_operational_credit(approved,today-90,today)
     or private.eva_operational_credit(approved,today-91,today)
     or private.eva_operational_credit(approved,today+1,today)
     or private.eva_operational_credit(approved,null,today)
     or private.eva_operational_credit('{"balance":0,"status":"Fully Applied"}',today-30,today)
     or private.eva_operational_credit('{"balance":-2500,"status":"Voided"}',today-30,today)
     or private.eva_operational_credit('{"balance":-2500,"status":"Credit Memo: Fully Applied"}',today-30,today)
     or private.eva_operational_credit('{"status":"Open"}',today-30,today)
  then raise exception 'Operational credit eligibility differs from the business rule'; end if;
  if has_function_privilege('anon','public.eva_customer_document_page(uuid,text,text,date,date,integer,text)','execute')
     or has_function_privilege('anon','public.eva_customer_open_credit_status(uuid,text)','execute')
     or has_function_privilege('anon','public.eva_customer_commercial_months(uuid,text,date,date)','execute')
     or has_function_privilege('authenticated','private.eva_credit_metadata(uuid,text,jsonb)','execute')
  then raise exception 'Unexpected grants on customer operations'; end if;
  select pg_get_functiondef('private.eva_check_route_additions()'::regprocedure) into strict trigger_def;
  if strpos(trigger_def,'private.eva_exact_document_rows')=0
     or not exists(select from pg_trigger
       where tgrelid='public.billing_route_folders'::regclass and tgname='eva_check_route_additions' and tgenabled in ('O','A'))
     or strpos(pg_get_functiondef('private.eva_exact_document_rows(uuid,text,text)'::regprocedure),'private.eva_operational_credit')=0
  then raise exception 'Operational restriction is missing from the route guard'; end if;
end $$;
rollback;
