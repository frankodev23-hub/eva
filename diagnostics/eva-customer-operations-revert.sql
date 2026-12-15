begin;
set local lock_timeout='2s';
do $$
declare original record;
begin
  for original in select definition from private.eva_customer_operations_rollback order by signature
  loop
    execute original.definition;
  end loop;
end $$;
drop function public.eva_customer_commercial_months(uuid,text,date,date);
drop function public.eva_customer_document_page(uuid,text,text,date,date,integer,text);
drop function public.eva_customer_open_credit_status(uuid,text);
drop function private.eva_credit_metadata(uuid,text,jsonb);
drop function private.eva_operational_credit(jsonb,date,date);
drop table private.eva_customer_operations_rollback;
notify pgrst,'reload schema';
commit;
