begin;

insert into public.company_roles(company_id,name,access_level)
select company.id,role.name,'employee' from public.companies company
cross join (values ('Ventas General'),('Vendedor')) role(name)
on conflict (company_id,lower(name)) do nothing;

-- Move both main and additional role references before removing the old roles.
-- Old “Ventas” accounts were individual sellers in the previous release.
do $$
declare mapping record;
begin
  for mapping in
    select legacy.company_id,legacy.id as old_id,canonical.id as new_id
    from public.company_roles legacy join public.company_roles canonical on canonical.company_id=legacy.company_id
      and lower(canonical.name)=case lower(legacy.name) when 'venta' then 'ventas general' else 'vendedor' end
    where legacy.access_level='employee' and canonical.access_level='employee'
      and lower(legacy.name) in ('venta','ventas')
  loop
    update public.company_members set role_id=case when role_id=mapping.old_id then mapping.new_id else role_id end,
      additional_role_ids=array(select distinct replacement from unnest(array_replace(additional_role_ids,mapping.old_id,mapping.new_id)) replacement
        where replacement<>case when role_id=mapping.old_id then mapping.new_id else role_id end)
      where company_id=mapping.company_id and (role_id=mapping.old_id or mapping.old_id=any(additional_role_ids));
    update public.company_invitations set role_id=case when role_id=mapping.old_id then mapping.new_id else role_id end,
      additional_role_ids=array(select distinct replacement from unnest(array_replace(additional_role_ids,mapping.old_id,mapping.new_id)) replacement
        where replacement<>case when role_id=mapping.old_id then mapping.new_id else role_id end)
      where company_id=mapping.company_id and (role_id=mapping.old_id or mapping.old_id=any(additional_role_ids));
    delete from public.company_roles where company_id=mapping.company_id and id=mapping.old_id;
  end loop;
end
$$;


create or replace function private.role_assignment(name text)
returns text language sql immutable set search_path = '' as $$
  select case
    when lower(btrim(name)) in ('ventas general','sales','administrador de ventas','sales manager') then 'sales_management'
    when lower(btrim(name)) in ('vendedor', 'vendedores', 'sales rep', 'sales representative') then 'sales'
    when lower(btrim(name)) in ('conductor', 'conductores', 'driver', 'drivers') then 'driver'
    else 'location' end
$$;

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
    values (company, 'Administrador', 'admin'), (company, 'Ventas General', 'employee'), (company, 'Vendedor', 'employee'),
           (company, 'Cuentas por Cobrar', 'employee'), (company, 'Secretaría', 'employee'),
           (company, 'Facturación', 'employee'), (company, 'Despacho', 'employee'),
           (company, 'Conductor', 'employee');
  insert into public.company_members (company_id, user_id, email, role_id)
    values (company, auth.uid(), account_email, owner_role);
  return company;
end
$$;

create or replace function private.field_workspace(target_company uuid)
returns text language sql stable security definer set search_path='' as $$
  select case
    when r.access_level in ('owner','admin') then 'management'
    when private.role_assignment(r.name)='driver' then 'driver'
    when private.role_assignment(r.name)='sales_management' or exists(
      select 1 from public.company_roles extra where extra.company_id=m.company_id
        and extra.id=any(m.additional_role_ids) and private.role_assignment(extra.name)='sales_management') then 'management'
    when private.role_assignment(r.name)='sales' or exists(
      select 1 from public.company_roles extra where extra.company_id=m.company_id
        and extra.id=any(m.additional_role_ids) and private.role_assignment(extra.name)='sales') then 'seller'
    else 'other' end
  from public.company_members m join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
  where m.company_id=target_company and m.user_id=auth.uid() and m.active
$$;


create function public.admin_driver_route_history(target_company uuid, first_day date, last_day date,
  driver_filter text, page_number integer)
returns table(route_day date,sheet_id text,sheet_name text,driver text,route text,vehicle text,stops integer)
language sql stable security definer set search_path='' as $$
  select f.route_date,sheet->>'id',coalesce(sheet->>'name',f.name),sheet#>>'{header,driver}',
    sheet#>>'{header,route}',sheet#>>'{header,vehicle}',
    (select count(*)::integer from jsonb_array_elements(sheet->'rows') stop where stop->>'kind'='INVOICE')
  from public.billing_route_folders f
  cross join lateral jsonb_array_elements(f.sheets) with ordinality sheets(sheet,position)
  where private.is_location_admin(target_company) and f.company_id=target_company
    and f.route_date between first_day and last_day and last_day-first_day between 0 and 366
    and nullif(btrim(sheet#>>'{header,driver}'),'') is not null
    and (coalesce(btrim(driver_filter),'')='' or strpos(lower(sheet#>>'{header,driver}'),lower(btrim(driver_filter)))>0)
  order by f.route_date desc,f.id,sheets.position
  limit 51 offset greatest(0,least(page_number,10000))*50
$$;
revoke all on function public.admin_driver_route_history(uuid,date,date,text,integer) from public,anon,authenticated;
grant execute on function public.admin_driver_route_history(uuid,date,date,text,integer) to authenticated;

commit;
