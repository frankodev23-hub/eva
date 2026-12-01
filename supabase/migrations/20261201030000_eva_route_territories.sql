begin;

alter table public.route_catalog add column territory text;
drop index public.route_catalog_unique;
create unique index route_catalog_unique on public.route_catalog
  (company_id, kind, lower(label), coalesce(private.location_key(territory), ''));

create function public.list_route_catalog_by_territory(target_company uuid)
returns table(kind text, label text, territory text)
language sql stable security definer set search_path = '' as $$
  with customer_routes as (
    select distinct btrim(fields->>'CAD Territory') as label, btrim(fields->>'Customer Location') as territory
    from public.customers where company_id = target_company and nullif(btrim(fields->>'CAD Territory'), '') is not null
  ), entries as (
    select c.kind, c.label, coalesce(c.territory, cr.territory) as territory
    from public.route_catalog c left join customer_routes cr on c.kind = 'route' and c.territory is null
      and private.location_key(cr.label) = private.location_key(c.label)
    where c.company_id = target_company
    union all
    select 'route', cr.label, cr.territory from customer_routes cr
    union all
    select 'driver', m.email, m.customer_location from public.company_members m
    join public.company_roles r on r.company_id = m.company_id and r.id = m.role_id
    where m.company_id = target_company and m.active and private.role_assignment(r.name) = 'driver'
    union all
    select 'seller', btrim(c.fields->>'Sales Rep'), btrim(c.fields->>'Customer Location')
    from public.customers c where c.company_id = target_company and c.sales_rep_key is not null
  )
  select e.kind, min(e.label), min(nullif(e.territory, ''))
  from entries e where private.can_manage_route_catalog(target_company)
  group by e.kind, private.location_key(e.label), private.location_key(e.territory)
  order by e.kind, min(e.label)
$$;

create function public.add_route_catalog_at_territory(target_company uuid, entry_kind text, entry_label text, entry_territory text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_route_catalog(target_company) then
    raise exception 'Sin permiso para administrar el catálogo de ruta.' using errcode = '42501';
  end if;
  insert into public.route_catalog(company_id, kind, label, territory)
  values (target_company, entry_kind, btrim(entry_label), nullif(btrim(left(entry_territory, 120)), ''))
  on conflict do nothing;
end
$$;

revoke all on function public.list_route_catalog_by_territory(uuid),
  public.add_route_catalog_at_territory(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.list_route_catalog_by_territory(uuid),
  public.add_route_catalog_at_territory(uuid, text, text, text) to authenticated;

commit;
