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
    , scope as (
      select target_month=date '2026-11-01' and exists(select 1 from public.companies c
        where c.id=target_company and c.netsuite_account='5616726' and lower(btrim(c.name))='cad import inc') as active,
        private.canonical_cad_location('CAD LOCATIONS : 009-NJ') as nj
    ), original_mix as (
      select x->>'key' as key,x->'cells' as cells,null::text as document,null::text as day,'Archivo original NJ'::text as origin
      from scope cross join lateral jsonb_array_elements($mix$[{"key": "mix-original-16", "cells": ["645981000283", "Xl3 Day Time Liquido 12oz", 2.0, "PIEZAS", "245165", "08/26", 7.15, 14.3]}, {"key": "mix-original-17", "cells": ["818951000334", "Prunelax x24", 2.0, "PIEZAS", "3060056", "06/26", 4.7, 9.4]}, {"key": "mix-original-18", "cells": ["650240019234", "Asepxia Soap Cleanser Bicarbonato de sodio", 1.0, "PIEZAS", "4009", "01/26", 5.11, 5.11]}, {"key": "mix-original-19", "cells": ["348875000009", "Vitacilina 28g.", 4.0, "PIEZAS", "2703", "09/26", 3.64, 14.56]}, {"key": "mix-original-20", "cells": ["301870977011", "Bedoyecta 30 Caps Adult", 3.0, "PIEZAS", "430581", "09/26", 13.44, 40.32]}, {"key": "mix-original-21", "cells": ["645981000283", "Xl3 Day Time Liquido 12oz", 2.0, "PIEZAS", "24K090", "10/26", 7.15, 14.3]}, {"key": "mix-original-22", "cells": ["818821000457", "IE Avena 200ml Hand&Body 6.8oz", 1.0, "PIEZAS", "C2530348", null, 3.51, 3.51]}, {"key": "mix-original-23", "cells": ["645981000283", "Xl3 Day Time Liquido 12oz", 6.0, "PIEZAS", "25H090", "08/27", 7.15, 42.9]}, {"key": "mix-original-24", "cells": ["645981000290", "Xl3 Night Time Liquido 12 oz", 5.0, "PIEZAS", "25J080", "09/27", 7.15, 35.75]}, {"key": "mix-original-25", "cells": ["645981000269", "XL3 Allergy 10 tabletas", 6.0, "PIEZAS", "24F41441", "03/27", 2.85, 17.1]}, {"key": "mix-original-26", "cells": ["91037302366", "Cre-C Max Sh 250ml 8.46oz", 2.0, "PIEZAS", "A0710224", "10/26", 8.2, 16.4]}, {"key": "mix-original-27", "cells": ["818951000334", "Prunelax x24", 4.0, "PIEZAS", "3070094", "07/26", 4.7, 18.8]}, {"key": "mix-original-28", "cells": ["714706100109", "Broncolin Jarabe 11.4oz", 3.0, "PIEZAS", "JHSZ02809", "10/26", 6.89, 20.67]}, {"key": "mix-original-29", "cells": ["714706100109", "Broncolin Jarabe 11.4oz", 1.0, "PIEZAS", "JHSZ02793", "09/26", 6.89, 6.89]}, {"key": "mix-original-30", "cells": ["301870977011", "Bedoyecta 30 Caps Adult", 3.0, "PIEZAS", "431682", "12/26", 13.44, 40.32]}]$mix$::jsonb) x where scope.active
    ), saved_mix as (
      select d.id::text||':'||(l->>'key') as key,
        case when e.row_key is null then l->'cells' else jsonb_set(jsonb_set(l->'cells','{4}',to_jsonb(e.lot)),'{5}',to_jsonb(e.expiry)) end as cells,
        nullif(d.netsuite_document_number,'') as document,d.credit_date::text as day,'Registro EVA 30/11'::text as origin
      from scope join public.credit_drafts d on scope.active and d.company_id=target_company and d.credit_date=date '2026-11-30'
      cross join lateral jsonb_array_elements(case when jsonb_typeof(d.details->'reportLines')='array' then d.details->'reportLines' else '[]'::jsonb end) l
      left join public.credit_report_edits e on e.company_id=target_company and e.report_month=target_month and e.row_key=d.id::text||':'||(l->>'key')
      where l->>'category'='Mix' and jsonb_array_length(l->'cells')=8
        and private.location_key(private.canonical_cad_location(d.details#>>'{shops,0,fields,Customer Location}'))=private.location_key(scope.nj)
    ), mix_input as (
      select * from original_mix union all select * from saved_mix
    ), normalized as (
      select *,coalesce(nullif(ltrim(btrim(cells->>0),'0'),''),private.eva_midway_product_name_key(cells->>1)) as product_key,
        upper(btrim(coalesce(cells->>4,''))) as lot_key,
        coalesce(private.eva_credit_expiry_date(cells->>5)::text,nullif(btrim(cells->>5),'')) as expiry_key,
        private.eva_credit_report_number(cells->>6) as price,
        private.eva_credit_report_number(cells->>2) as qty,
        private.eva_credit_report_number(cells->>7) as amount
      from mix_input
    ), grouped_mix as (
      select min(key) as key,min(cells->>0) as upc,min(cells->>1) as product,sum(qty) as qty,
        min(cells->>3) as units,min(cells->>4) as lot,min(cells->>5) as expiry,price,sum(amount) as amount,
        string_agg(distinct document,', ' order by document) as document,
        string_agg(distinct day,', ' order by day) as day,
        string_agg(distinct origin,' + ' order by origin) as origin
      from normalized
      group by product_key,lot_key,expiry_key,price,case when lot_key='' then key else '' end
    ), final_rows as (
      select r.row,r.ordinal,r.location from report_rows r cross join scope s
      where not (s.active and r.row->>'category'='Mix' and coalesce(private.location_key(r.location),'')=private.location_key(s.nj))
      union all
      select jsonb_build_object('key','verified-'||g.key,'category','Mix','audit_origin',g.origin,
        'audit_document',g.document,'audit_day',g.day,'read_only',true,
        'cells',jsonb_build_array(g.upc,g.product,g.qty,g.units,g.lot,g.expiry,g.price,g.amount)),
        1000000000+row_number() over(order by g.product,g.lot,g.key),s.nj
      from grouped_mix g cross join scope s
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
          else row end order by ordinal) from final_rows
        where location_key='' or (case when cad then private.location_key(location) else private.credit_report_location_key(location) end)=location_key),'[]'::jsonb)
    )
  );
