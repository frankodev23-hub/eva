begin;
set local lock_timeout='2s';

create table private.eva_sales_location_alias_rollback(signature text primary key,definition text not null);
revoke all on private.eva_sales_location_alias_rollback from public,anon,authenticated,service_role;

create function private.eva_sales_location_keys(c uuid,requested text[])
returns text[] language sql stable security definer set search_path='' as $$
  with names as materialized (
    select location_key as full_key from public.customers where company_id=c
    union
    select private.location_key(location) from public.company_location_settings where company_id=c
  ), aliases as (
    select btrim(regexp_replace(full_key,'^.*:','')) as short_key,min(full_key) as full_key
    from names where nullif(full_key,'') is not null
    group by 1 having count(*)=1
  ), requested_keys as (
    select distinct private.location_key(raw) as key from unnest(requested) raw
    where nullif(btrim(raw),'') is not null
  )
  select coalesce(array_agg(distinct result.key),'{}')
  from (
    select key from requested_keys
    union all
    select a.short_key from aliases a join requested_keys r on r.key=a.full_key
    union all
    select a.full_key from aliases a join requested_keys r on r.key=a.short_key
  ) result where nullif(result.key,'') is not null
$$;
revoke all on function private.eva_sales_location_keys(uuid,text[]) from public,anon,authenticated,service_role;

insert into private.eva_sales_location_alias_rollback
select 'private.eva_sales_locations(uuid)',pg_get_functiondef('private.eva_sales_locations(uuid)'::regprocedure);
create or replace function private.eva_sales_locations(c uuid)
returns text[] language sql stable security definer set search_path='' as $$
  select private.eva_sales_location_keys(c,coalesce((
    select p.locations from private.eva_employee_permissions(c,auth.uid()) p where private.eva_sales_seller(c)
  ),'{}'))
$$;

do $$
declare original text; updated text; patch record;
begin
  original:=pg_get_functiondef('eva_compact.eva_report_filter(jsonb,jsonb)'::regprocedure);
  updated:=replace(original,'eva_compact.eva_report_filter(invoice jsonb, filters jsonb)',
    'eva_compact.eva_report_filter(invoice jsonb, filters jsonb, target_company uuid)');
  updated:=replace(updated,E'\n IMMUTABLE',E'\n STABLE');
  updated:=replace(updated,'lower(btrim(invoice->>''location''))=lower(btrim(filters->>''location''))',
    'private.location_key(invoice->>''location'')=any((select private.eva_sales_location_keys(target_company,array[filters->>''location'']))::text[])');
  if position('target_company uuid' in updated)=0 or position('private.eva_sales_location_keys' in updated)=0
  then raise exception 'Cambió el filtro comercial publicado'; end if;
  execute updated;

  for patch in select * from (values
    ('eva_compact.eva_report_page_rows(uuid,date,date,jsonb,text,integer)',
     'eva_report_filter(r.invoice,filters)','eva_report_filter(r.invoice,filters,target_company)'),
    ('eva_compact.eva_sales_summary_detail(uuid,date,date,date,date,jsonb)',
     'eva_report_filter(invoice,filters)','eva_report_filter(invoice,filters,target_company)'),
    ('public.eva_sales_csv_rows(uuid,date,date,jsonb)',
     'eva_report_filter(i.invoice,filters)','eva_report_filter(i.invoice,filters,target_company)'),
    ('public.eva_sales_products(uuid,date,date,jsonb)',
     'eva_report_filter(i.invoice,filters)','eva_report_filter(i.invoice,filters,c)'),
    ('eva_compact.kpi_personalized(uuid,date,date,date,date,jsonb,text)',
     'lower(btrim(r.location))=lower(btrim(filters->>''location''))',
     'private.location_key(r.location)=any((select private.eva_sales_location_keys(target_company,array[filters->>''location'']))::text[])'),
    ('eva_compact.kpi_composed(uuid,date,date,date,date,jsonb,text)',
     'lower(btrim(r.location_name))=lower(btrim(filters->>''location''))',
     'private.location_key(r.location_name)=any((select private.eva_sales_location_keys(target_company,array[filters->>''location'']))::text[])')
  ) as changes(signature,anchor,replacement)
  loop
    original:=pg_get_functiondef(patch.signature::regprocedure);
    updated:=replace(original,patch.anchor,patch.replacement);
    if updated=original then raise exception 'Cambió la definición de %',patch.signature; end if;
    insert into private.eva_sales_location_alias_rollback values(patch.signature,original);
    execute updated;
  end loop;
end $$;
revoke all on function eva_compact.eva_report_filter(jsonb,jsonb,uuid) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
