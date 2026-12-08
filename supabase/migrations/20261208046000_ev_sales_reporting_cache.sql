begin;

create table eva_compact.sales_reporting_months (
  company_id uuid not null references public.companies(id) on delete cascade,
  month_start date not null,
  block_count bigint not null,
  last_block_at timestamptz,
  invoices jsonb not null,
  built_at timestamptz not null default clock_timestamp(),
  primary key (company_id, month_start)
);

revoke all on eva_compact.sales_reporting_months from public, anon, authenticated;

create function public.refresh_eva_sales_reporting_month(target_company uuid, target_month date)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  end_month date := (target_month + interval '1 month - 1 day')::date;
begin
  if coalesce(private.company_access(target_company), '') not in ('owner', 'admin') then
    raise exception 'Sin acceso a facturación histórica de la empresa.' using errcode = '42501';
  end if;
  if target_month is null or extract(day from target_month) <> 1 then
    raise exception 'El parámetro debe ser el primer día del mes.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(target_company::text || ':' || target_month::text, 46000));

  -- The import markers and compact rows are read from the same statement snapshot.
  with marks as materialized (
    select count(*) as n, max(b.committed_at) as last_seen
    from eva_compact.import_blocks b
    where b.company_id = target_company and b.source = 'salesDetails'
      and b.date_from <= end_month and b.date_to >= target_month
  ), needed as materialized (
    select *
    from marks m
    where not exists (
      select 1 from eva_compact.sales_reporting_months s
      where s.company_id = target_company and s.month_start = target_month
        and s.block_count = m.n and s.last_block_at is not distinct from m.last_seen
    )
  ), calculated as materialized (
    select n.n, n.last_seen, r.source, r.invoices
    from needed n
    left join lateral public.read_eva_management_invoicing(target_company, target_month, end_month) r
      on true
  )
  insert into eva_compact.sales_reporting_months(company_id, month_start, block_count, last_block_at, invoices)
  select target_company, target_month, n, last_seen, coalesce(invoices, '[]'::jsonb)
  from calculated
  where source is distinct from 'archive'
  on conflict (company_id, month_start) do update
    set block_count = excluded.block_count, last_block_at = excluded.last_block_at,
        invoices = excluded.invoices, built_at = excluded.built_at;
end;
$$;

create function public.read_eva_sales_reporting(target_company uuid, first_day date, last_day date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if coalesce(private.company_access(target_company), '') not in ('owner', 'admin') then
    raise exception 'Sin acceso a facturación histórica de la empresa.' using errcode = '42501';
  end if;
  if first_day is null or last_day is null or last_day < first_day then
    return '{"months":[],"pending":[]}'::jsonb;
  end if;

  return (
    with archived as materialized (
      select a.month, a.updated_at, a.invoices
      from public.read_eva_sales_archive(target_company, date_trunc('month', first_day)::date, (date_trunc('month', last_day) + interval '1 month - 1 day')::date) a
      where jsonb_array_length(a.invoices) > 0
    ), months as (
      select m.value::date as month_start, (m.value + interval '1 month - 1 day')::date as month_end
      from generate_series(date_trunc('month', first_day), date_trunc('month', last_day), interval '1 month') m(value)
      where not exists (select 1 from archived a where a.month = m.value::date)
    ), inspected as materialized (
      select m.*, s.invoices, s.built_at,
        marks.n = 0 or (s.month_start is not null and s.block_count = marks.n
          and s.last_block_at is not distinct from marks.last_seen) as ready
      from months m
      cross join lateral (
        select count(*) as n, max(b.committed_at) as last_seen
        from eva_compact.import_blocks b
        where b.company_id = target_company and b.source = 'salesDetails'
          and b.date_from <= m.month_end and b.date_to >= m.month_start
      ) marks
      left join eva_compact.sales_reporting_months s
        on s.company_id = target_company and s.month_start = m.month_start
    ), available as (
      select a.month, a.updated_at, a.invoices, 'archive'::text as source from archived a
      union all
      select i.month_start, i.built_at, i.invoices, 'compact' from inspected i where i.ready
    )
    select jsonb_build_object(
      'months', coalesce((select jsonb_agg(to_jsonb(a) order by a.month) from available a
        where jsonb_array_length(a.invoices) > 0), '[]'::jsonb),
      'pending', coalesce((select jsonb_agg(i.month_start order by i.month_start)
        from inspected i where not i.ready), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.refresh_eva_sales_reporting_month(uuid, date) from public, anon;
revoke all on function public.read_eva_sales_reporting(uuid, date, date) from public, anon;
grant execute on function public.refresh_eva_sales_reporting_month(uuid, date) to authenticated;
grant execute on function public.read_eva_sales_reporting(uuid, date, date) to authenticated;

commit;
