begin;

alter table public.credit_products
  drop constraint credit_products_pkey,
  alter column code drop not null,
  alter column display_name drop not null,
  add column id bigint generated always as identity,
  add primary key (id),
  add unique (company_id, code);

commit;
