begin;
set local lock_timeout='2s';
do $$
declare original text;
begin
  select definition into strict original from private.eva_sales_page_customer_id_rollback;
  execute original;
end $$;
drop table private.eva_sales_page_customer_id_rollback;
notify pgrst,'reload schema';
commit;
