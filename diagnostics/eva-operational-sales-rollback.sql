\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
do $$
declare entry record;
begin
  for entry in select definition from private.eva_operational_sales_rollback loop
    execute entry.definition;
  end loop;
end $$;
drop function public.eva_sales_products(uuid,date,date,jsonb);
drop function private.eva_sales_locations(uuid),private.eva_sales_seller(uuid);
drop table private.eva_operational_sales_rollback;
commit;
