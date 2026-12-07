begin;

alter table private.eva_midway_november_batches add column quantity numeric;
do $$
declare prior_constraint text;
begin
  select conname into strict prior_constraint from pg_catalog.pg_constraint
  where conrelid='private.eva_midway_november_batches'::regclass and contype='u';
  execute format('alter table private.eva_midway_november_batches drop constraint %I',prior_constraint);
end $$;
alter table private.eva_midway_november_batches
  add constraint eva_midway_batch_with_quantity unique nulls not distinct (company_id,category,upc,lot,expiry,quantity);

delete from private.eva_midway_november_batches b using public.companies c
where b.company_id=c.id and c.netsuite_account='5616726' and lower(btrim(c.name))='cad import inc';

insert into private.eva_midway_november_batches (company_id,category,upc,lot,expiry,quantity)
select c.id,s.category,ltrim(s.upc,'0'),s.lot,s.expiry,s.quantity
from public.companies c cross join jsonb_to_recordset($batches$
[
 {
  "category": "GNA",
  "upc": "650240051241",
  "lot": "24J073",
  "expiry": "2026-09-01",
  "quantity": 3
 },
 {
  "category": "GNA",
  "upc": "650240051265",
  "lot": "24J021",
  "expiry": "2026-09-01",
  "quantity": 3
 },
 {
  "category": "GNA",
  "upc": "650067000194",
  "lot": "24F006",
  "expiry": "2026-06-01",
  "quantity": 4
 },
 {
  "category": "GNA",
  "upc": "650240018251",
  "lot": "4194",
  "expiry": "2026-07-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650240018282",
  "lot": "4190",
  "expiry": "2026-07-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650240018275",
  "lot": "4200",
  "expiry": "2026-07-01",
  "quantity": 3
 },
 {
  "category": "GNA",
  "upc": "650240051258",
  "lot": "24K184",
  "expiry": "2026-09-01",
  "quantity": 4
 },
 {
  "category": "GNA",
  "upc": "650067000255",
  "lot": "24L029",
  "expiry": "2026-11-01",
  "quantity": 2
 },
 {
  "category": "GNA",
  "upc": "650240018275",
  "lot": "4114",
  "expiry": "2026-04-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650067000194",
  "lot": "24H055",
  "expiry": "2026-08-01",
  "quantity": 2
 },
 {
  "category": "GNA",
  "upc": "650240051241",
  "lot": "24J073",
  "expiry": "2026-09-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650240051258",
  "lot": "24L191",
  "expiry": "2026-10-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650066000539",
  "lot": "23C071",
  "expiry": "2026-03-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650240051258",
  "lot": "25A007",
  "expiry": "2026-12-01",
  "quantity": 3
 },
 {
  "category": "GNA",
  "upc": "650067000255",
  "lot": "24L029",
  "expiry": "2026-11-01",
  "quantity": 3
 },
 {
  "category": "GNA",
  "upc": "650067000194",
  "lot": "24L068",
  "expiry": "2026-11-01",
  "quantity": 2
 },
 {
  "category": "GNA",
  "upc": "650066000430",
  "lot": "24M003",
  "expiry": "2026-12-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650240051241",
  "lot": "24J073",
  "expiry": "2026-09-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650240059131",
  "lot": "ZDP22483",
  "expiry": "2025-04-01",
  "quantity": 4
 },
 {
  "category": "GNA",
  "upc": "650240059131",
  "lot": "ZDP23247",
  "expiry": "2026-03-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650066000423",
  "lot": "2333",
  "expiry": "2026-08-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650240051241",
  "lot": "24J073",
  "expiry": "2026-09-01",
  "quantity": 2
 },
 {
  "category": "GNA",
  "upc": "650240051258",
  "lot": "24M006",
  "expiry": "2026-12-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650240051265",
  "lot": "24L049",
  "expiry": "2026-11-01",
  "quantity": 3
 },
 {
  "category": "GNA",
  "upc": "650240051258",
  "lot": "24M006",
  "expiry": "2026-12-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650066000423",
  "lot": "2333",
  "expiry": "2026-08-01",
  "quantity": 2
 },
 {
  "category": "GNA",
  "upc": "650066000430",
  "lot": "24M014",
  "expiry": "2026-12-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650067000194",
  "lot": "24M004",
  "expiry": "2026-12-01",
  "quantity": 2
 },
 {
  "category": "GNA",
  "upc": "650240051241",
  "lot": "24H036",
  "expiry": "2026-08-01",
  "quantity": 2
 },
 {
  "category": "GNA",
  "upc": "650240051265",
  "lot": "25072",
  "expiry": "2026-12-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650240059131",
  "lot": "ZDP23247",
  "expiry": "2026-03-01",
  "quantity": 2
 },
 {
  "category": "GNA",
  "upc": "650240058189",
  "lot": "23A019",
  "expiry": "2025-01-01",
  "quantity": 1
 },
 {
  "category": "GNA",
  "upc": "650066001581",
  "lot": "24J015",
  "expiry": "2026-09-01",
  "quantity": 2
 },
 {
  "category": "Mix",
  "upc": "645981000283",
  "lot": "245165",
  "expiry": "2026-08-01",
  "quantity": 2
 },
 {
  "category": "Mix",
  "upc": "818951000334",
  "lot": "3060056",
  "expiry": "2026-06-01",
  "quantity": 2
 },
 {
  "category": "Mix",
  "upc": "650240019234",
  "lot": "4009",
  "expiry": "2026-01-01",
  "quantity": 1
 },
 {
  "category": "Mix",
  "upc": "348875000009",
  "lot": "2703",
  "expiry": "2026-09-01",
  "quantity": 4
 },
 {
  "category": "Mix",
  "upc": "301870977011",
  "lot": "430581",
  "expiry": "2026-09-01",
  "quantity": 3
 },
 {
  "category": "Mix",
  "upc": "645981000283",
  "lot": "24K090",
  "expiry": "2026-10-01",
  "quantity": 2
 },
 {
  "category": "Mix",
  "upc": "818821000457",
  "lot": "C2530348",
  "expiry": null,
  "quantity": 1
 },
 {
  "category": "Mix",
  "upc": "645981000283",
  "lot": "25H090",
  "expiry": "2027-08-01",
  "quantity": 6
 },
 {
  "category": "Mix",
  "upc": "645981000290",
  "lot": "25J080",
  "expiry": "2027-09-01",
  "quantity": 5
 },
 {
  "category": "Mix",
  "upc": "645981000269",
  "lot": "24F41441",
  "expiry": "2027-03-01",
  "quantity": 6
 },
 {
  "category": "Mix",
  "upc": "91037302366",
  "lot": "A0710224",
  "expiry": "2026-10-01",
  "quantity": 2
 },
 {
  "category": "Mix",
  "upc": "818951000334",
  "lot": "3070094",
  "expiry": "2026-07-01",
  "quantity": 4
 },
 {
  "category": "Mix",
  "upc": "714706100109",
  "lot": "JHSZ02809",
  "expiry": "2026-10-01",
  "quantity": 3
 },
 {
  "category": "Mix",
  "upc": "714706100109",
  "lot": "JHSZ02793",
  "expiry": "2026-09-01",
  "quantity": 1
 },
 {
  "category": "Mix",
  "upc": "301870977011",
  "lot": "431682",
  "expiry": "2026-12-01",
  "quantity": 3
 }
]
$batches$::jsonb) as s(category text,upc text,lot text,expiry date,quantity numeric)
where c.netsuite_account='5616726' and lower(btrim(c.name))='cad import inc'
on conflict do nothing;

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
    with compatible as (
      select b.*, coalesce(b.quantity=abs(private.eva_credit_report_number(r.cells->>2)),false) as exact_quantity
      from private.eva_midway_november_batches b
      where target_month=date '2026-11-01' and b.company_id=target_company and b.category=r.category
        and b.upc=ltrim(btrim(r.cells->>0),'0')
        and (metadata.lot is null or upper(metadata.lot)=upper(b.lot))
        and (metadata.expiry is null or metadata.expiry in (
          b.expiry::text,to_char(b.expiry,'MM/YY'),to_char(b.expiry,'MM/YYYY')))
    )
    select case when count(distinct b.lot)=1 then min(b.lot) end as lot,
           case when count(distinct b.expiry)=1 and count(b.expiry)=count(*) then min(b.expiry) end as expiry
    from compatible b
    where b.exact_quantity or not exists(select from compatible where exact_quantity)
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
