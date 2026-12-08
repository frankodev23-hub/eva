begin;

create table eva_compact.sales_reporting_chunks (
  company_id uuid not null references public.companies(id) on delete cascade,
  month_start date not null,
  from_day date not null,
  to_day date not null,
  block_count bigint not null,
  last_block_at timestamptz,
  invoices jsonb not null,
  has_archive boolean not null,
  primary key (company_id, month_start, from_day)
);
revoke all on eva_compact.sales_reporting_chunks from public, anon, authenticated;

create function public.step_eva_sales_reporting_month(target_company uuid, target_month date, span_days integer)
returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
declare
  end_month date := (target_month + interval '1 month - 1 day')::date;
  first_missing date;
  last_day date;
  block_total bigint;
  last_commit timestamptz;
  actual_total bigint;
  actual_commit timestamptz;
begin
  if coalesce(private.company_access(target_company), '') not in ('owner', 'admin') then
    raise exception 'Sin acceso a facturación histórica de la empresa.' using errcode = '42501';
  end if;
  if target_month is null or extract(day from target_month) <> 1
    or span_days is null or span_days not between 1 and 7 then
    raise exception 'Mes o tamaño de tramo inválido.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(target_company::text || ':' || target_month::text, 46000));

  select count(*), max(b.committed_at) into block_total, last_commit
  from eva_compact.import_blocks b
  where b.company_id = target_company and b.source = 'salesDetails'
    and b.date_from <= end_month and b.date_to >= target_month;

  if exists (
    select 1 from eva_compact.sales_reporting_months s
    where s.company_id = target_company and s.month_start = target_month
      and s.block_count = block_total and s.last_block_at is not distinct from last_commit
  ) then return true; end if;

  delete from eva_compact.sales_reporting_chunks s
  where s.company_id = target_company and s.month_start = target_month
    and (s.block_count <> block_total or s.last_block_at is distinct from last_commit);

  select coalesce(max(s.to_day) + 1, target_month) into first_missing
  from eva_compact.sales_reporting_chunks s
  where s.company_id = target_company and s.month_start = target_month;

  if first_missing <= end_month then
    last_day := least(first_missing + span_days - 1, end_month);
    insert into eva_compact.sales_reporting_chunks
      (company_id, month_start, from_day, to_day, block_count, last_block_at, invoices, has_archive)
    select target_company, target_month, first_missing, last_day, block_total, last_commit,
      coalesce(jsonb_agg(i.invoice) filter (where r.source = 'compact'), '[]'::jsonb),
      coalesce(bool_or(r.source = 'archive'), false)
    from public.read_eva_management_invoicing(target_company, first_missing, last_day) r
    left join lateral jsonb_array_elements(r.invoices) i(invoice) on true;

    if last_day < end_month then return false; end if;
  end if;

  select count(*), max(b.committed_at) into actual_total, actual_commit
  from eva_compact.import_blocks b
  where b.company_id = target_company and b.source = 'salesDetails'
    and b.date_from <= end_month and b.date_to >= target_month;
  if actual_total <> block_total or actual_commit is distinct from last_commit then
    return false;
  end if;

  insert into eva_compact.sales_reporting_months(company_id, month_start, block_count, last_block_at, invoices)
  select target_company, target_month, block_total, last_commit,
    coalesce(jsonb_agg(i.invoice order by s.from_day, i.ordinality) filter (where i.invoice is not null), '[]'::jsonb)
  from eva_compact.sales_reporting_chunks s
  left join lateral jsonb_array_elements(s.invoices) with ordinality i(invoice, ordinality) on true
  where s.company_id = target_company and s.month_start = target_month
  having not coalesce(bool_or(s.has_archive), false)
  on conflict (company_id, month_start) do update
    set block_count = excluded.block_count, last_block_at = excluded.last_block_at,
        invoices = excluded.invoices, built_at = excluded.built_at;

  delete from eva_compact.sales_reporting_chunks s
  where s.company_id = target_company and s.month_start = target_month;
  return true;
end;
$$;

revoke all on function public.step_eva_sales_reporting_month(uuid, date, integer) from public, anon;
grant execute on function public.step_eva_sales_reporting_month(uuid, date, integer) to authenticated;

commit;