end
$$;
create or replace function public.credit_month_metadata_audit(target_company uuid,target_month date,target_location text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare report jsonb;
begin
 report := public.credit_month_report(target_company,target_month,target_location);
 return (select coalesce(jsonb_agg(jsonb_build_object(
 'key',r->>'key','category',r->>'category',
 'product',case when r->>'category'='PH' then r#>>'{cells,7}' else r#>>'{cells,1}' end,
 'expiry',case when r->>'category'='PH' then r#>>'{cells,8}' else r#>>'{cells,5}' end,
 'lot',case when r->>'category'='PH' then null else r#>>'{cells,4}' end,
 'day',coalesce(r->>'audit_day',r#>>'{netsuite,credit_date}',d.credit_date::text,case when r->>'category'='PH' then r#>>'{cells,1}' end),
 'document',coalesce(r->>'audit_document',r#>>'{netsuite,document_number}',d.netsuite_document_number,case when r->>'category'='PH' then r#>>'{cells,2}' end),
 'location',case when r->>'category'='PH' then r#>>'{cells,4}' else r#>>'{cells,7}' end,
 'source',coalesce(r->>'audit_origin',case when e.row_key is not null then 'Edición EVA' when d.id is not null then 'Registro EVA' when r->>'key' like 'general-%' then 'Reporte conciliado' else 'Importación EVA' end)
 ) order by ord),'[]'::jsonb) from jsonb_array_elements(report->'rows') with ordinality t(r,ord)
 left join public.credit_drafts d on d.company_id=target_company and d.id::text=split_part(r->>'key',':',1)
 left join public.credit_report_edits e on e.company_id=target_company and e.report_month=target_month and e.row_key=r->>'key');
end $$;

commit;
