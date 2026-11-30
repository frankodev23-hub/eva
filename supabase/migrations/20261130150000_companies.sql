begin;

create schema if not exists private;
revoke all on schema private from public;

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120)
);

create table public.company_roles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  access_level text not null default 'employee' check (access_level in ('owner', 'admin', 'employee')),
  unique (company_id, id)
);
create unique index company_role_name on public.company_roles (company_id, lower(name));

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  unique (company_id, id)
);
create unique index department_name on public.departments (company_id, lower(name));

create table public.company_members (
  company_id uuid not null references public.companies on delete cascade,
  user_id uuid not null references auth.users on delete restrict,
  email text not null,
  role_id uuid not null,
  department_id uuid,
  active boolean not null default true,
  primary key (company_id, user_id),
  foreign key (company_id, role_id) references public.company_roles (company_id, id),
  foreign key (company_id, department_id) references public.departments (company_id, id)
);
create index company_member_user on public.company_members (user_id, company_id) where active;

create table public.company_invitations (
  company_id uuid not null references public.companies on delete cascade,
  email text not null,
  role_id uuid not null,
  department_id uuid,
  expires_at timestamptz not null,
  primary key (company_id, email),
  foreign key (company_id, role_id) references public.company_roles (company_id, id),
  foreign key (company_id, department_id) references public.departments (company_id, id)
);

create function private.company_access(target_company uuid)
returns text language sql stable security definer set search_path = '' as $$
  select r.access_level from public.company_members m
  join public.company_roles r on r.company_id = m.company_id and r.id = m.role_id
  where m.company_id = target_company and m.user_id = auth.uid() and m.active
$$;

create function private.verified_email()
returns text language sql stable security definer set search_path = '' as $$
  select lower(email) from auth.users
  where id = auth.uid() and email_confirmed_at is not null
$$;

alter table public.companies enable row level security;
alter table public.company_roles enable row level security;
alter table public.departments enable row level security;
alter table public.company_members enable row level security;
alter table public.company_invitations enable row level security;

create policy companies_read on public.companies for select to authenticated
  using (private.company_access(id) is not null);
create policy roles_read on public.company_roles for select to authenticated
  using (private.company_access(company_id) is not null);
create policy departments_read on public.departments for select to authenticated
  using (private.company_access(company_id) is not null);
create policy members_read on public.company_members for select to authenticated
  using (private.company_access(company_id) in ('owner','admin')
    or (user_id = (select auth.uid()) and active));
create policy invitations_read on public.company_invitations for select to authenticated
  using (private.company_access(company_id) in ('owner','admin'));

revoke all on public.companies, public.company_roles, public.departments,
  public.company_members, public.company_invitations from public, anon, authenticated;
grant select on public.companies, public.company_roles, public.departments,
  public.company_members, public.company_invitations to authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.company_access(uuid) to authenticated;

