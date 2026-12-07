begin;

create table private.eva_midway_november_name_reference (
  company_id uuid not null references public.companies(id) on delete cascade,
  category text not null,
  product_name text not null,
  lot text not null,
  expiry date,
  frequency integer not null
);
revoke all on private.eva_midway_november_name_reference from public,anon,authenticated;

insert into private.eva_midway_november_name_reference
select c.id,s.category,s.product_name,s.lot,s.expiry,s.frequency
from public.companies c cross join jsonb_to_recordset($reference$
[
 {
  "category": "GNA",
  "product_name": "GNA Tukol 4oz Miel noche Cold & Flu MultiSymptom",
  "lot": "24J073",
  "expiry": "2026-09-01",
  "frequency": 4
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol 4oz Honey Dia Multisintomas Cold&flu",
  "lot": "24J021",
  "expiry": "2026-09-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol MAX Cold Throat & Cough 6oz",
  "lot": "24F006",
  "expiry": "2026-06-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Asepxia Soap Charcoal Purifying Effect 4oz",
  "lot": "4194",
  "expiry": "2026-07-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Asepxia Jabon Humectante 100gr Moisturizing",
  "lot": "4190",
  "expiry": "2026-07-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Asepxia Jabon Exfoliante 100gr Scrub",
  "lot": "4200",
  "expiry": "2026-07-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol 4oz HoneyChildren Tos y Congestion",
  "lot": "24K184",
  "expiry": "2026-09-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol MAX Congestion & Cough 6oz",
  "lot": "24L029",
  "expiry": "2026-11-01",
  "frequency": 2
 },
 {
  "category": "GNA",
  "product_name": "GNA Asepxia Jabon Exfoliante 100gr Scrub",
  "lot": "4114",
  "expiry": "2026-04-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol MAX Cold Throat & Cough 6oz",
  "lot": "24H055",
  "expiry": "2026-08-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol 4oz HoneyChildren Tos y Congestion",
  "lot": "24L191",
  "expiry": "2026-10-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol 4oz Childrens Grape",
  "lot": "23C071",
  "expiry": "2026-03-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol 4oz HoneyChildren Tos y Congestion",
  "lot": "25A007",
  "expiry": "2026-12-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol MAX Cold Throat & Cough 6oz",
  "lot": "24L068",
  "expiry": "2026-11-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol 4oz X Pecto Natural Honey",
  "lot": "24M003",
  "expiry": "2026-12-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol Max Action Sinus Spray Nasal 05oz",
  "lot": "ZDP22483",
  "expiry": "2025-04-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol Max Action Sinus Spray Nasal 05oz",
  "lot": "ZDP23247",
  "expiry": "2026-03-01",
  "frequency": 2
 },
 {
  "category": "GNA",
  "product_name": "GNA Nikzon Hemorrhoidal Cream 0.9oz",
  "lot": "2333",
  "expiry": "2026-08-01",
  "frequency": 2
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol 4oz HoneyChildren Tos y Congestion",
  "lot": "24M006",
  "expiry": "2026-12-01",
  "frequency": 2
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol 4oz Honey Dia Multisintomas Cold&flu",
  "lot": "24L049",
  "expiry": "2026-11-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol 4oz X Pecto Natural Honey",
  "lot": "24M014",
  "expiry": "2026-12-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol MAX Cold Throat & Cough 6oz",
  "lot": "24M004",
  "expiry": "2026-12-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol 4oz Miel noche Cold & Flu MultiSymptom",
  "lot": "24H036",
  "expiry": "2026-08-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol 4oz Honey Dia Multisintomas Cold&flu",
  "lot": "25072",
  "expiry": "2026-12-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol Max Action Sinus 6oz",
  "lot": "23A019",
  "expiry": "2025-01-01",
  "frequency": 1
 },
 {
  "category": "GNA",
  "product_name": "GNA Tukol 4oz Children Berry Cold & Fever",
  "lot": "24J015",
  "expiry": "2026-09-01",
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "Xl3 Day Time Liquido 12oz",
  "lot": "245165",
  "expiry": "2026-08-01",
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "Prunelax x24",
  "lot": "3060056",
  "expiry": "2026-06-01",
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "Asepxia Soap Cleanser Bicarbonato de sodio",
  "lot": "4009",
  "expiry": "2026-01-01",
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "Vitacilina 28g.",
  "lot": "2703",
  "expiry": "2026-09-01",
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "Bedoyecta 30 Caps Adult",
  "lot": "430581",
  "expiry": "2026-09-01",
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "Xl3 Day Time Liquido 12oz",
  "lot": "24K090",
  "expiry": "2026-10-01",
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "IE Avena 200ml Hand&Body 6.8oz",
  "lot": "C2530348",
  "expiry": null,
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "Xl3 Day Time Liquido 12oz",
  "lot": "25H090",
  "expiry": "2027-08-01",
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "Xl3 Night Time Liquido 12 oz",
  "lot": "25J080",
  "expiry": "2027-09-01",
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "XL3 Allergy 10 tabletas",
  "lot": "24F41441",
  "expiry": "2027-03-01",
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "Cre-C Max Sh 250ml 8.46oz",
  "lot": "A0710224",
  "expiry": "2026-10-01",
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "Prunelax x24",
  "lot": "3070094",
  "expiry": "2026-07-01",
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "Broncolin Jarabe 11.4oz",
  "lot": "JHSZ02809",
  "expiry": "2026-10-01",
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "Broncolin Jarabe 11.4oz",
  "lot": "JHSZ02793",
  "expiry": "2026-09-01",
  "frequency": 1
 },
 {
  "category": "Mix",
  "product_name": "Bedoyecta 30 Caps Adult",
  "lot": "431682",
  "expiry": "2026-12-01",
  "frequency": 1
 }
]
$reference$::jsonb) s(category text,product_name text,lot text,expiry date,frequency integer)
where c.netsuite_account='5616726' and lower(btrim(c.name))='cad import inc';

