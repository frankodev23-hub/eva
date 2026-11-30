begin;

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

create function private.customer_search_score(needle text, candidate text)
returns real language sql stable set search_path = '' as $$
  with normalized as (
    select private.followup_name_key(needle) as q, private.followup_name_key(candidate) as c
  )
  select case
    when q = '' or c = '' then 0
    when q = c then 1
    when replace(q, ' ', '') = replace(c, ' ', '') then 0.98
    when length(q) >= 5 and regexp_replace(q, '([[:alpha:]])\1+', '\1', 'g')
       = regexp_replace(c, '([[:alpha:]])\1+', '\1', 'g') then 0.96
    when strpos(' ' || c || ' ', ' ' || q || ' ') > 0 then 0.93
    when length(q) < 4 then case when strpos(c, q) > 0 then 0.8 else 0 end
    else greatest(
      extensions.similarity(q, c),
      extensions.word_similarity(q, c) * 0.89,
      case when strpos(c, q) > 0 then 0.86 else 0 end
    )
  end::real from normalized
$$;

create function private.catalog_search_score(needle text, customer_id text, fields jsonb)
returns real language sql stable set search_path = '' as $$
  select greatest(
    private.customer_search_score(needle, customer_id),
    private.customer_search_score(needle, fields->>'Company Name'),
    private.customer_search_score(needle, fields->>'Name'),
    private.customer_search_score(needle, fields->>'Billing City'),
    private.customer_search_score(needle, fields->>'Customer Location'),
    private.customer_search_score(needle, fields->>'CAD Territory'),
    private.customer_search_score(needle, fields->>'Phone'),
    private.customer_search_score(needle, fields->>'Sales Rep'),
    private.customer_search_score(needle, fields->>'Terms')
  )
$$;

create or replace function public.search_customers(target_company uuid, query_text text, page_number integer)
returns table (internal_id text, fields jsonb) language sql stable security definer set search_path = '' as $$
  select c.internal_id, c.fields
  from public.customers c
  cross join lateral (select private.catalog_search_score(left(query_text, 120), c.internal_id, c.fields) as score) ranked
  where c.company_id = target_company and private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key)
    and (private.followup_name_key(query_text) = '' or ranked.score >= 0.40)
  order by ranked.score desc, c.internal_id
  limit 26 offset (greatest(0, least(page_number, 10000)) * 25)
$$;

create or replace function public.shared_customer_catalog(target_company uuid, query_text text, page_number integer)
returns table (internal_id text, fields jsonb) language sql stable security definer set search_path = '' as $$
  select c.internal_id, jsonb_strip_nulls(jsonb_build_object(
    'Name', c.fields->'Name', 'Company Name', c.fields->'Company Name',
    'CAD Territory', c.fields->'CAD Territory', 'Customer Location', c.fields->'Customer Location',
    'Phone', c.fields->'Phone', 'Terms', c.fields->'Terms', 'Sales Rep', c.fields->'Sales Rep'))
  from public.customers c
  cross join lateral (select private.catalog_search_score(left(query_text, 120), c.internal_id, c.fields) as score) ranked
  where c.company_id = target_company and private.company_access(target_company) is not null
    and (private.followup_name_key(query_text) = '' or ranked.score >= 0.40)
  order by ranked.score desc, c.internal_id
  limit 26 offset (greatest(0, least(page_number, 10000)) * 25)
$$;

drop function public.find_followup_customers(uuid, text);

create function public.find_followup_customers(target_company uuid, customer_name text)
returns table (internal_id text, name text, phone text, exact boolean, score real)
language sql stable security definer set search_path = '' as $$
  select c.internal_id,
    coalesce(nullif(c.fields->>'Company Name', ''), nullif(c.fields->>'Name', ''), 'Cliente ' || c.internal_id),
    coalesce(nullif(c.fields->>'Phone', ''), nullif(c.fields->>'Office Phone', '')),
    ranked.score = 1,
    ranked.score
  from public.customers c
  cross join lateral (select greatest(
    private.customer_search_score(left(customer_name, 120), c.fields->>'Company Name'),
    private.customer_search_score(left(customer_name, 120), c.fields->>'Name')
  ) as score) ranked
  where c.company_id = target_company and private.company_access(target_company) is not null
    and ranked.score >= 0.55
  order by ranked.score desc, c.internal_id
  limit 26
$$;

create function public.business_dashboard(target_company uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.company_access(target_company) in ('owner', 'admin') then
    jsonb_build_object(
      'customers', (select count(*) from public.customers c where c.company_id = target_company),
      'employees', count(*) filter (where m.active and r.access_level <> 'owner'),
      'sales', count(*) filter (where m.active and private.role_assignment(r.name) = 'sales'),
      'drivers', count(*) filter (where m.active and private.role_assignment(r.name) = 'driver'),
      'sales_unassigned', count(*) filter (where m.active and private.role_assignment(r.name) = 'sales' and m.sales_rep is null),
      'inactive', count(*) filter (where not m.active),
      'pending', (select count(*) from public.company_invitations i
        where i.company_id = target_company and i.expires_at > now()),
      'last_import', (select jsonb_build_object('name', i.file_name, 'date', i.imported_at)
        from public.customer_imports i where i.company_id = target_company order by i.imported_at desc limit 1)
    ) end
  from public.company_members m
  join public.company_roles r on r.company_id = m.company_id and r.id = m.role_id
  where m.company_id = target_company
$$;

revoke all on function public.business_dashboard(uuid) from public, anon, authenticated;
grant execute on function public.business_dashboard(uuid) to authenticated;

create function public.followup_month_counts(target_company uuid, range_start timestamptz, range_end timestamptz,
  browser_timezone text, only_mine boolean)
returns table (event_day date, event_count bigint) language sql stable security invoker set search_path = '' as $$
  select (f.due_at at time zone browser_timezone)::date, count(*)
  from public.customer_followups f
  where f.company_id = target_company and f.kind = 'activity'
    and f.due_at >= range_start and f.due_at < range_end
    and (not only_mine or f.assignee_id = auth.uid())
  group by 1
  order by 1
$$;

revoke all on function public.followup_month_counts(uuid, timestamptz, timestamptz, text, boolean)
  from public, anon, authenticated;
grant execute on function public.followup_month_counts(uuid, timestamptz, timestamptz, text, boolean) to authenticated;

revoke all on function private.customer_search_score(text, text), private.catalog_search_score(text, text, jsonb),
  public.find_followup_customers(uuid, text) from public, anon, authenticated;
grant execute on function public.find_followup_customers(uuid, text) to authenticated;

commit;