create function public.create_company(company_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  company uuid;
  owner_role uuid;
  account_email text := private.verified_email();
begin
  if account_email is null then
    raise exception 'Verifica tu correo antes de crear una empresa.';
  end if;
  insert into public.companies (name) values (btrim(company_name)) returning id into company;
  insert into public.company_roles (company_id, name, access_level)
    values (company, 'Propietario', 'owner') returning id into owner_role;
  insert into public.company_roles (company_id, name, access_level)
    values (company, 'Administrador', 'admin'), (company, 'Ventas', 'employee'),
           (company, 'Cuentas por Cobrar', 'employee'), (company, 'Secretaría', 'employee'),
           (company, 'Facturación', 'employee'), (company, 'Despacho', 'employee'),
           (company, 'Conductor', 'employee');
  insert into public.company_members (company_id, user_id, email, role_id)
    values (company, auth.uid(), account_email, owner_role);
  return company;
end
$$;

create function private.lock_company_management(target_company uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare actor text;
begin
  if coalesce(private.company_access(target_company), '') not in ('owner','admin') then
    raise exception 'No tienes permisos para gestionar esta empresa.';
  end if;
  perform 1 from public.companies where id = target_company for update;
  actor := private.company_access(target_company);
  if coalesce(actor, '') not in ('owner','admin') then
    raise exception 'No tienes permisos para gestionar esta empresa.';
  end if;
  return actor;
end
$$;

create function private.assignable_role(target_company uuid, target_role uuid, actor text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_roles
    where company_id = target_company and id = target_role
      and (access_level = 'employee' or (access_level = 'admin' and actor = 'owner'))
  )
$$;

create function public.add_company_role(target_company uuid, role_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_company_management(target_company);
  insert into public.company_roles (company_id, name) values (target_company, btrim(role_name));
end
$$;

create function public.add_department(target_company uuid, department_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_company_management(target_company);
  insert into public.departments (company_id, name) values (target_company, btrim(department_name));
end
$$;

create function public.invite_employee(target_company uuid, employee_email text,
  target_role uuid, target_department uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor text := private.lock_company_management(target_company);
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
  insert into public.company_invitations (company_id, email, role_id, department_id, expires_at)
    values (target_company, normalized_email, target_role, target_department, now() + interval '7 days')
  on conflict (company_id, email) do update set
    role_id = excluded.role_id, department_id = excluded.department_id, expires_at = excluded.expires_at;
end
$$;

create function public.cancel_employee_invitation(target_company uuid, employee_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare actor text := private.lock_company_management(target_company);
begin
  delete from public.company_invitations i using public.company_roles r
  where i.company_id = target_company and i.email = lower(btrim(employee_email))
    and r.id = i.role_id and r.company_id = i.company_id
    and (actor = 'owner' or r.access_level = 'employee');
end
$$;

create function public.my_company_invitations()
returns table (company_id uuid, company_name text, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.company_id, c.name, i.expires_at
  from public.company_invitations i join public.companies c on c.id = i.company_id
  where i.email = private.verified_email() and i.expires_at > now()
  and not exists (select 1 from public.company_members m
    where m.company_id = i.company_id and m.user_id = auth.uid())
$$;

create function public.accept_company_invitation(target_company uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare account_email text := private.verified_email();
begin
  if account_email is null then
    raise exception 'Verifica el correo al que se dirigió la invitación.';
  end if;
  perform 1 from public.companies where id = target_company for update;
  insert into public.company_members (company_id, user_id, email, role_id, department_id)
    select i.company_id, auth.uid(), account_email, i.role_id, i.department_id
    from public.company_invitations i
    where i.company_id = target_company and i.email = account_email and i.expires_at > now()
  on conflict (company_id, user_id) do nothing;
  if not found then
    raise exception 'La invitación ya no está disponible.';
  end if;
  delete from public.company_invitations where company_id = target_company and email = account_email;
end
$$;

create function public.update_employee(target_company uuid, employee uuid,
  target_role uuid, target_department uuid, employee_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare actor text := private.lock_company_management(target_company);
begin
  if not private.assignable_role(target_company, target_role, actor) then
    raise exception 'Ese rol no se puede asignar.';
  end if;
  update public.company_members m
  set role_id = target_role, department_id = target_department, active = employee_active
  from public.company_roles r
  where m.company_id = target_company and m.user_id = employee
    and r.company_id = m.company_id and r.id = m.role_id
    and (r.access_level = 'employee' or (r.access_level = 'admin' and actor = 'owner'));
  if not found then
    raise exception 'No puedes modificar el acceso de este miembro.';
  end if;
end
$$;

revoke all on function private.lock_company_management(uuid),
  private.assignable_role(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.create_company(text), public.add_company_role(uuid, text),
  public.add_department(uuid, text), public.invite_employee(uuid, text, uuid, uuid),
  public.cancel_employee_invitation(uuid, text), public.my_company_invitations(),
  public.accept_company_invitation(uuid), public.update_employee(uuid, uuid, uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.create_company(text), public.add_company_role(uuid, text),
  public.add_department(uuid, text), public.invite_employee(uuid, text, uuid, uuid),
  public.cancel_employee_invitation(uuid, text), public.my_company_invitations(),
  public.accept_company_invitation(uuid), public.update_employee(uuid, uuid, uuid, uuid, boolean)
  to authenticated;

commit;
