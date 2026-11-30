begin;

alter table public.company_members add column customer_location text;
alter table public.company_invitations add column customer_location text;

create function private.location_key(location text)
returns text language sql immutable set search_path = '' as $$
  select nullif(lower(btrim(regexp_replace(location, '[[:space:]]+', ' ', 'g'))), '')
$$;

alter table public.customers add column location_key text
  generated always as (private.location_key(fields->>'Customer Location')) stored;
create index customers_by_location on public.customers (company_id, location_key, internal_id);

create function private.employee_location(target_company uuid)
returns text language sql stable security definer set search_path = '' as $$
  select private.location_key(m.customer_location)
  from public.company_members m
  where m.company_id = target_company and m.user_id = auth.uid() and m.active
$$;

drop policy customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated
  using (private.company_access(company_id) in ('owner', 'admin')
    or location_key = private.employee_location(company_id));

create function public.company_customer_locations(target_company uuid)
returns table (location text) language sql stable security definer set search_path = '' as $$
  select min(btrim(c.fields->>'Customer Location')) as location
  from public.customers c
  where c.company_id = target_company and c.location_key is not null
    and private.company_access(target_company) in ('owner', 'admin')
  group by c.location_key
  order by location
$$;

create function private.resolve_customer_location(target_company uuid, location text, previous text)
returns text language plpgsql stable set search_path = '' as $$
declare
  lookup_key text := private.location_key(location);
  resolved text;
begin
  select min(btrim(c.fields->>'Customer Location')) into resolved
  from public.customers c where c.company_id = target_company and c.location_key = lookup_key;
  if resolved is not null then
    return resolved;
  end if;
  if lookup_key = private.location_key(previous) then
    return previous;
  end if;
  raise exception 'Selecciona un Customer Location del catálogo de esta empresa.';
end
$$;

create function public.invite_employee_at_location(target_company uuid, employee_email text,
  target_role uuid, target_location text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor text := private.lock_company_management(target_company);
  assigned_location text;
  normalized_email text := lower(btrim(employee_email));
begin
  if normalized_email is null or char_length(normalized_email) > 254
     or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Ingresa un correo válido.';
  end if;
  if not private.assignable_role(target_company, target_role, actor) then
    raise exception 'Ese rol no se puede asignar.';
  end if;
  if exists (
    select 1 from public.company_members m join auth.users u on u.id = m.user_id
    where m.company_id = target_company and lower(u.email) = normalized_email
  ) then
    raise exception 'Esta persona ya pertenece a la empresa. Gestiona su acceso desde Empleados.';
  end if;
  if actor = 'admin' and exists (
    select 1 from public.company_invitations i join public.company_roles r
      on r.company_id = i.company_id and r.id = i.role_id
    where i.company_id = target_company and i.email = normalized_email and r.access_level = 'admin'
  ) then
    raise exception 'Solo el propietario puede modificar una invitación de administrador.';
  end if;
  assigned_location := private.resolve_customer_location(target_company, target_location, null);
  insert into public.company_invitations (company_id, email, role_id, customer_location, expires_at)
    values (target_company, normalized_email, target_role, assigned_location, now() + interval '7 days')
  on conflict (company_id, email) do update set
    role_id = excluded.role_id, customer_location = excluded.customer_location, expires_at = excluded.expires_at;
end
$$;

create or replace function public.accept_company_invitation(target_company uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare account_email text := private.verified_email();
begin
  if account_email is null then
    raise exception 'Verifica el correo al que se dirigió la invitación.';
  end if;
  perform 1 from auth.users where id = auth.uid() for update;
  perform 1 from public.companies where id = target_company for update;
  insert into public.company_members (company_id, user_id, email, role_id, department_id, customer_location)
    select i.company_id, auth.uid(), account_email, i.role_id, i.department_id, i.customer_location
    from public.company_invitations i
    where i.company_id = target_company and i.email = account_email and i.expires_at > now()
  on conflict (company_id, user_id) do nothing;
  if not found then
    raise exception 'La invitación ya no está disponible.';
  end if;
  delete from public.company_invitations where company_id = target_company and email = account_email;
end
$$;

create function public.update_employee_at_location(target_company uuid, employee uuid,
  target_role uuid, target_location text, employee_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor text := private.lock_company_management(target_company);
  assigned_location text;
  previous_location text;
begin
  if not private.assignable_role(target_company, target_role, actor) then
    raise exception 'Ese rol no se puede asignar.';
  end if;
  select customer_location into previous_location from public.company_members
    where company_id = target_company and user_id = employee;
  if not employee_active and private.location_key(target_location) is null then
    assigned_location := previous_location;
  else
    assigned_location := private.resolve_customer_location(target_company, target_location, previous_location);
  end if;
  update public.company_members m
  set role_id = target_role, customer_location = assigned_location, active = employee_active
  from public.company_roles r
  where m.company_id = target_company and m.user_id = employee
    and r.company_id = m.company_id and r.id = m.role_id
    and (r.access_level = 'employee' or (r.access_level = 'admin' and actor = 'owner'));
  if not found then
    raise exception 'No puedes modificar el acceso de este miembro.';
  end if;
end
$$;

create or replace function public.search_customers(target_company uuid, query_text text, page_number integer)
returns table (internal_id text, fields jsonb) language sql stable security invoker set search_path = '' as $$
  select c.internal_id, c.fields
  from public.customers c
  where c.company_id = target_company
    and strpos(lower(concat_ws(' ', c.internal_id, c.fields->>'Name', c.fields->>'Company Name',
      c.fields->>'Billing City', c.fields->>'Customer Location',
      c.fields->>'CAT Territory', c.fields->>'Phone', c.fields->>'Terms')), lower(btrim(left(query_text, 120)))) > 0
  order by c.internal_id
  limit 26 offset (greatest(0, least(page_number, 10000)) * 25)
$$;

revoke all on function private.location_key(text), private.employee_location(uuid),
  private.resolve_customer_location(uuid, text, text) from public, anon, authenticated;
grant execute on function private.employee_location(uuid) to authenticated;

revoke all on function public.invite_employee(uuid, text, uuid, uuid),
  public.update_employee(uuid, uuid, uuid, uuid, boolean),
  public.add_department(uuid, text), public.company_customer_locations(uuid),
  public.invite_employee_at_location(uuid, text, uuid, text),
  public.update_employee_at_location(uuid, uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.company_customer_locations(uuid),
  public.invite_employee_at_location(uuid, text, uuid, text),
  public.update_employee_at_location(uuid, uuid, uuid, text, boolean) to authenticated;

commit;
