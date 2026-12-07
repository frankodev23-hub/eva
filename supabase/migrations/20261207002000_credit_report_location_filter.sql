begin;

create function private.credit_report_location_key(value text)
returns text language sql immutable set search_path='' as $$
  select lower(regexp_replace(regexp_replace(btrim(regexp_replace(coalesce(value,''), '^.*:', '')),
    '[[:space:]]*-[[:space:]]*', '-', 'g'), '[[:space:]]+', ' ', 'g'))
$$;
revoke all on function private.credit_report_location_key(text) from public,anon,authenticated;

create function public.credit_month_report(target_company uuid,target_month date,target_location text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  report jsonb := public.credit_month_report(target_company,target_month);
  location_key text := private.credit_report_location_key(target_location);
begin
  return (
    with report_rows as materialized (
      select row, ordinal, coalesce(
        nullif(btrim(row#>>'{netsuite,location}'),''),
        case when row->>'category'='PH' then nullif(btrim(row#>>'{cells,4}'),'') end,
        nullif(btrim(d.details#>>'{shops,0,fields,Customer Location}'),'')
      ) as location
      from jsonb_array_elements(report->'rows') with ordinality as source(row,ordinal)
      left join public.credit_drafts d on d.company_id=target_company and d.id=case
        when split_part(row->>'key',':',1) ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
        then split_part(row->>'key',':',1)::uuid end
    )
    select jsonb_build_object(
      'credits',case when location_key='' then (report->>'credits')::bigint else (
        select count(*) from public.credit_drafts d where d.company_id=target_company
          and d.credit_date>=target_month and d.credit_date<target_month+interval '1 month'
          and private.credit_report_location_key(d.details#>>'{shops,0,fields,Customer Location}')=location_key
      ) end,
      'locations',coalesce((select jsonb_agg(loc.location order by loc.location) from
        (select location from report_rows where location is not null
         union
         select min(btrim(c.fields->>'Customer Location')) as location
         from public.customers c where c.company_id=target_company and c.location_key is not null
         group by c.location_key) loc),'[]'::jsonb),
      'rows',coalesce((select jsonb_agg(row order by ordinal) from report_rows
        where location_key='' or private.credit_report_location_key(location)=location_key),'[]'::jsonb)
    )
  );
end
$$;
revoke all on function public.credit_month_report(uuid,date,text) from public,anon,authenticated;
grant execute on function public.credit_month_report(uuid,date,text) to authenticated;

commit;
