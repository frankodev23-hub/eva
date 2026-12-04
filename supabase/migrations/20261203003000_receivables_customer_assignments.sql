begin;

create function public.receivables_customer_assignments(target_company uuid, customer_names text[])
returns table (customer_name text, customer_location text, route text, seller text)
language sql stable security definer set search_path = '' as $$
  with viewer as (
    select m.customer_location as location, r.access_level in ('owner', 'admin') as unrestricted
    from public.company_members m join public.company_roles r on r.company_id = m.company_id and r.id = m.role_id
    where m.company_id = target_company and m.user_id = auth.uid() and m.active
      and (r.access_level in ('owner', 'admin') or 'collections' = any(m.operational_roles)
        or (r.access_level = 'employee' and private.followup_name_key(r.name) = 'cuentas por cobrar'))
  ), requested as (
    select distinct name, private.followup_name_key(left(name, 250)) as name_key
    from unnest(customer_names) as names(name)
    where cardinality(customer_names) between 1 and 250
  ), matched as (
    select q.name, c.internal_id, c.fields
    from requested q join public.customers c on c.company_id = target_company
      and q.name_key <> '' and q.name_key in (
        private.followup_name_key(c.fields->>'Name'), private.followup_name_key(c.fields->>'Company Name'))
  )
  select m.name, max(m.fields->>'Customer Location'), max(m.fields->>'CAD Territory'), max(m.fields->>'Sales Rep')
  from matched m cross join viewer v
  group by m.name, v.unrestricted, v.location
  having count(*) = 1 and (v.unrestricted or
    (nullif(btrim(v.location), '') is not null and max(m.fields->>'Customer Location') = v.location))
$$;

revoke all on function public.receivables_customer_assignments(uuid,text[]) from public, anon, authenticated;
grant execute on function public.receivables_customer_assignments(uuid,text[]) to authenticated;

commit;
