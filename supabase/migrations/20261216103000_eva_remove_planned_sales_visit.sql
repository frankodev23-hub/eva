begin;

create function public.eva_remove_planned_sales_visit(c uuid, d date, v uuid)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare target public.sales_route_visits%rowtype; viewer record;
begin
  select * into viewer from private.eva_employee_permissions(c,auth.uid());
  if viewer.sales_rep_key is null or coalesce(cardinality(viewer.locations),0)=0
    or private.field_workspace(c) is distinct from 'seller' then
    raise exception using errcode='42501',message='Visita fuera del rutero autorizado.';
  end if;

  select * into target from public.sales_route_visits x
  where (x.company_id,x.visit_date,x.id)=(c,d,v)
    and private.location_key(x.location)=any(viewer.locations)
    and private.sales_visit_access(c,x.seller,x.location,true)
    and exists (select from public.customers k where (k.company_id,k.internal_id)=(c,x.customer_id)
      and k.sales_rep_key=viewer.sales_rep_key and k.location_key=any(viewer.locations))
  for update;
  if not found then
    raise exception using errcode='42501',message='Visita fuera del rutero autorizado.';
  end if;

  if d < (now() at time zone 'America/New_York')::date or target.outcome<>'planned'
    or target.payment<>'pending' or target.amount is not null or target.needs_followup
    or btrim(target.notes)<>'' then
    raise exception using errcode='23514',message='Solo se pueden retirar visitas pendientes sin actividad registrada.';
  end if;

  delete from public.sales_route_visits x where x.id=target.id;
  -- Existing visit_order values continue to determine the relative order.
  -- The order can contain gaps, as it already can after edits to a planning.
  return true;
end $$;

revoke all on function public.eva_remove_planned_sales_visit(uuid,date,uuid) from public,anon,authenticated,service_role;
grant execute on function public.eva_remove_planned_sales_visit(uuid,date,uuid) to authenticated;
notify pgrst,'reload schema';
commit;