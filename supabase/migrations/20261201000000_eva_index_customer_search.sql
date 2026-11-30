begin;

create function private.catalog_index_text(customer_id text, fields jsonb)
returns text language sql immutable set search_path = '' as $$
  select private.followup_name_key(
    customer_id || ' ' || coalesce(fields->>'Name', '') || ' ' || coalesce(fields->>'Company Name', '')
    || ' ' || coalesce(fields->>'Billing City', '') || ' ' || coalesce(fields->>'Customer Location', '')
    || ' ' || coalesce(fields->>'CAD Territory', '') || ' ' || coalesce(fields->>'Phone', '')
    || ' ' || regexp_replace(coalesce(fields->>'Phone', ''), '[^0-9]', '', 'g')
    || ' ' || coalesce(fields->>'Sales Rep', '') || ' ' || coalesce(fields->>'Terms', ''))
$$;

create index customers_catalog_text_trgm
  on public.customers using gin (private.catalog_index_text(internal_id, fields) extensions.gin_trgm_ops);

create function private.catalog_customer_page(target_company uuid, query_text text, page_number integer, full_access boolean)
returns table (internal_id text, fields jsonb) language plpgsql stable security definer set search_path = '' as $$
declare
  needle text := private.followup_name_key(left(query_text, 120));
  result_offset integer := greatest(0, least(page_number, 10000)) * 25;
begin
  if private.company_access(target_company) is null then
    return;
  end if;

  if needle = '' then
    return query select c.internal_id, c.fields
      from public.customers c
      where c.company_id = target_company
        and (not full_access or private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key))
      order by c.internal_id limit 26 offset result_offset;
    return;
  end if;

  return query
    with candidates as materialized (
      select c.internal_id, c.fields
      from public.customers c
      where c.company_id = target_company
        and (
          private.catalog_index_text(c.internal_id, c.fields) like '%' || needle || '%'
          or (length(needle) >= 4 and private.catalog_index_text(c.internal_id, c.fields)
            operator(extensions.%>) needle)
        )
        and (not full_access or private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key))
    ), scored as materialized (
      select c.internal_id, c.fields,
        private.catalog_search_score(needle, c.internal_id, c.fields) as score
      from candidates c
    )
    select c.internal_id, c.fields from scored c
    where c.score >= 0.40
    order by c.score desc, c.internal_id limit 26 offset result_offset;
end
$$;

create or replace function public.search_customers(target_company uuid, query_text text, page_number integer)
returns table (internal_id text, fields jsonb) language sql stable security definer set search_path = '' as $$
  select c.internal_id, c.fields
  from private.catalog_customer_page(target_company, query_text, page_number, true) c
$$;

create or replace function public.shared_customer_catalog(target_company uuid, query_text text, page_number integer)
returns table (internal_id text, fields jsonb) language sql stable security definer set search_path = '' as $$
  select c.internal_id, jsonb_strip_nulls(jsonb_build_object(
    'Name', c.fields->'Name', 'Company Name', c.fields->'Company Name',
    'CAD Territory', c.fields->'CAD Territory', 'Customer Location', c.fields->'Customer Location',
    'Phone', c.fields->'Phone', 'Terms', c.fields->'Terms', 'Sales Rep', c.fields->'Sales Rep'))
  from private.catalog_customer_page(target_company, query_text, page_number, false) c
$$;

revoke all on function private.catalog_index_text(text, jsonb),
  private.catalog_customer_page(uuid, text, integer, boolean) from public, anon, authenticated;

commit;
