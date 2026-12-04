begin;

alter table public.eva_product_sales
  alter column quantity drop not null,
  alter column unit_price drop not null,
  alter column total drop not null;

create or replace function public.read_eva_credit_product_sales(target_company uuid, product_code text,
  customer_ids text[], page_offset integer)
returns table(customer text, customer_id text, code text, invoice text, description text, sales_price numeric)
language sql stable security definer set search_path='' as $$
  select p.customer,p.customer_id,p.code,p.invoice,p.description,p.unit_price from public.eva_product_sales p
  where p.company_id=target_company and p.code=product_code and p.unit_price is not null
    and (private.can_manage_credit_products(target_company) or private.company_access(target_company) in ('owner','admin'))
    and (p.customer_id=any(customer_ids) or (
      customer_ids is null and exists (select 1 from public.credit_products c
        where c.company_id=target_company and c.code=product_code and ltrim(c.display_name) like 'PH%')))
  order by p.row_key limit 250 offset greatest(0,page_offset)
$$;

commit;
