begin;

create function public.customer_catalog_filter_options(target_company uuid, shared_catalog boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  with visible as materialized (
    select c.fields from public.customers c
    where c.company_id=target_company and private.company_access(target_company) is not null
      and (shared_catalog or private.can_read_customer(c.company_id,c.location_key,c.sales_rep_key))
  )
  select jsonb_build_object(
    'location', coalesce(jsonb_agg(distinct btrim(fields->>'Customer Location') order by btrim(fields->>'Customer Location'))
      filter (where nullif(btrim(fields->>'Customer Location'),'') is not null), '[]'::jsonb),
    'route', coalesce(jsonb_agg(distinct btrim(fields->>'CAD Territory') order by btrim(fields->>'CAD Territory'))
      filter (where nullif(btrim(fields->>'CAD Territory'),'') is not null), '[]'::jsonb),
    'seller', coalesce(jsonb_agg(distinct btrim(fields->>'Sales Rep') order by btrim(fields->>'Sales Rep'))
      filter (where nullif(btrim(fields->>'Sales Rep'),'') is not null), '[]'::jsonb),
    'terms', coalesce(jsonb_agg(distinct btrim(fields->>'Terms') order by btrim(fields->>'Terms'))
      filter (where nullif(btrim(fields->>'Terms'),'') is not null), '[]'::jsonb)
  ) from visible
$$;

create function public.filtered_customer_catalog(target_company uuid, query_text text, page_number integer,
  shared_catalog boolean, filter_location text, filter_route text, filter_seller text, filter_terms text)
returns table (internal_id text, fields jsonb)
language sql stable security definer set search_path = '' as $$
  with input as (select private.followup_name_key(left(coalesce(query_text,''),120)) as needle),
  candidates as materialized (
    select c.internal_id,c.fields,input.needle
    from public.customers c cross join input
    where c.company_id=target_company and private.company_access(target_company) is not null
      and (shared_catalog or private.can_read_customer(c.company_id,c.location_key,c.sales_rep_key))
      and (coalesce(filter_location,'')='' or btrim(c.fields->>'Customer Location')=filter_location)
      and (coalesce(filter_route,'')='' or btrim(c.fields->>'CAD Territory')=filter_route)
      and (coalesce(filter_seller,'')='' or btrim(c.fields->>'Sales Rep')=filter_seller)
      and (coalesce(filter_terms,'')='' or btrim(c.fields->>'Terms')=filter_terms)
      and (input.needle='' or private.catalog_index_text(c.internal_id,c.fields) like '%'||input.needle||'%'
        or (length(input.needle)>=4 and private.catalog_index_text(c.internal_id,c.fields) operator(extensions.%>) input.needle))
  ), scored as materialized (
    select c.internal_id,c.fields,case when c.needle='' then 1 else private.catalog_search_score(c.needle,c.internal_id,c.fields) end as score
    from candidates c
  )
  select s.internal_id, case when shared_catalog then jsonb_strip_nulls(jsonb_build_object(
    'Name',s.fields->'Name','Company Name',s.fields->'Company Name','CAD Territory',s.fields->'CAD Territory',
    'Customer Location',s.fields->'Customer Location','Phone',s.fields->'Phone','Terms',s.fields->'Terms','Sales Rep',s.fields->'Sales Rep'))
    else s.fields end
  from scored s where s.score>=0.40 order by s.score desc,s.internal_id
  limit 26 offset greatest(0,least(page_number,10000))*25
$$;

revoke all on function public.customer_catalog_filter_options(uuid,boolean),
  public.filtered_customer_catalog(uuid,text,integer,boolean,text,text,text,text) from public,anon,authenticated;
grant execute on function public.customer_catalog_filter_options(uuid,boolean),
  public.filtered_customer_catalog(uuid,text,integer,boolean,text,text,text,text) to authenticated;
commit;