create or replace function private.credit_report_rows(target_company uuid,target_month date)
returns table(row_key text,category text,cells jsonb)
language sql stable security definer set search_path='' as $$
  select r.row_key,r.category,
    case when r.category not in ('GNA','Mix') or (catalog.price is null and batch.lot is null and batch.expiry is null) then r.cells else jsonb_build_array(
      r.cells->0,r.cells->1,r.cells->2,r.cells->3,
      coalesce(metadata.lot,batch.lot),
      coalesce(metadata.expiry,batch.expiry::text),
      coalesce(to_jsonb(catalog.price),r.cells->6),
      coalesce(to_jsonb(round(abs(private.eva_credit_report_number(r.cells->>2))*catalog.price,2)),r.cells->7)
    ) end
  from private.credit_report_rows_before_midway_catalog(target_company,target_month) r
  left join public.credit_report_edits e on e.company_id=target_company and e.report_month=target_month
    and e.row_key=r.row_key and r.category in ('GNA','Mix')
  cross join lateral (
    select coalesce(nullif(btrim(e.lot),''),nullif(btrim(r.cells->>4),'')) as lot,
           coalesce(nullif(btrim(e.expiry),''),nullif(btrim(r.cells->>5),'')) as expiry
  ) metadata
  left join lateral (
    select min(p.price) as price from public.credit_midway_products p
    where p.company_id=target_company and p.category=r.category and p.fixed_report_price
      and ltrim(p.upc,'0')=ltrim(btrim(r.cells->>0),'0')
    having count(distinct p.price)=1
  ) catalog on r.category in ('GNA','Mix')
  left join lateral (
    select b.lot,b.expiry
    from private.eva_midway_november_name_reference b
    where target_month=date '2026-11-01' and b.company_id=target_company and b.category=r.category
      and private.eva_midway_product_name_key(b.product_name)=private.eva_midway_product_name_key(r.cells->>1)
      and private.eva_midway_product_name_key(r.cells->>1)<>''
      and (metadata.lot is null or upper(metadata.lot)=upper(b.lot))
      and (metadata.expiry is null or metadata.expiry in (
        b.expiry::text,to_char(b.expiry,'MM/YY'),to_char(b.expiry,'MM/YYYY')))
    order by (b.expiry is not null) desc,b.frequency desc,b.expiry desc nulls last,b.lot
    limit 1
  ) batch on r.category in ('GNA','Mix')
$$;
revoke all on function private.credit_report_rows(uuid,date) from public,anon,authenticated;

-- The report RPC overlays existing manual edits. Fill only blanks in those edits.
with candidates as materialized (
  select c.id,r.row_key,max(r.cells->>4) as lot,max(r.cells->>5) as expiry
  from public.companies c
  cross join lateral private.credit_report_rows(c.id,date '2026-11-01') r
  join public.credit_report_edits e on e.company_id=c.id and e.report_month=date '2026-11-01' and e.row_key=r.row_key
  where c.netsuite_account='5616726' and lower(btrim(c.name))='cad import inc' and r.category in ('GNA','Mix')
  group by c.id,r.row_key having count(distinct r.cells)=1
)
update public.credit_report_edits e
set lot=coalesce(nullif(btrim(e.lot),''),c.lot,e.lot),expiry=coalesce(nullif(btrim(e.expiry),''),c.expiry,e.expiry)
from candidates c where e.company_id=c.id and e.report_month=date '2026-11-01' and e.row_key=c.row_key
  and ((nullif(btrim(e.lot),'') is null and c.lot is not null) or (nullif(btrim(e.expiry),'') is null and c.expiry is not null));

commit;
