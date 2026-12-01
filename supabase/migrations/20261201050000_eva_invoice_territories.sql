begin;

create function public.invoice_customer_assignments(target_company uuid, customer_names text[])
returns table (customer_name text, customer_location text, route text, seller text)
language sql stable security definer set search_path = '' as $$
  with requested as (
    select distinct name, private.followup_name_key(left(name, 250)) as name_key
    from unnest(customer_names[1:1000]) as names(name)
    where coalesce(cardinality(customer_names), 0) <= 1000
      and private.can_manage_route_catalog(target_company)
  ), candidates as (
    select c.fields,
      private.followup_name_key(c.fields->>'Name') as display_key,
      private.followup_name_key(c.fields->>'Company Name') as company_key
    from public.customers c
    where c.company_id = target_company and exists (select 1 from requested)
  )
  select r.name, max(c.fields->>'Customer Location'),
    max(c.fields->>'CAD Territory'), max(c.fields->>'Sales Rep')
  from requested r
  join candidates c on r.name_key <> '' and r.name_key in (c.display_key, c.company_key)
  group by r.name
  having count(*) = 1
$$;

revoke all on function public.invoice_customer_assignments(uuid, text[]) from public, anon;
grant execute on function public.invoice_customer_assignments(uuid, text[]) to authenticated;

commit;
