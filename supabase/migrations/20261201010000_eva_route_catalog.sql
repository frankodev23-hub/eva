begin;

create table public.route_catalog (
  company_id uuid not null references public.companies on delete cascade,
  kind text not null check (kind in ('route', 'driver', 'vehicle')),
  label text not null check (label = btrim(label) and char_length(label) between 1 and 120)
);
create unique index route_catalog_unique on public.route_catalog(company_id, kind, lower(label));
alter table public.route_catalog enable row level security;
revoke all on public.route_catalog from public, anon, authenticated;

create function private.can_manage_route_catalog(target_company uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.company_members m
    join public.company_roles r on r.company_id = m.company_id and r.id = m.role_id
    left join public.departments d on d.company_id = m.company_id and d.id = m.department_id
    where m.company_id = target_company and m.user_id = auth.uid() and m.active
      and (r.access_level in ('owner', 'admin') or lower(btrim(r.name)) in
        ('billing', 'facturación', 'facturacion', 'facturaciã³n')
        or lower(btrim(d.name)) in ('billing', 'facturación', 'facturacion', 'facturaciã³n'))
  )
$$;

create function public.list_route_catalog(target_company uuid)
returns table(kind text, label text) language sql stable security definer set search_path = '' as $$
  select entry.kind, min(entry.label) as label
  from (
    select c.kind, c.label from public.route_catalog c where c.company_id = target_company
    union all
    select 'driver', m.email from public.company_members m
    join public.company_roles r on r.company_id = m.company_id and r.id = m.role_id
    where m.company_id = target_company and m.active and private.role_assignment(r.name) = 'driver'
    union all
    select 'seller', btrim(c.fields->>'Sales Rep') from public.customers c
    where c.company_id = target_company and c.sales_rep_key is not null
  ) entry
  where private.can_manage_route_catalog(target_company)
  group by entry.kind, private.location_key(entry.label)
  order by entry.kind, min(entry.label)
$$;

create function public.add_route_catalog(target_company uuid, entry_kind text, entry_label text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_route_catalog(target_company) then
    raise exception 'Sin permiso para administrar el catálogo de ruta.' using errcode = '42501';
  end if;
  insert into public.route_catalog(company_id, kind, label)
  values (target_company, entry_kind, btrim(entry_label))
  on conflict do nothing;
end
$$;

revoke all on function private.can_manage_route_catalog(uuid),
  public.list_route_catalog(uuid), public.add_route_catalog(uuid, text, text) from public, anon, authenticated;
grant execute on function public.list_route_catalog(uuid),
  public.add_route_catalog(uuid, text, text) to authenticated;

commit;
