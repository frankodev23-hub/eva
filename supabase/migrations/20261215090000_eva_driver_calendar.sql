begin;
set local lock_timeout='2s';

create table private.eva_driver_calendar_rollback(signature text primary key, definition text not null);
revoke all on private.eva_driver_calendar_rollback from public,anon,authenticated,service_role;
insert into private.eva_driver_calendar_rollback
select signature,pg_get_functiondef(signature::regprocedure)
from unnest(array['public.driver_route_day(uuid,date)','public.driver_route_dates(uuid,date,date)']) signature;

create function private.eva_driver_future_sheets(c uuid, first_day date, last_day date)
returns table(id uuid,route_day date,sheet jsonb,sheet_order bigint)
language sql stable set search_path='' as $$
  select f.id,f.route_day,f.sheet,f.sheet_order
  from public.driver_route_assignments a
  join public.company_members m on (m.company_id,m.user_id)=(a.company_id,a.user_id) and m.active
  join private.delivery_sheets f on f.company_id=a.company_id and f.route_day between first_day and last_day
  join private.eva_route_dispatch d on (d.company_id,d.day,d.sheet_id,d.driver_id)=(f.company_id,f.route_day,f.sheet->>'id',a.user_id)
  where (a.company_id,a.user_id)=(c,auth.uid()) and last_day-first_day between 0 and 366
    and f.route_day>(now() at time zone 'America/New_York')::date
    and private.eva_has_driver_role(c,a.user_id)
    and private.eva_driver_route_matches(c,f.route_day,f.sheet->>'id',a.route_label,f.sheet#>>'{header,driver}',a.user_id)
$$;
revoke all on function private.eva_driver_future_sheets(uuid,date,date) from public,anon,authenticated,service_role;

create or replace function public.driver_route_day(target_company uuid,target_day date)
returns table(sheet_id text,row_key text,route text,customer text,invoice text,customer_id text,fields jsonb)
language plpgsql stable security definer set search_path='' as $$
begin
  if target_day <= (now() at time zone 'America/New_York')::date then
    return query
    select s.sheet_id,s.row_key,s.route,s.customer,s.invoice,c.customer_id,c.fields
    from public.driver_delivery_stops(target_company,target_day) with ordinality s
    left join private.assigned_driver_customers(target_company,target_day) c
      on (c.sheet_id,c.row_key)=(s.sheet_id,s.row_key)
    order by s.ordinality;
  else
    return query
    select f.sheet->>'id',s.stop->>'key',f.sheet#>>'{header,route}',s.stop->>'customer',
      s.stop->>'document',null::text,
      case when c.internal_id is not null then jsonb_strip_nulls(jsonb_build_object(
        'Shipping Address',c.fields->'Shipping Address','Billing Address',c.fields->'Billing Address',
        'Phone',c.fields->'Phone','Main Phone',c.fields->'Main Phone')) end
    from private.eva_driver_future_sheets(target_company,target_day,target_day) f
    cross join lateral jsonb_array_elements(f.sheet->'rows') with ordinality s(stop,position)
    left join eva_sync.invoices i on (i.company_id,i.internal_id)=(target_company,s.stop->>'invoiceId')
    left join public.eva_transaction_archive h on (h.company_id,h.kind,h.record_id)=(target_company,'invoice',s.stop->>'invoiceId')
    left join public.customers c on (c.company_id,c.internal_id)=(target_company,coalesce(i.payload->>'customer_id',h.document->>'customerId'))
    where s.stop->>'kind'='INVOICE' and nullif(s.stop->>'key','') is not null
    order by f.id,f.sheet_order,s.position;
  end if;
end $$;

do $$
declare ddl text; closing integer;
begin
  select replace(definition,chr(13),'') into strict ddl from private.eva_driver_calendar_rollback
    where signature='public.driver_route_dates(uuid,date,date)';
  closing:=strpos(ddl,'  order by f.route_day desc');
  if closing=0 then raise exception 'Definición de calendario inesperada'; end if;
  execute substring(ddl for closing-1)||$future$
  union
  select f.route_day from private.eva_driver_future_sheets(target_company,first_day,last_day) f
  where exists(select from jsonb_array_elements(f.sheet->'rows') stop
    where stop->>'kind'='INVOICE' and nullif(stop->>'key','') is not null)
  order by route_day desc
$future$||substring(ddl from closing+length('  order by f.route_day desc'));
end $$;
commit;
