begin;

alter table public.company_members add column additional_role_ids uuid[] not null default '{}';
alter table public.company_invitations add column additional_role_ids uuid[] not null default '{}';

create function private.valid_additional_employee_roles(target_company uuid, target_role uuid, role_ids uuid[])
returns uuid[] language plpgsql stable set search_path = '' as $$
declare valid_ids uuid[];
begin
  if exists (
    select 1 from unnest(role_ids) chosen(id)
    where chosen.id is null or not exists (
      select 1 from public.company_roles r
      where r.id = chosen.id and r.company_id = target_company and r.access_level = 'employee'
    )
  ) then raise exception 'Los roles adicionales deben ser roles de empleado de esta empresa.'; end if;
  select coalesce(array_agg(distinct chosen.id), '{}') into valid_ids
    from unnest(role_ids) chosen(id) where chosen.id <> target_role;
  return valid_ids;
end
$$;

create function public.invite_employee_with_company_roles(target_company uuid, employee_email text,
  target_role uuid, target_location text, target_sales_rep text, extra_roles text[], additional_role_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare validated uuid[];
begin
  perform public.invite_employee_with_roles(target_company, employee_email, target_role, target_location, target_sales_rep, extra_roles);
  validated := private.valid_additional_employee_roles(target_company, target_role, additional_role_ids);
  update public.company_invitations i set additional_role_ids = validated
    where i.company_id = target_company and i.email = lower(btrim(employee_email));
end
$$;

create function public.update_employee_with_company_roles(target_company uuid, employee uuid,
  target_role uuid, target_location text, target_sales_rep text, employee_active boolean, extra_roles text[], additional_role_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare validated uuid[];
begin
  perform public.update_employee_with_roles(target_company, employee, target_role, target_location, target_sales_rep, employee_active, extra_roles);
  validated := private.valid_additional_employee_roles(target_company, target_role, additional_role_ids);
  update public.company_members m set additional_role_ids = validated
    where m.company_id = target_company and m.user_id = employee;
end
$$;

create or replace function private.copy_invited_operational_roles()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select coalesce(i.operational_roles, '{}'), coalesce(i.additional_role_ids, '{}')
    into new.operational_roles, new.additional_role_ids
    from public.company_invitations i where i.company_id = new.company_id
      and i.email = lower(new.email) and i.role_id = new.role_id and i.expires_at > now();
  new.operational_roles := coalesce(new.operational_roles, '{}');
  new.additional_role_ids := coalesce(new.additional_role_ids, '{}');
  return new;
end
$$;

revoke all on function private.valid_additional_employee_roles(uuid,uuid,uuid[]),
  public.invite_employee_with_company_roles(uuid,text,uuid,text,text,text[],uuid[]),
  public.update_employee_with_company_roles(uuid,uuid,uuid,text,text,boolean,text[],uuid[]) from public, anon, authenticated;
grant execute on function public.invite_employee_with_company_roles(uuid,text,uuid,text,text,text[],uuid[]),
  public.update_employee_with_company_roles(uuid,uuid,uuid,text,text,boolean,text[],uuid[]) to authenticated;

commit;
