begin;

alter table public.companies add column netsuite_account text
  check (netsuite_account ~ '^[a-z0-9][a-z0-9-]{0,39}$');

create table public.customers (
  company_id uuid not null references public.companies on delete cascade,
  internal_id text not null check (internal_id ~ '^[1-9][0-9]{0,17}$'),
  fields jsonb not null check (jsonb_typeof(fields) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (company_id, internal_id)
);

create table public.customer_imports (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  uploaded_by uuid not null,
  file_name text not null,
  created_count integer not null,
  updated_count integer not null,
  unchanged_count integer not null,
  imported_at timestamptz not null default now()
);
create index customer_imports_recent on public.customer_imports (company_id, imported_at desc);

alter table public.customers enable row level security;
alter table public.customer_imports enable row level security;
create policy customers_read on public.customers for select to authenticated
  using (private.company_access(company_id) in ('owner', 'admin'));
create policy customer_imports_read on public.customer_imports for select to authenticated
  using (private.company_access(company_id) in ('owner', 'admin'));
revoke all on public.customers, public.customer_imports from public, anon, authenticated;
grant select on public.customers, public.customer_imports to authenticated;

create function public.set_netsuite_account(target_company uuid, account text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_company_management(target_company);
  update public.companies set netsuite_account = nullif(lower(btrim(account)), '')
  where id = target_company;
end
$$;

create function public.import_customers(target_company uuid, file_name text,
  customer_rows jsonb, preview boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  created_count integer;
  updated_count integer;
  unchanged_count integer;
begin
  perform private.lock_company_management(target_company);
  if customer_rows is null or jsonb_typeof(customer_rows) <> 'array' then
    raise exception 'La carga debe contener una lista de clientes.';
  end if;
  if jsonb_array_length(customer_rows) not between 1 and 10000
     or octet_length(customer_rows::text) > 40000000
     or preview is null or file_name is null or char_length(file_name) not between 1 and 255 then
    raise exception 'El archivo está vacío o excede el límite de importación.';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(customer_rows) as r(internal_id text, fields jsonb)
    where r.internal_id is null or r.internal_id !~ '^[1-9][0-9]{0,17}$'
      or r.fields is null or jsonb_typeof(r.fields) <> 'object'
  ) then
    raise exception 'La carga contiene un Internal ID o campos inválidos.';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(customer_rows) as r(internal_id text)
    group by r.internal_id having count(*) > 1
  ) then
    raise exception 'El archivo contiene Internal ID duplicados.';
  end if;

  select count(*) filter (where c.internal_id is null),
         count(*) filter (where c.internal_id is not null and c.fields || r.fields <> c.fields),
         count(*) filter (where c.internal_id is not null and c.fields || r.fields = c.fields)
    into created_count, updated_count, unchanged_count
    from jsonb_to_recordset(customer_rows) as r(internal_id text, fields jsonb)
    left join public.customers c on c.company_id = target_company and c.internal_id = r.internal_id;

  if not preview then
    insert into public.customers (company_id, internal_id, fields)
      select target_company, r.internal_id, r.fields
      from jsonb_to_recordset(customer_rows) as r(internal_id text, fields jsonb)
    on conflict (company_id, internal_id) do update set
      fields = customers.fields || excluded.fields, updated_at = now()
    where customers.fields <> customers.fields || excluded.fields;

    insert into public.customer_imports
      (company_id, uploaded_by, file_name, created_count, updated_count, unchanged_count)
      values (target_company, auth.uid(), file_name, created_count, updated_count, unchanged_count);
  end if;

  return jsonb_build_object('created', created_count, 'updated', updated_count, 'unchanged', unchanged_count);
end
$$;

create function public.search_customers(target_company uuid, query_text text, page_number integer)
returns table (internal_id text, fields jsonb) language sql stable security invoker set search_path = '' as $$
  select c.internal_id, c.fields
  from public.customers c
  where c.company_id = target_company
    and strpos(lower(concat_ws(' ', c.internal_id, c.fields->>'Name', c.fields->>'Company Name',
      c.fields->>'Billing City', c.fields->>'Customer Location')), lower(btrim(left(query_text, 120)))) > 0
  order by c.internal_id
  limit 26 offset (greatest(0, least(page_number, 10000)) * 25)
$$;

revoke all on function public.set_netsuite_account(uuid, text),
  public.import_customers(uuid, text, jsonb, boolean), public.search_customers(uuid, text, integer)
  from public, anon, authenticated;
grant execute on function public.set_netsuite_account(uuid, text),
  public.import_customers(uuid, text, jsonb, boolean), public.search_customers(uuid, text, integer)
  to authenticated;

create or replace function public.create_company(company_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  company uuid;
  owner_role uuid;
  account_email text := private.verified_email();
begin
  if account_email is null then
    raise exception 'Verifica tu correo antes de crear una empresa.';
  end if;
  perform 1 from auth.users where id = auth.uid() for update;
  if exists (select 1 from public.company_members where user_id = auth.uid())
     or exists (select 1 from public.company_invitations
       where email = account_email and expires_at > now()) then
    raise exception 'Esta cuenta ya pertenece a una empresa o tiene una invitación pendiente.';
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

create or replace function public.accept_company_invitation(target_company uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare account_email text := private.verified_email();
begin
  if account_email is null then
    raise exception 'Verifica el correo al que se dirigió la invitación.';
  end if;
  perform 1 from auth.users where id = auth.uid() for update;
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

commit;
