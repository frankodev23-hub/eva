begin;

alter table public.company_members add column additional_locations text[] not null default '{}';
alter table public.company_invitations add column additional_locations text[] not null default '{}';

create function private.is_location_admin(target_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.company_members m
    join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
    where m.company_id=target_company and m.user_id=auth.uid() and m.active and r.access_level in ('owner','admin'))
$$;

create table public.company_location_settings (
  company_id uuid not null references public.companies(id) on delete cascade,
  location text not null check (char_length(btrim(location)) between 1 and 250),
  location_code text not null default '' check (char_length(location_code) <= 50),
  address text not null default '' check (char_length(address) <= 500),
  primary key (company_id, location)
);
alter table public.company_location_settings enable row level security;
grant select, insert, update on public.company_location_settings to authenticated;
create policy location_settings_admin on public.company_location_settings for all to authenticated
  using (private.is_location_admin(company_id)) with check (private.is_location_admin(company_id));

create function private.resolve_additional_locations(target_company uuid, primary_location text, locations text[])
returns text[] language plpgsql stable set search_path = '' as $$
declare resolved text[];
begin
  if cardinality(locations) > 100 then raise exception 'Selecciona hasta 100 locaciones.'; end if;
  select coalesce(array_agg(distinct x.location order by x.location), '{}') into resolved
  from (select private.resolve_customer_location(target_company, value, null) as location
        from unnest(locations) as chosen(value)) x
  where x.location is not null and x.location <> '' and
    private.location_key(x.location) is distinct from private.location_key(nullif(primary_location, ''));
  return resolved;
end
$$;

