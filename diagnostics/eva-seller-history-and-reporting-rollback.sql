begin;
set local lock_timeout='2s';
do $$declare old record;
begin
  for old in select definition from private.eva_seller_history_rollback loop execute old.definition; end loop;
end $$;
drop function public.eva_customer_document_history(uuid,text,text,date,date,integer),
  public.eva_customer_product_history(uuid,text,text,date,date,integer),
  public.eva_sales_trend(uuid,date,date,jsonb,boolean),private.eva_customer_history_date(text);
drop table private.eva_seller_history_rollback;
notify pgrst,'reload schema';
commit;
