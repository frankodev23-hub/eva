begin;

-- Keep one minimum per historical description. EVA uses the description to
-- determine the sale unit, so different descriptions must remain separate.
create or replace function public.read_eva_credit_product_sales(target_company uuid, product_code text,
  customer_ids text[], page_offset integer)
returns table(customer text, customer_id text, code text, invoice text, description text, sales_price numeric)
language sql stable security definer set search_path='' as $$
  with permission as materialized (
    select (private.can_manage_credit_products(target_company)
      or private.company_access(target_company) in ('owner','admin')) as allowed,
      exists (select 1 from public.credit_products c
        where c.company_id=target_company and c.code=product_code and ltrim(c.display_name) like 'PH%') as is_ph
  ),
  eligible as (
    select p.* from permission access cross join lateral (
      select s.* from public.eva_product_sales s
      where access.allowed and customer_ids is not null
        and s.company_id=target_company and s.code=product_code and s.customer_id=any(customer_ids)
      union all
      select s.* from public.eva_product_sales s
      where access.allowed and access.is_ph and customer_ids is null
        and s.company_id=target_company and s.code=product_code
    ) p
    where p.unit_price >= 0 and coalesce(p.quantity,1)>0 and coalesce(p.total,0)>=0
  ),
  lowest as (
    select distinct on (p.description) p.customer,p.customer_id,p.code,p.invoice,p.description,p.unit_price,p.row_key
    from eligible p order by p.description,p.unit_price,p.row_key
  )
  select p.customer,p.customer_id,p.code,p.invoice,p.description,p.unit_price
  from lowest p order by p.row_key
  limit 250 offset greatest(0,page_offset)
$$;

commit;