create function public.invite_employee_with_locations(target_company uuid, employee_email text,
  target_role uuid, target_location text, target_sales_rep text, extra_roles text[], additional_role_ids uuid[], additional_locations text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.invite_employee_with_company_roles(target_company, employee_email, target_role, target_location,
    target_sales_rep, extra_roles, additional_role_ids);
  update public.company_invitations i
  set additional_locations = private.resolve_additional_locations(target_company, target_location, invite_employee_with_locations.additional_locations)
  where i.company_id = target_company and i.email = lower(btrim(employee_email));
end
$$;

create function public.update_employee_with_locations(target_company uuid, employee uuid, target_role uuid,
  target_location text, target_sales_rep text, employee_active boolean, extra_roles text[], additional_role_ids uuid[], additional_locations text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.update_employee_with_company_roles(target_company, employee, target_role, target_location,
    target_sales_rep, employee_active, extra_roles, additional_role_ids);
  update public.company_members m
  set additional_locations = private.resolve_additional_locations(target_company, target_location, update_employee_with_locations.additional_locations)
  where m.company_id = target_company and m.user_id = employee;
end
$$;

create or replace function private.copy_invited_operational_roles()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select i.operational_roles, i.additional_role_ids, i.additional_locations
    into new.operational_roles, new.additional_role_ids, new.additional_locations
  from public.company_invitations i where i.company_id = new.company_id
    and i.email = lower(new.email) and i.role_id = new.role_id and i.expires_at > now();
  new.operational_roles := coalesce(new.operational_roles, '{}');
  new.additional_role_ids := coalesce(new.additional_role_ids, '{}');
  new.additional_locations := coalesce(new.additional_locations, '{}');
  return new;
end
$$;

create or replace function public.receivables_customer_assignments(target_company uuid, customer_names text[])
returns table (customer_name text, customer_location text, route text, seller text)
language sql stable security definer set search_path = '' as $$
  with viewer as (
    select array_append(m.additional_locations, m.customer_location) as locations, r.access_level in ('owner', 'admin') as unrestricted
    from public.company_members m join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
    where m.company_id=target_company and m.user_id=auth.uid() and m.active
      and (r.access_level in ('owner','admin') or 'collections'=any(m.operational_roles)
        or (r.access_level='employee' and private.followup_name_key(r.name)='cuentas por cobrar'))
  ), requested as (
    select distinct name, private.followup_name_key(left(name,250)) as name_key from unnest(customer_names) as names(name)
    where cardinality(customer_names) between 1 and 250
  ), matched as (
    select q.name, c.fields from requested q join public.customers c on c.company_id=target_company and q.name_key <> ''
      and q.name_key in (private.followup_name_key(c.fields->>'Name'), private.followup_name_key(c.fields->>'Company Name'))
  )
  select m.name, max(m.fields->>'Customer Location'), max(m.fields->>'CAD Territory'), max(m.fields->>'Sales Rep')
  from matched m cross join viewer v group by m.name,v.unrestricted,v.locations
  having count(*)=1 and (v.unrestricted or max(m.fields->>'Customer Location')=any(v.locations))
$$;

create function private.sales_visit_access(target_company uuid, seller text, location text, write_access boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_members m join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
    where m.company_id=target_company and m.user_id=auth.uid() and m.active and (
      r.access_level in ('owner','admin')
      or (r.access_level='employee' and nullif(btrim(m.sales_rep),'') is not null
          and private.followup_name_key(m.sales_rep)=private.followup_name_key(seller))
      or (not write_access and ('collections'=any(m.operational_roles) or private.followup_name_key(r.name)='cuentas por cobrar')
          and location=any(array_append(m.additional_locations,m.customer_location)))
    )
  )
$$;

create table public.sales_route_visits (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  visit_date date not null,
  customer_id text not null,
  customer_name text not null,
  seller text not null,
  location text not null,
  route text not null,
  outcome text not null default 'planned' check (outcome in ('planned','visited','not_visited')),
  payment text not null default 'pending' check (payment in ('pending','unpaid','cash','check','transfer','other')),
  amount numeric(12,2) check (amount is null or amount > 0),
  notes text not null default '' check (char_length(notes) <= 2000),
  needs_followup boolean not null default false,
  updated_at timestamptz not null default now(),
  foreign key (company_id,customer_id) references public.customers(company_id,internal_id),
  unique(company_id, visit_date, customer_id),
  check ((payment in ('pending','unpaid') and amount is null) or
    (payment in ('cash','check','transfer','other') and amount is not null and outcome='visited'))
);
create index sales_route_visits_week on public.sales_route_visits(company_id, visit_date);
alter table public.sales_route_visits enable row level security;
grant select on public.sales_route_visits to authenticated;
create policy sales_route_visits_read on public.sales_route_visits for select to authenticated
  using (private.sales_visit_access(company_id,seller,location,false));

create function public.sales_route_visit_customers(target_company uuid, term text)
returns table (customer_id text, customer_name text, seller text, location text, route text)
language sql stable security definer set search_path = '' as $$
  select c.internal_id, coalesce(nullif(c.fields->>'Name',''), c.fields->>'Company Name'),
    c.fields->>'Sales Rep', c.fields->>'Customer Location', c.fields->>'CAD Territory'
  from public.customers c where c.company_id=target_company and char_length(btrim(term)) between 2 and 100
    and private.followup_name_key(term) <> ''
    and nullif(btrim(c.fields->>'Sales Rep'),'') is not null and nullif(btrim(c.fields->>'CAD Territory'),'') is not null
    and nullif(btrim(c.fields->>'Customer Location'),'') is not null
    and private.sales_visit_access(target_company,c.fields->>'Sales Rep',c.fields->>'Customer Location',true)
    and (strpos(private.followup_name_key(c.fields->>'Name'),private.followup_name_key(term))>0
      or strpos(private.followup_name_key(c.fields->>'Company Name'),private.followup_name_key(term))>0
      or strpos(private.followup_name_key(c.fields->>'CAD Territory'),private.followup_name_key(term))>0)
  order by c.fields->>'Name', c.internal_id limit 40
$$;

create function public.save_sales_route_visit(target_company uuid, target_customer text, target_date date,
  visit_outcome text, payment_method text, payment_amount numeric, visit_notes text, followup boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare customer record;
begin
  select coalesce(nullif(c.fields->>'Name',''), c.fields->>'Company Name') as name,
    c.fields->>'Sales Rep' as seller, c.fields->>'Customer Location' as location, c.fields->>'CAD Territory' as route
    into customer from public.customers c where c.company_id=target_company and c.internal_id=target_customer;
  if not found or nullif(btrim(customer.seller),'') is null or nullif(btrim(customer.location),'') is null
    or nullif(btrim(customer.route),'') is null
    or not private.sales_visit_access(target_company,customer.seller,customer.location,true) then
      raise exception 'El cliente no está asignado a tu cartera de ventas.';
  end if;
  insert into public.sales_route_visits as existing
    (company_id,visit_date,customer_id,customer_name,seller,location,route,outcome,payment,amount,notes,needs_followup)
  values (target_company,target_date,target_customer,customer.name,customer.seller,customer.location,
    customer.route,visit_outcome,payment_method,payment_amount,coalesce(visit_notes,''),followup)
  on conflict (company_id,visit_date,customer_id) do update
    set outcome=excluded.outcome,payment=excluded.payment,amount=excluded.amount,notes=excluded.notes,
      needs_followup=excluded.needs_followup,updated_at=now(),
      customer_name=excluded.customer_name,seller=excluded.seller,location=excluded.location,route=excluded.route
    where private.sales_visit_access(target_company,existing.seller,existing.location,true)
      and (excluded.outcome <> 'planned' or existing.outcome = 'planned');
  if not found then raise exception 'No tienes acceso para editar esta visita.'; end if;
end
$$;

revoke all on function private.is_location_admin(uuid), private.resolve_additional_locations(uuid,text,text[]),
  private.sales_visit_access(uuid,text,text,boolean), public.invite_employee_with_locations(uuid,text,uuid,text,text,text[],uuid[],text[]),
  public.update_employee_with_locations(uuid,uuid,uuid,text,text,boolean,text[],uuid[],text[]),
  public.sales_route_visit_customers(uuid,text), public.save_sales_route_visit(uuid,text,date,text,text,numeric,text,boolean)
  from public, anon, authenticated;
grant execute on function private.is_location_admin(uuid), private.sales_visit_access(uuid,text,text,boolean),
  public.invite_employee_with_locations(uuid,text,uuid,text,text,text[],uuid[],text[]),
  public.update_employee_with_locations(uuid,uuid,uuid,text,text,boolean,text[],uuid[],text[]),
  public.sales_route_visit_customers(uuid,text), public.save_sales_route_visit(uuid,text,date,text,text,numeric,text,boolean)
  to authenticated;

commit;
