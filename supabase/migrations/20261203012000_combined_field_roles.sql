begin;
create or replace function public.invite_employee_with_locations(target_company uuid, employee_email text,
  target_role uuid, target_location text, target_sales_rep text, extra_roles text[], additional_role_ids uuid[], additional_locations text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.invite_employee_with_company_roles(target_company, employee_email, target_role, target_location,
    target_sales_rep, extra_roles, additional_role_ids);
  update public.company_invitations i
  set sales_rep = case when nullif(btrim(target_sales_rep),'') is not null and
    exists(select 1 from public.company_roles r where r.company_id=target_company and r.id=any(invite_employee_with_locations.additional_role_ids)
      and private.role_assignment(r.name)='sales') then private.resolve_sales_rep(target_company,target_sales_rep,null)
    else i.sales_rep end,
  additional_locations = private.resolve_additional_locations(target_company, target_location, invite_employee_with_locations.additional_locations)
  where i.company_id = target_company and i.email = lower(btrim(employee_email));
end
$$;

create or replace function public.update_employee_with_locations(target_company uuid, employee uuid, target_role uuid,
  target_location text, target_sales_rep text, employee_active boolean, extra_roles text[], additional_role_ids uuid[], additional_locations text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.update_employee_with_company_roles(target_company, employee, target_role, target_location,
    target_sales_rep, employee_active, extra_roles, additional_role_ids);
  update public.company_members m
  set sales_rep = case when nullif(btrim(target_sales_rep),'') is not null and
    exists(select 1 from public.company_roles r where r.company_id=target_company
      and r.id=any(update_employee_with_locations.additional_role_ids) and private.role_assignment(r.name)='sales')
      then private.resolve_sales_rep(target_company,target_sales_rep,m.sales_rep)
    else m.sales_rep end,
  additional_locations = private.resolve_additional_locations(target_company, target_location, update_employee_with_locations.additional_locations)
  where m.company_id = target_company and m.user_id = employee;
end
$$;

create or replace function public.driver_delivery_stops(target_company uuid, target_day date)
returns table (sheet_id text, row_key text, route text, customer text, invoice text,
  outcome text, payment text, amount numeric, notes text, returned boolean, complaint boolean)
language sql stable security definer set search_path='' as $$
  select sheet->>'id', stop->>'key', sheet#>>'{header,route}', stop->>'customer', stop->>'document',
    result.outcome,result.payment,result.amount,result.notes,result.returned,result.complaint
  from public.driver_route_assignments a
  join public.company_members m on m.company_id=a.company_id and m.user_id=a.user_id and m.active
  join public.billing_route_folders f on f.company_id=a.company_id and f.route_date=target_day
  cross join lateral jsonb_array_elements(f.sheets) sheet
  cross join lateral jsonb_array_elements(sheet->'rows') stop
  left join public.driver_delivery_results result on result.company_id=f.company_id and result.driver_id=a.user_id
    and result.delivery_day=f.route_date and result.sheet_id=sheet->>'id' and result.row_key=stop->>'key'
  where a.company_id=target_company and a.user_id=auth.uid()
    and exists(select 1 from public.company_roles r where r.company_id=m.company_id
      and (r.id=m.role_id or r.id=any(m.additional_role_ids)) and private.role_assignment(r.name)='driver')
    and sheet#>>'{header,driver}'=a.route_label and stop->>'kind'='INVOICE'
    and nullif(stop->>'key','') is not null and nullif(sheet->>'id','') is not null
$$;

commit;
