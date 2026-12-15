begin;
create function public.eva_unassigned_route_sheet_page(c uuid, first_day date, last_day date, page integer)
returns table(day date,sheet_id text,sheet_name text,route text,documents bigint)
language sql stable security definer set search_path='' set statement_timeout='4s' as $$
  with viewer as materialized (
    select p.access_level in ('owner','admin') admin,p.locations,p.collections
    from private.eva_employee_permissions(c,auth.uid()) p
    where p.access_level in ('owner','admin') or (p.collections and cardinality(p.locations)>0)
  )
  select f.route_day,f.sheet->>'id',f.sheet->>'name',f.sheet#>>'{header,route}',counts.documents
  from viewer v
  join private.delivery_sheets f on f.company_id=c and f.route_day between first_day and last_day
  cross join lateral (
    select count(*) documents
    from jsonb_array_elements(f.sheet->'rows') doc
    left join public.customers x on (x.company_id,x.internal_id)=(c,private.eva_delivery_document_customer(c,doc))
    where doc->>'kind' in ('INVOICE','CREDIT') and (v.admin or x.location_key=any(v.locations))
  ) counts
  where last_day-first_day between 0 and 31 and page between 0 and 4000
    and (v.admin or counts.documents>0)
    and not exists(select from private.eva_route_dispatch d where (d.company_id,d.day,d.sheet_id)=(c,f.route_day,f.sheet->>'id'))
  order by f.route_day desc,f.id,f.sheet_order
  limit 26 offset least(greatest(page,0),4000)*25
$$;
revoke all on function public.eva_unassigned_route_sheet_page(uuid,date,date,integer) from public,anon,authenticated,service_role;
grant execute on function public.eva_unassigned_route_sheet_page(uuid,date,date,integer) to authenticated;
notify pgrst,'reload schema';
commit;
