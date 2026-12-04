begin;

alter table public.credit_products
  drop constraint credit_products_upc_code_check,
  add constraint credit_products_upc_code_check
    check (upc_code ~ '^([A-Z0-9][A-Z0-9_.-]{0,79}|[0-9]{1,32}([.][0-9]{1,32})?E[+][0-9]{1,4})$');

commit;
