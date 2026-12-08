begin;
create or replace function public.credit_month_report(target_company uuid,target_month date,target_location text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  cad boolean := private.is_cad_location_company(target_company);
  report jsonb := public.credit_month_report(target_company,target_month);
  location_key text := coalesce(case when cad then private.location_key(private.canonical_cad_location(target_location))
    else private.credit_report_location_key(target_location) end,'');
begin
  return (
    with source_rows as (
      select row, ordinal, coalesce(
        nullif(btrim(row#>>'{netsuite,location}'),''),
        case when row->>'category'='PH' then nullif(btrim(row#>>'{cells,4}'),'') end,
        nullif(btrim(d.details#>>'{shops,0,fields,Customer Location}'),'')
      ) as location
      from jsonb_array_elements(report->'rows') with ordinality as source(row,ordinal)
      left join public.credit_drafts d on d.company_id=target_company and d.id=case
        when split_part(row->>'key',':',1) ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
        then split_part(row->>'key',':',1)::uuid end
    ), report_rows as materialized (
      select case when cad and row->>'category'='PH' then
               private.canonical_cad_location_json(row,array['cells','4']) else row end as row,
             ordinal, case when cad then private.canonical_cad_location(location) else location end as location
      from source_rows
    )
    select jsonb_build_object(
      'credits',case when location_key='' then (report->>'credits')::bigint else (
        select count(*) from public.credit_drafts d where d.company_id=target_company
          and d.credit_date>=target_month and d.credit_date<target_month+interval '1 month'
          and (case when cad then private.location_key(d.details#>>'{shops,0,fields,Customer Location}')
            else private.credit_report_location_key(d.details#>>'{shops,0,fields,Customer Location}') end)=location_key
      ) end,
      'locations',coalesce((select jsonb_agg(loc.location order by loc.location) from
        (select location from report_rows where location is not null
         union
         select min(btrim(c.fields->>'Customer Location')) as location
         from public.customers c where c.company_id=target_company and c.location_key is not null
         group by c.location_key) loc),'[]'::jsonb),
      'rows',coalesce((select jsonb_agg(case when row->>'category' in ('GNA','Mix') then
          jsonb_set(row,'{cells}',jsonb_insert(row->'cells','{7}',coalesce(to_jsonb(location),'null'::jsonb)))
          else row end order by ordinal) from report_rows
        where location_key='' or (case when cad then private.location_key(location) else private.credit_report_location_key(location) end)=location_key),'[]'::jsonb)
    )
  );
end
$$;
commit;
