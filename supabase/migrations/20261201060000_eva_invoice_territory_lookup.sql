begin;

create index if not exists customers_invoice_name_idx
  on public.customers (company_id, private.followup_name_key(fields->>'Name'));

create index if not exists customers_invoice_company_name_idx
  on public.customers (company_id, private.followup_name_key(fields->>'Company Name'));

create or replace function public.invoice_customer_assignments(target_company uuid, customer_names text[])
returns table (customer_name text, customer_location text, route text, seller text)
language sql stable security definer set search_path = '' as $$
  with requested as materialized (
    select distinct name, private.followup_name_key(left(name, 250)) as name_key
    from unnest(customer_names[1:1000]) as names(name)
    where coalesce(cardinality(customer_names), 0) <= 1000
      and private.can_manage_route_catalog(target_company)
  ), matching_ids as (
    select r.name, c.internal_id
    from requested r
    join public.customers c on c.company_id = target_company
      and private.followup_name_key(c.fields->>'Name') = r.name_key
    where r.name_key <> ''
    union
    select r.name, c.internal_id
    from requested r
    join public.customers c on c.company_id = target_company
      and private.followup_name_key(c.fields->>'Company Name') = r.name_key
    where r.name_key <> ''
  )
  select r.name, max(c.fields->>'Customer Location'),
    max(c.fields->>'CAD Territory'), max(c.fields->>'Sales Rep')
  from matching_ids r
  join public.customers c on c.company_id = target_company and c.internal_id = r.internal_id
  group by r.name
  having count(*) = 1
$$;

revoke all on function public.invoice_customer_assignments(uuid, text[]) from public, anon;
grant execute on function public.invoice_customer_assignments(uuid, text[]) to authenticated;

commit;
