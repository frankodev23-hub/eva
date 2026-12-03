begin;

alter table public.company_members add column operational_roles text[] not null default '{}'
  check (operational_roles <@ array['billing','credits_returns','collections']::text[]);
alter table public.company_invitations add column operational_roles text[] not null default '{}'
  check (operational_roles <@ array['billing','credits_returns','collections']::text[]);

create function public.invite_employee_with_roles(target_company uuid, employee_email text,
  target_role uuid, target_location text, target_sales_rep text, extra_roles text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.invite_employee_with_assignment(target_company, employee_email, target_role, target_location, target_sales_rep);
  update public.company_invitations i set operational_roles = array(select distinct unnest(extra_roles))
    where i.company_id = target_company and i.email = lower(btrim(employee_email));
end
$$;

create function public.update_employee_with_roles(target_company uuid, employee uuid,
  target_role uuid, target_location text, target_sales_rep text, employee_active boolean, extra_roles text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.update_employee_with_assignment(target_company, employee, target_role, target_location, target_sales_rep, employee_active);
  update public.company_members m set operational_roles = array(select distinct unnest(extra_roles))
    where m.company_id = target_company and m.user_id = employee;
end
$$;

create function private.copy_invited_operational_roles()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select coalesce((select i.operational_roles from public.company_invitations i
    where i.company_id = new.company_id and i.email = lower(new.email) and i.role_id = new.role_id
      and i.expires_at > now()), '{}') into new.operational_roles;
  return new;
end
$$;

create trigger copy_invited_operational_roles before insert on public.company_members
for each row execute function private.copy_invited_operational_roles();

create or replace function private.can_manage_route_catalog(target_company uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.company_members m
    join public.company_roles r on r.company_id = m.company_id and r.id = m.role_id
    left join public.departments d on d.company_id = m.company_id and d.id = m.department_id
    where m.company_id = target_company and m.user_id = auth.uid() and m.active
      and (r.access_level in ('owner','admin') or 'billing' = any(m.operational_roles)
        or lower(btrim(r.name)) in ('billing','facturación','facturacion','facturaciã³n')
        or lower(btrim(d.name)) in ('billing','facturación','facturacion','facturaciã³n'))
  )
$$;

create function public.credit_customer_choices(target_company uuid, term text)
returns table(internal_id text, fields jsonb) language sql stable security definer set search_path = '' as $$
  select c.internal_id, jsonb_build_object('Name', c.fields->'Name', 'Company Name', c.fields->'Company Name',
    'Customer Location', c.fields->'Customer Location')
  from public.customers c
  where c.company_id = target_company and char_length(btrim(term)) between 2 and 100 and private.followup_name_key(term) <> ''
    and exists (
      select 1 from public.company_members m where m.company_id = target_company
        and m.user_id = auth.uid() and m.active and 'credits_returns' = any(m.operational_roles)
    )
    and (strpos(private.followup_name_key(c.fields->>'Name'), private.followup_name_key(term)) > 0
      or strpos(private.followup_name_key(c.fields->>'Company Name'), private.followup_name_key(term)) > 0
      or c.internal_id = btrim(term))
  order by c.fields->>'Name', c.internal_id
  limit 30
$$;

revoke all on function public.invite_employee_with_roles(uuid,text,uuid,text,text,text[]),
  public.update_employee_with_roles(uuid,uuid,uuid,text,text,boolean,text[]),
  public.credit_customer_choices(uuid,text), private.copy_invited_operational_roles() from public, anon, authenticated;
grant execute on function public.invite_employee_with_roles(uuid,text,uuid,text,text,text[]),
  public.update_employee_with_roles(uuid,uuid,uuid,text,text,boolean,text[]),
  public.credit_customer_choices(uuid,text) to authenticated;

commit;
