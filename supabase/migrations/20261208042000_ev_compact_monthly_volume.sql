begin;

create function public.ev_compact_monthly_volume(target_company uuid, target_year integer)
returns table(month date, source text, document_count bigint, days_confirmed integer)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if coalesce(private.company_access(target_company), '') not in ('owner', 'admin') then
    raise exception 'Sin acceso al histórico de la empresa.' using errcode = '42501';
  end if;
  if target_year is null or target_year not between 2020 and 9998 then
    raise exception 'Año fuera del histórico disponible.' using errcode = '22023';
  end if;

  return query
  with bounds as (
    select make_date(target_year, 1, 1) as first_day,
           make_date(target_year + 1, 1, 1) as end_day
  ), dates as materialized (
    select d.id,
      case
        when btrim(d.value) ~ ('^' || target_year || '-(0[1-9]|1[0-2])-[0-9]{2}$')
          then make_date(target_year, substring(btrim(d.value), 6, 2)::integer, 1)
        when btrim(d.value) ~ ('^(0?[1-9]|1[0-2])/[0-9]{1,2}/' || target_year || '$')
          then make_date(target_year, split_part(btrim(d.value), '/', 1)::integer, 1)
      end as month_start
    from eva_compact.dictionary d
    where d.company_id = target_company
      and d.field in ('transaction_date', 'order_date', 'fulfillment_date')
  ), volumes as (
    select d.month_start, 'salesDetails'::text as kind, count(*) as total
    from dates d join eva_compact.sales_details_header h
      on h.company_id = target_company and h.transaction_date = d.id
    where d.month_start is not null group by d.month_start
    union all
    select d.month_start, 'salesOrders', count(*)
    from dates d join eva_compact.sales_orders_header h
      on h.company_id = target_company and h.order_date = d.id
    where d.month_start is not null group by d.month_start
    union all
    select d.month_start, 'fulfillments', count(*)
    from dates d join eva_compact.item_fulfillments_header h
      on h.company_id = target_company and h.fulfillment_date = d.id
    where d.month_start is not null group by d.month_start
  ), coverage as (
    select date_trunc('month', day.value)::date as month_start, b.source as kind,
      count(distinct day.value)::integer as days
    from bounds w
    join eva_compact.import_blocks b on b.company_id = target_company
      and b.date_from < w.end_day and b.date_to >= w.first_day
      and b.source in ('salesDetails', 'salesOrders', 'fulfillments')
    cross join lateral generate_series(
      greatest(b.date_from, w.first_day)::timestamp,
      least(b.date_to, w.end_day - 1)::timestamp, interval '1 day'
    ) as day(value)
    group by 1, 2
  )
  select make_date(target_year, m.number, 1), s.kind,
    coalesce(v.total, 0), coalesce(c.days, 0)
  from generate_series(1, 12) as m(number)
  cross join (values ('salesDetails'), ('salesOrders'), ('fulfillments')) as s(kind)
  left join volumes v on v.month_start = make_date(target_year, m.number, 1) and v.kind = s.kind
  left join coverage c on c.month_start = make_date(target_year, m.number, 1) and c.kind = s.kind
  order by 1, 2;
end;
$$;

revoke all on function public.ev_compact_monthly_volume(uuid, integer) from public, anon;
grant execute on function public.ev_compact_monthly_volume(uuid, integer) to authenticated;

commit;
