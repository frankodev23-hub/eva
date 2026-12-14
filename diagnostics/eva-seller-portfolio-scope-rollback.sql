begin;
set local lock_timeout='2s';
drop function public.eva_seller_customer_metrics(uuid,text[]),public.eva_seller_sales_health(uuid);
do $$
declare previous record;
begin
  for previous in select definition from private.eva_seller_portfolio_scope_rollback order by signature
  loop execute previous.definition;
  end loop;
end $$;
drop table private.eva_seller_portfolio_scope_rollback;
notify pgrst,'reload schema';
commit;
