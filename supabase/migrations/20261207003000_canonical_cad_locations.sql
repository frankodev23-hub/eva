begin;

create function private.canonical_cad_location(value text)
returns text language sql immutable strict set search_path = '' as $$
  select case normalized
    when 'cad locations : 000-nc : cad' then 'CAD LOCATIONS : 000-NC : CAD'
    when 'profarma distributors llc : 004-in' then 'Profarma Distributors LLC : 004-IN'
    when '004-in' then 'Profarma Distributors LLC : 004-IN'
    when '000-nc : cad' then 'CAD LOCATIONS : 000-NC : CAD'
    else case when code in ('000-nc','007-md','008-dsdde','009-nj','010-oh','011-in')
      then 'CAD LOCATIONS : ' || upper(code) else value end
  end
  from (select lower(regexp_replace(regexp_replace(regexp_replace(btrim(value),
    '[[:space:]]+', ' ', 'g'), ' *: *', ' : ', 'g'), ' *- *', '-', 'g')) as normalized) n
  cross join lateral (select regexp_replace(normalized, '^cad locations : ', '') as code) c
$$;

create function private.is_cad_location_company(target_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.companies where id=target_company and netsuite_account='5616726')
$$;

create function private.canonical_cad_location_json(value jsonb, path text[])
returns jsonb language sql immutable strict set search_path = '' as $$
  select case when jsonb_typeof(value #> path)='string'
    then jsonb_set(value,path,to_jsonb(private.canonical_cad_location(value #>> path)),false)
    else value end
$$;

create function private.normalize_cad_location_row()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_cad_location_company(new.company_id) then return new; end if;
  case tg_table_name
    when 'route_catalog' then
      new.territory := private.canonical_cad_location(new.territory);
    when 'customers' then
      new.fields := private.canonical_cad_location_json(new.fields,array['Customer Location']);
    when 'company_members', 'company_invitations' then
      new.customer_location := private.canonical_cad_location(new.customer_location);
      select coalesce(array_agg(location order by location),'{}'::text[]) into new.additional_locations
      from (select distinct private.canonical_cad_location(value) as location
            from unnest(new.additional_locations) u(value)) choices
      where nullif(btrim(location),'') is not null and location is distinct from new.customer_location;
    when 'eva_transaction_archive' then
      new.document := private.canonical_cad_location_json(new.document,array['location']);
    when 'credit_drafts' then
      if jsonb_typeof(new.details->'shops')='array' then
        new.details := jsonb_set(new.details,array['shops'],(
          select coalesce(jsonb_agg(private.canonical_cad_location_json(shop,array['fields','Customer Location']) order by ord),'[]')
          from jsonb_array_elements(new.details->'shops') with ordinality as s(shop,ord)
        ),false);
      end if;
    when 'sales_invoice_months' then
      new.invoices := (
        select coalesce(jsonb_agg(private.canonical_cad_location_json(invoice,array['location']) order by ord),'[]')
        from jsonb_array_elements(new.invoices) with ordinality as s(invoice,ord)
      );
    else
      new.location := private.canonical_cad_location(new.location);
  end case;
  return new;
end
$$;

do $$
declare spec text[];
begin
  foreach spec slice 1 in array array[
    ['customers','fields'], ['route_catalog','territory'], ['company_members','customer_location, additional_locations'],
    ['company_invitations','customer_location, additional_locations'],
    ['eva_transaction_archive','document'], ['credit_drafts','details'],
    ['sales_invoice_months','invoices'], ['sales_route_visits','location'],
    ['eva_general_credit_lines','location'], ['company_location_settings','location']
  ] loop
    execute format('create trigger eva_canonical_location before insert or update of %s on public.%I for each row execute function private.normalize_cad_location_row()',spec[2],spec[1]);
  end loop;
end $$;

-- Merge settings without discarding conflicting addresses or codes.
do $$
begin
  if exists (
    select 1 from public.company_location_settings s
    where private.is_cad_location_company(s.company_id)
    group by s.company_id, private.canonical_cad_location(s.location)
    having count(distinct nullif(btrim(s.location_code),'')) > 1
        or count(distinct nullif(btrim(s.address),'')) > 1
  ) then
    raise exception 'Hay locaciones equivalentes con códigos o direcciones diferentes en company_location_settings. Concilia esos valores antes de migrar.';
  end if;
end $$;

insert into public.company_location_settings (company_id,location,location_code,address)
select company_id,private.canonical_cad_location(location),
       coalesce(max(nullif(btrim(location_code),'')),''),coalesce(max(nullif(btrim(address),'')),'')
from public.company_location_settings
where private.is_cad_location_company(company_id)
group by company_id,private.canonical_cad_location(location)
having bool_or(location <> private.canonical_cad_location(location))
on conflict (company_id,location) do update
set location_code=excluded.location_code,address=excluded.address;

delete from public.company_location_settings
where private.is_cad_location_company(company_id) and location <> private.canonical_cad_location(location);

-- Rewrite stored aliases so existing filters and access checks see the same value.
update public.customers set fields=fields where private.is_cad_location_company(company_id)
  and fields->>'Customer Location' is distinct from private.canonical_cad_location(fields->>'Customer Location');
update public.company_members set customer_location=customer_location where private.is_cad_location_company(company_id);
update public.company_invitations set customer_location=customer_location where private.is_cad_location_company(company_id);
update public.eva_transaction_archive set document=document where private.is_cad_location_company(company_id)
  and document->>'location' is distinct from private.canonical_cad_location(document->>'location');
update public.credit_drafts d set details=details where private.is_cad_location_company(d.company_id) and exists (
  select from jsonb_array_elements(case when jsonb_typeof(d.details->'shops')='array' then d.details->'shops' else '[]' end) shop
  where shop#>>'{fields,Customer Location}' is distinct from private.canonical_cad_location(shop#>>'{fields,Customer Location}')
);
update public.sales_invoice_months s set invoices=invoices where private.is_cad_location_company(s.company_id) and exists (
  select from jsonb_array_elements(s.invoices) invoice
  where invoice->>'location' is distinct from private.canonical_cad_location(invoice->>'location')
);
update public.sales_route_visits set location=location where private.is_cad_location_company(company_id)
  and location is distinct from private.canonical_cad_location(location);
update public.eva_general_credit_lines set location=location where private.is_cad_location_company(company_id)
  and location is distinct from private.canonical_cad_location(location);

revoke all on function private.canonical_cad_location(text), private.is_cad_location_company(uuid),
  private.canonical_cad_location_json(jsonb,text[]), private.normalize_cad_location_row() from public,anon,authenticated;

-- The route catalog contains labels and territories. Collapse equivalent keys before rewriting them.
with ranked as (
  select ctid, row_number() over (
    partition by company_id,kind,lower(label),coalesce(private.location_key(private.canonical_cad_location(territory)), '')
    order by (territory is not distinct from private.canonical_cad_location(territory)) desc,ctid
  ) as position
  from public.route_catalog where private.is_cad_location_company(company_id)
)
delete from public.route_catalog r using ranked
where r.ctid=ranked.ctid and ranked.position>1;

update public.route_catalog set territory=territory where private.is_cad_location_company(company_id)
  and territory is distinct from private.canonical_cad_location(territory);

create or replace function private.resolve_customer_location(target_company uuid, location text, previous text)
returns text language plpgsql stable set search_path = '' as $$
declare
  lookup_key text := private.location_key(case when private.is_cad_location_company(target_company)
    then private.canonical_cad_location(location) else location end);
  resolved text;
begin
  select min(btrim(c.fields->>'Customer Location')) into resolved
  from public.customers c where c.company_id = target_company and c.location_key = lookup_key;
  if resolved is not null then
    return resolved;
  end if;
  if lookup_key = private.location_key(previous) then
    return previous;
  end if;
  raise exception 'Selecciona un Customer Location del catálogo de esta empresa.';
end
$$;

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
      'rows',coalesce((select jsonb_agg(row order by ordinal) from report_rows
        where location_key='' or (case when cad then private.location_key(location) else private.credit_report_location_key(location) end)=location_key),'[]'::jsonb)
    )
  );
end
$$;
commit;
