begin read only;
do $guard$
declare item record;
begin
 for item in select * from (values
  ('private.eva_exact_document_rows(uuid,text,text)','75f2877831742abd33a461333fb4142a'),
  ('public.eva_document_print_detail(uuid,text,text,text,text)','9e6d7d9c2a0a2724d34d8c5c2c08331a'),
  ('public.eva_customer_document_page(uuid,text,text,date,date,integer,text)','713366a3f38d52051c1d093ba90b0d44'),
  ('public.read_eva_seller_sales_archive(uuid,date,date)','eef67d8d7b0ce4b5dcad9bac693c6d79'),
  ('public.read_eva_customer_documents(uuid,text,text,integer)','c830befb66d96c8b22136686c532c820'),
  ('private.catalog_customer_page(uuid,text,integer,boolean)','64562dfe02f1c84fb73fddf3707d9928'),
  ('public.update_employee_with_assignment(uuid,uuid,uuid,text,text,boolean)','e13c17199cfc992549463bf14c71cd5b'),
  ('private.eva_employee_customer_keys(uuid,uuid,text,text)','460548e0c3351150da8feb9e98878e93'),
  ('private.sales_visit_access(uuid,text,text,boolean)','c00f76e8024f355d6708cb329be454df'),
  ('private.eva_archive_document_access(uuid,jsonb,text)','4d6ee72c059fbf7b23ea7a525724f130'),
  ('public.read_eva_sales_archive(uuid,date,date)','e6d21a0ab95ddc0092dffde3dd554c78'),
  ('eva_compact.eva_report_rows(uuid,date,date)','b32dc48a020d0fcd9aafbbaeade551bb'),
  ('eva_compact.eva_report_page_rows(uuid,date,date,jsonb,text,integer)','2a0bbb724a40d610664bdcdb6740b5bf'),
  ('public.eva_sales_products(uuid,date,date,jsonb)','7f5fb5ee540f8b3b205b49b42838e68b'),
  ('public.eva_sales_summary(uuid,date,date,date,date,jsonb)','1cece24e551816df82664f9ff1b0c128')
 ) expected(signature,hash) loop
   if md5(pg_get_functiondef(to_regprocedure(item.signature))) is distinct from item.hash then
     raise exception 'Definición publicada distinta en %',item.signature;
   end if;
 end loop;
end $guard$;
rollback;
