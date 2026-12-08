begin;

create or replace function public.read_eva_management_invoicing(
  target_company uuid, first_day date, last_day date
)
returns table(month date, updated_at timestamptz, invoices jsonb, source text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if coalesce(private.company_access(target_company), '') not in ('owner', 'admin') then
    raise exception 'Sin acceso a facturación histórica de la empresa.' using errcode = '42501';
  end if;
  if first_day is null or last_day is null or last_day < first_day then
    return;
  end if;

  return query
  with archived as materialized (
    select a.month, a.updated_at, a.invoices
    from public.read_eva_sales_archive(target_company, first_day, last_day) a
    where jsonb_array_length(a.invoices) > 0
  ), requested_days as (
    select day::date as day, date_trunc('month', day)::date as month_start
    from generate_series(first_day::timestamp, last_day::timestamp, interval '1 day') day
    where not exists (select 1 from archived a where a.month = date_trunc('month', day)::date)
  ), missing_dates as materialized (
    select d.id, r.day, r.month_start, d.value as original_date
    from requested_days r
    cross join lateral (
      select distinct value
      from unnest(array[
        to_char(r.day, 'YYYY-MM-DD'),
        to_char(r.day, 'MM/DD/YYYY'),
        to_char(r.day, 'FMMM/FMDD/YYYY'),
        to_char(r.day, 'MM/FMDD/YYYY'),
        to_char(r.day, 'FMMM/DD/YYYY')
      ]) as spellings(value)
    ) keys
    join eva_compact.dictionary d on d.company_id = target_company
      and d.field = 'transaction_date' and d.value = keys.value
  ), candidates as materialized (
    select d.month_start, d.day, h.doc,
      n.value as invoice_number, c.value as customer_name,
      coalesce(s.value, '') as seller_name,
      coalesce(nullif(cl.value, ''), loc.value, '') as location_name,
      coalesce(r.value, '') as route_name, d.original_date
    from missing_dates d
    cross join lateral (
      select *
      from eva_compact.sales_details_header h
      where h.company_id = target_company and h.transaction_date = d.id
      offset 0
    ) h
    join eva_compact.dictionary typ on typ.company_id = h.company_id and typ.id = h.transaction_type
    join eva_compact.dictionary cur on cur.company_id = h.company_id and cur.id = h.currency
    join eva_compact.dictionary n on n.company_id = h.company_id and n.id = h.document_number
    join eva_compact.dictionary c on c.company_id = h.company_id and c.id = h.customer_name
    left join eva_compact.dictionary s on s.company_id = h.company_id and s.id = h.sales_rep
    left join eva_compact.dictionary cl on cl.company_id = h.company_id and cl.id = h.customer_location
    left join eva_compact.dictionary loc on loc.company_id = h.company_id and loc.id = h.location
    left join eva_compact.dictionary r on r.company_id = h.company_id and r.id = h.territory
    where lower(btrim(typ.value)) = 'invoice' and upper(btrim(cur.value)) = 'USD'
      and nullif(btrim(n.value), '') is not null and nullif(btrim(c.value), '') is not null
  ), documents as (
    select c.*, l.amount
    from candidates c
    cross join lateral (
      select round(sum(li.amount) * 100) as amount
      from eva_compact.sales_details_line li
      where li.company_id = target_company and li.doc = c.doc
      having count(*) > 0 and count(li.amount) = count(*)
    ) l
    left join lateral (
      select true as conflict
      from eva_compact.sales_details_override o
      where o.company_id = target_company and o.doc = c.doc and (
        (o.fields ? 'transaction_type' and lower(btrim(o.fields->>'transaction_type')) is distinct from 'invoice')
        or (o.fields ? 'currency' and upper(btrim(o.fields->>'currency')) is distinct from 'USD')
        or (o.fields ? 'transaction_date' and btrim(o.fields->>'transaction_date') is distinct from c.original_date)
      )
      limit 1
    ) o on true
    where o.conflict is null
  )
  select a.month, a.updated_at, a.invoices, 'archive'::text from archived a
  union all
  select d.month_start, null::timestamptz,
    jsonb_agg(jsonb_build_object(
      'id', d.doc::text, 'number', d.invoice_number, 'date', d.day,
      'customer', d.customer_name, 'seller', d.seller_name,
      'location', d.location_name, 'route', d.route_name, 'amount', d.amount
    ) order by d.day, d.doc), 'compact'::text
  from documents d group by d.month_start
  order by 1;
end;
$$;

revoke all on function public.read_eva_management_invoicing(uuid, date, date) from public, anon;
grant execute on function public.read_eva_management_invoicing(uuid, date, date) to authenticated;

commit;
