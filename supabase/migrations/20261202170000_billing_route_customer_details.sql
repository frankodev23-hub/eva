begin;

create function public.billing_route_customer_details(target_company uuid, customer_names text[])
returns table (customer_name text, address text, price_level text)
language sql stable security definer set search_path = '' as $$
  with requested as materialized (
    select distinct name, private.followup_name_key(name) as name_key
    from unnest(customer_names[1:500]) as names(name)
    where cardinality(customer_names) <= 500 and char_length(name) <= 250
      and public.can_export_route_to_google(target_company)
  ), matching_ids as (
    select r.name, c.internal_id
    from requested r join public.customers c on c.company_id = target_company
      and private.followup_name_key(c.fields->>'Name') = r.name_key
    where r.name_key <> ''
    union
    select r.name, c.internal_id
    from requested r join public.customers c on c.company_id = target_company
      and private.followup_name_key(c.fields->>'Company Name') = r.name_key
    where r.name_key <> ''
  ), details as (
    select m.name, c.fields,
      coalesce(nullif(btrim(c.fields->>'Shipping Address 1'), ''), nullif(btrim(c.fields->>'Shipping Address1'), ''),
        nullif(btrim(c.fields->>'Ship Address 1'), ''), nullif(btrim(c.fields->>'Shipping Address'), ''),
        nullif(btrim(c.fields->>'Default Shipping Address'), '')) as shipping,
      coalesce(nullif(btrim(c.fields->>'Billing Address 1'), ''), nullif(btrim(c.fields->>'Billing Address1'), ''),
        nullif(btrim(c.fields->>'Billing Address'), ''), nullif(btrim(c.fields->>'Default Billing Address'), '')) as billing
    from matching_ids m join public.customers c on c.company_id = target_company and c.internal_id = m.internal_id
  )
  select d.name,
    max(case
      when d.shipping is not null then concat_ws(', ', d.shipping, nullif(d.fields->>'Shipping City', ''),
        nullif(d.fields->>'Shipping State', ''), nullif(coalesce(d.fields->>'Shipping Zip', d.fields->>'Shipping Zip Code'), ''))
      when d.billing is not null then concat_ws(', ', d.billing, nullif(d.fields->>'Billing City', ''),
        nullif(d.fields->>'Billing State', ''), nullif(coalesce(d.fields->>'Billing Zip', d.fields->>'Billing Zip Code'), ''))
    end),
    max(coalesce(nullif(btrim(d.fields->>'Price Level'), ''), nullif(btrim(d.fields->>'Price level'), ''),
      nullif(btrim(d.fields->>'Pricing Level'), ''), nullif(btrim(d.fields->>'Customer Price Level'), '')))
  from details d group by d.name having count(*) = 1
$$;

revoke all on function public.billing_route_customer_details(uuid, text[]) from public, anon;
grant execute on function public.billing_route_customer_details(uuid, text[]) to authenticated;

commit;
