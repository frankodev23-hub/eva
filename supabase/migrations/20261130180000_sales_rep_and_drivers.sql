begin;

alter table public.company_members add column sales_rep text;
alter table public.company_invitations add column sales_rep text;
alter table public.customers add column sales_rep_key text
  generated always as (private.location_key(fields->>'Sales Rep')) stored;
create index customers_by_sales_rep on public.customers (company_id, sales_rep_key, internal_id);

update public.customers
set fields = (fields - 'CAT Territory') ||
  case when fields ? 'CAD Territory' then '{}'::jsonb
       else jsonb_build_object('CAD Territory', fields->'CAT Territory') end
where fields ? 'CAT Territory';

create function private.role_assignment(name text)
returns text language sql immutable set search_path = '' as $$
  select case
    when lower(btrim(name)) in ('ventas', 'vendedor', 'vendedores', 'sales rep', 'sales representative') then 'sales'
    when lower(btrim(name)) in ('conductor', 'conductores', 'driver', 'drivers') then 'driver'
    else 'location' end
$$;

create function private.can_read_customer(target_company uuid, customer_location_key text, customer_sales_rep_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_members m
    join public.company_roles r on r.company_id = m.company_id and r.id = m.role_id
    where m.company_id = target_company and m.user_id = auth.uid() and m.active
      and (r.access_level in ('owner', 'admin')
        or case private.role_assignment(r.name)
          when 'sales' then customer_sales_rep_key = private.location_key(m.sales_rep)
          when 'driver' then false
          else customer_location_key = private.location_key(m.customer_location)
        end)
  )
$$;

drop policy customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated
  using (private.can_read_customer(company_id, location_key, sales_rep_key));

create function public.company_sales_reps(target_company uuid)
returns table (sales_rep text) language sql stable security definer set search_path = '' as $$
  select min(btrim(c.fields->>'Sales Rep')) as sales_rep
  from public.customers c
  where c.company_id = target_company and c.sales_rep_key is not null
    and private.company_access(target_company) in ('owner', 'admin')
  group by c.sales_rep_key
  order by sales_rep
$$;

create function private.resolve_sales_rep(target_company uuid, rep text, previous text)
returns text language plpgsql stable set search_path = '' as $$
declare
  lookup_key text := private.location_key(rep);
  resolved text;
begin
  select min(btrim(c.fields->>'Sales Rep')) into resolved
  from public.customers c where c.company_id = target_company and c.sales_rep_key = lookup_key;
  if resolved is not null then
    return resolved;
  end if;
  if lookup_key = private.location_key(previous) then
    return previous;
  end if;
  raise exception 'Selecciona un Sales Rep del catálogo de esta empresa.';
end
$$;

create function public.invite_employee_with_assignment(target_company uuid, employee_email text,
  target_role uuid, target_location text, target_sales_rep text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor text := private.lock_company_management(target_company);
  assigned_location text;
  assigned_rep text;
  assignment text;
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
  select private.role_assignment(name) into assignment from public.company_roles
    where company_id = target_company and id = target_role;
  if assignment = 'sales' then
    assigned_rep := private.resolve_sales_rep(target_company, target_sales_rep, null);
  elsif assignment = 'location' then
    assigned_location := private.resolve_customer_location(target_company, target_location, null);
  end if;
  insert into public.company_invitations (company_id, email, role_id, customer_location, sales_rep, expires_at)
    values (target_company, normalized_email, target_role, assigned_location, assigned_rep, now() + interval '7 days')
  on conflict (company_id, email) do update set
    role_id = excluded.role_id, customer_location = excluded.customer_location, sales_rep = excluded.sales_rep, expires_at = excluded.expires_at;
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
  insert into public.company_members (company_id, user_id, email, role_id, department_id, customer_location, sales_rep)
    select i.company_id, auth.uid(), account_email, i.role_id, i.department_id,
      case when private.role_assignment(r.name) <> 'driver' then i.customer_location end, i.sales_rep
    from public.company_invitations i
    join public.company_roles r on r.company_id = i.company_id and r.id = i.role_id
    where i.company_id = target_company and i.email = account_email and i.expires_at > now()
  on conflict (company_id, user_id) do nothing;
  if not found then
    raise exception 'La invitación ya no está disponible.';
  end if;
  delete from public.company_invitations where company_id = target_company and email = account_email;
end
$$;

create function public.update_employee_with_assignment(target_company uuid, employee uuid,
  target_role uuid, target_location text, target_sales_rep text, employee_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor text := private.lock_company_management(target_company);
  assigned_location text;
  previous_location text;
  assigned_rep text;
  previous_rep text;
  previous_role uuid;
  assignment text;
begin
  if not private.assignable_role(target_company, target_role, actor) then
    raise exception 'Ese rol no se puede asignar.';
  end if;
  select customer_location, sales_rep, role_id into previous_location, previous_rep, previous_role
    from public.company_members where company_id = target_company and user_id = employee;
  select private.role_assignment(name) into assignment from public.company_roles
    where company_id = target_company and id = target_role;
  if assignment = 'sales' then
    if not employee_active and previous_role = target_role and private.location_key(target_sales_rep) is null then
      assigned_rep := previous_rep;
    else
      assigned_rep := private.resolve_sales_rep(target_company, target_sales_rep, previous_rep);
    end if;
  elsif assignment = 'location' then
    if not employee_active and previous_role = target_role and private.location_key(target_location) is null then
      assigned_location := previous_location;
    else
      assigned_location := private.resolve_customer_location(target_company, target_location, previous_location);
    end if;
  end if;
  update public.company_members m
  set role_id = target_role, customer_location = assigned_location, sales_rep = assigned_rep, active = employee_active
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
      c.fields->>'CAD Territory', c.fields->>'Sales Rep', c.fields->>'Phone', c.fields->>'Terms')), lower(btrim(left(query_text, 120)))) > 0
  order by c.internal_id
  limit 26 offset (greatest(0, least(page_number, 10000)) * 25)
$$;

update public.company_members m set customer_location = null
from public.company_roles r
where r.company_id = m.company_id and r.id = m.role_id
  and private.role_assignment(r.name) = 'driver' and m.customer_location is not null;
update public.company_invitations i set customer_location = null
from public.company_roles r
where r.company_id = i.company_id and r.id = i.role_id
  and private.role_assignment(r.name) = 'driver' and i.customer_location is not null;

revoke all on function private.role_assignment(text), private.can_read_customer(uuid, text, text),
  private.resolve_sales_rep(uuid, text, text) from public, anon, authenticated;
grant execute on function private.can_read_customer(uuid, text, text) to authenticated;

revoke all on function public.invite_employee_at_location(uuid, text, uuid, text),
  public.update_employee_at_location(uuid, uuid, uuid, text, boolean), public.company_sales_reps(uuid),
  public.invite_employee_with_assignment(uuid, text, uuid, text, text),
  public.update_employee_with_assignment(uuid, uuid, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.company_sales_reps(uuid),
  public.invite_employee_with_assignment(uuid, text, uuid, text, text),
  public.update_employee_with_assignment(uuid, uuid, uuid, text, text, boolean) to authenticated;

commit;
