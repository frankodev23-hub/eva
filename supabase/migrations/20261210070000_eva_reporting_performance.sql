-- EVA 2.0.0. Optimización de lecturas.
begin;
set local lock_timeout = '2s';
do $guard$
declare f record;
begin
  for f in select * from (values
    ('eva_compact.eva_report_rows(uuid,date,date)','e184a441ab68c22fadbc0800c83972f0', '0b79c7da5ff9ada8c229775a4a1e18b6'),
    ('public.eva_sales_summary(uuid,date,date,date,date,jsonb)','63e9646455022628a432936a9ddc7bbf', 'b1642ebe715bafda0a7c189691980fdb'),
    ('public.eva_sales_page(uuid,date,date,jsonb,text,integer)','62c3ab5868818a5c34c4e6172c2f098e', '65bda893717901fe6ef522312bba099a'),
    ('eva_compact.eva_report_page_rows(uuid,date,date,jsonb,text,integer)',null::text, '33f22d0607f37d80040a2d59feb31ea5'),
    ('eva_compact.eva_visible_invoice_rows(uuid,date,date,boolean,text)',null::text, '12b193039ce2d274b90e67731889b8d0'),
    ('eva_compact.eva_report_filter(jsonb,jsonb)',null::text, '6988660d7afd4f713a5b049ae1bb5b8b')
  ) as expected(signature, baseline, optimized) loop
    if not exists (select 1 from pg_proc p where p.oid=to_regprocedure(f.signature)
      and md5(replace(p.prosrc, chr(13), '')) in (f.baseline,f.optimized)
      and p.proowner=(select oid from pg_roles where rolname=current_user))
      and not (to_regprocedure(f.signature) is null and f.baseline is null) then
      raise exception 'Definición o propietario inesperado para %', f.signature;
    end if;
  end loop;
end
$guard$;
-- Invocadores internos con search_path vacío. Sin SET para que el planificador
-- pueda integrar los predicados en el scan y evaluar los parámetros una vez.
create or replace function eva_compact.eva_report_filter(invoice jsonb,filters jsonb)
returns boolean language sql stable security invoker as $filter$
  select (coalesce(filters->>'seller','')='' or invoice->>'seller'=filters->>'seller')
    and (coalesce(filters->>'location','')='' or lower(btrim(invoice->>'location'))=lower(btrim(filters->>'location')))
    and (coalesce(filters->>'route','')='' or btrim(invoice->>'route')=filters->>'route')
    and (coalesce(filters->>'payment','')='' or lower(btrim(invoice->>'paymentMethod'))=filters->>'payment')
    and (coalesce(filters->>'customer','')='' or lower(btrim(invoice->>'customer'))=lower(btrim(filters->>'customer')))
    and (filters->>'minimum' is null or (invoice->>'amount')::numeric >= (filters->>'minimum')::numeric)
    and (filters->>'maximum' is null or (invoice->>'amount')::numeric <= (filters->>'maximum')::numeric)
    and strpos(lower(concat_ws(' ',invoice->>'customer',invoice->>'number')),lower(btrim(coalesce(filters->>'query',''))))>0
$filter$;
revoke all on function eva_compact.eva_report_filter(jsonb,jsonb) from public, anon, authenticated, service_role;

create or replace function eva_compact.eva_visible_invoice_rows(
  target_company uuid, first_day date, last_day date, management boolean, seller text
) returns table(day date,invoice jsonb)
language sql stable security invoker
as $body$
  with archive as materialized (
    select (i->>'date')::date d,i
    from public.read_eva_sales_archive(target_company,first_day,last_day) a
    cross join lateral jsonb_array_elements(a.invoices) i
    where $5 is null
    union all
    select a.transaction_date,a.document||jsonb_build_object('id',a.record_id)
    from public.eva_transaction_archive a
    where $5 is not null and a.company_id=target_company and a.kind='invoice'
      and a.transaction_date between first_day and last_day and a.document->>'amount' is not null
      and private.followup_name_key(a.document->>'seller')=$5
      and exists(select from public.eva_transaction_archive_state s where s.company_id=target_company)
  ), archive_months as (
    select distinct date_trunc('month',d::timestamp)::date as month from archive
  )
  select a.d,a.i from archive a where not exists(select 1 from eva_sync.document_exclusions x where x.company_id=target_company and x.document_type='invoice' and x.internal_id=a.i->>'id')
  union all
  select r.sale_day,r.invoice from eva_compact.reporting_invoice_rows r
  where ($4 or $5 is not null) and r.company_id=target_company
    and r.month_start between date_trunc('month',first_day::timestamp)::date and last_day
    and r.sale_day between first_day and last_day and not exists(select 1 from eva_sync.document_exclusions x where x.company_id=target_company and x.document_type='invoice' and x.internal_id=r.document_id)
    and (($4 and not exists(select from archive_months a where a.month=r.month_start))
      or ($5 is not null and private.followup_name_key(r.invoice->>'seller')=$5
        and not exists(select from archive a where a.d=r.sale_day and a.i->>'number'=r.invoice->>'number')))
$body$;
revoke all on function eva_compact.eva_visible_invoice_rows(uuid,date,date,boolean,text) from public, anon, authenticated, service_role;
create or replace function eva_compact.eva_report_rows(target_company uuid,first_day date,last_day date) returns table(day date,invoice jsonb) language plpgsql stable security definer set search_path='' as $body$

declare management boolean; seller text;
begin
  management := coalesce(private.company_access(target_company),'') in ('owner','admin');
  if not management and private.field_workspace(target_company)='seller' then
    select private.followup_name_key(m.sales_rep) into seller from public.company_members m
    where m.company_id=target_company and m.user_id=auth.uid() and m.active;
    if coalesce(seller,'')='' then raise exception 'No tienes un vendedor asignado.' using errcode='42501'; end if;
  end if;
  return query select r.day,r.invoice from eva_compact.eva_visible_invoice_rows(target_company,first_day,last_day,management,seller) r;
end
$body$;
create or replace function eva_compact.eva_report_page_rows(target_company uuid,first_day date,last_day date,
  filters jsonb, sort_by text, page_number integer) returns table(day date,invoice jsonb)
language plpgsql stable security definer set search_path='' set plan_cache_mode='force_custom_plan' as $body$

declare management boolean; seller text;
begin
  management := coalesce(private.company_access(target_company),'') in ('owner','admin');
  if not management and private.field_workspace(target_company)='seller' then
    select private.followup_name_key(m.sales_rep) into seller from public.company_members m
    where m.company_id=target_company and m.user_id=auth.uid() and m.active;
    if coalesce(seller,'')='' then raise exception 'No tienes un vendedor asignado.' using errcode='42501'; end if;
  end if;
  return query
  select r.day,r.invoice from eva_compact.eva_visible_invoice_rows(target_company,first_day,last_day,management,seller) r
  where eva_compact.eva_report_filter(r.invoice,filters)
  order by
    case when sort_by='date-asc' then r.day end,
    case when sort_by='amount-asc' then (r.invoice->>'amount')::numeric end,
    case when sort_by='amount-desc' then (r.invoice->>'amount')::numeric end desc,
    case when right(sort_by,4)='-asc' then r.invoice->>case split_part(sort_by,'-',1)
      when 'customer' then 'customer' when 'number' then 'number' when 'route' then 'route'
      when 'payment' then 'paymentMethod' when 'seller' then 'seller' when 'location' then 'location' end end,
    case when right(sort_by,5)='-desc' then r.invoice->>case split_part(sort_by,'-',1)
      when 'customer' then 'customer' when 'number' then 'number' when 'route' then 'route'
      when 'payment' then 'paymentMethod' when 'seller' then 'seller' when 'location' then 'location' end end desc,
    r.day desc,
    r.invoice->>'number',
    r.invoice->>'id'
  limit 25 offset greatest(0,page_number)::bigint*25;
end
$body$;
revoke all on function eva_compact.eva_report_page_rows(uuid,date,date,jsonb,text,integer) from public, anon, authenticated, service_role;
create or replace function public.eva_sales_summary(target_company uuid,first_day date,last_day date,portfolio_from date,portfolio_to date,filters jsonb) returns jsonb language sql stable security definer set search_path='' as $body$
with scoped as materialized (
 select day,(invoice->>'amount')::numeric amount,invoice->>'customer' raw_customer,
 invoice->>'seller' seller_name,invoice->>'location' location_name,btrim(invoice->>'route') raw_route,
 lower(btrim(invoice->>'paymentMethod')) payment_method,
 coalesce(nullif(invoice->>'customer',''),'Cliente sin nombre') customer,
 coalesce(nullif(btrim(invoice->>'route'),''),'Sin ruta') route,
 eva_compact.eva_report_filter(invoice,filters) matches
 from eva_compact.eva_report_rows(target_company,greatest(portfolio_from,date '2025-01-01'),portfolio_to)
), filtered as materialized (
  select day,amount,raw_customer,seller_name,location_name,customer,route from scoped where matches
), period as materialized (
  select * from filtered where day between first_day and last_day
), customer_stats as (
  select customer as name,sum(amount) amount,count(*) count,min(day) first,max(day) last from filtered group by 1
), route_stats as (
  select route name,sum(amount) amount,count(*) count,count(distinct raw_customer) customers
  from period group by 1
), months as (
  select date_trunc('month',d)::date as month,greatest(d::date,first_day) start_day,
    least((d+interval '1 month - 1 day')::date,last_day) end_day
  from generate_series(date_trunc('month',greatest(first_day,date '2025-01-01')::timestamp),
    date_trunc('month',last_day::timestamp),interval '1 month') d
), pending as (
  select m.month from months m
  cross join lateral (
    select count(*) n,max(b.committed_at) stamp,range_agg(daterange(b.date_from,b.date_to,'[]')) coverage
    from eva_compact.import_blocks b where b.company_id=target_company and b.source='salesDetails'
      and b.date_from <= (m.month+interval '1 month - 1 day')::date and b.date_to>=m.month
  ) marks
  where (coalesce(private.company_access(target_company),'') in ('owner','admin')
     or private.field_workspace(target_company)='seller')
    and (not coalesce(marks.coverage @> daterange(m.start_day,m.end_day,'[]'),false)
      or not exists(select from eva_compact.sales_reporting_months s
        join eva_compact.reporting_indexed_months i using(company_id,month_start)
        where s.company_id=target_company and s.month_start=m.month and i.built_at=s.built_at
        and s.block_count=marks.n and s.last_block_at is not distinct from marks.stamp))
)
select jsonb_build_object(
  'count',(select count(*) from period),'available',(select count(*) from scoped),
  'customers_count',(select count(distinct raw_customer) from period),
  'total',(select coalesce(sum(amount),0) from period),
  'months',coalesce((select jsonb_object_agg(m,total) from (
    select date_trunc('month',day::timestamp)::date m,sum(amount) total from period group by 1
  ) q),'{}'::jsonb),
  'pending',coalesce((select jsonb_agg(month order by month) from pending),'[]'::jsonb),
  'customers',coalesce((select jsonb_agg(to_jsonb(x)) from customer_stats x),'[]'::jsonb),
  'routes',coalesce((select jsonb_agg(to_jsonb(x)) from route_stats x),'[]'::jsonb),
  'sellers',coalesce((select jsonb_object_agg(label,value) from (select seller_name label,sum(amount) value from period where coalesce(seller_name,'')<>'' group by 1) x),'{}'::jsonb),
  'locations',coalesce((select jsonb_object_agg(label,value) from (select location_name label,sum(amount) value from period where coalesce(location_name,'')<>'' group by 1) x),'{}'::jsonb),
  'period_customers',coalesce((select jsonb_object_agg(customer,amount) from (select customer,sum(amount) amount from period group by 1 order by amount desc limit 8) x),'{}'::jsonb),
  'options',jsonb_strip_nulls(jsonb_build_object('seller',(select jsonb_agg(distinct seller_name order by seller_name) from scoped where coalesce(seller_name,'')<>''),
'location',(select jsonb_agg(distinct location_name order by location_name) from scoped where coalesce(location_name,'')<>''),
'customer',(select jsonb_agg(distinct raw_customer order by raw_customer) from scoped where coalesce(raw_customer,'')<>''),
'route',(select jsonb_agg(distinct raw_route order by raw_route) from scoped where coalesce(raw_route,'')<>''),
'payment',(select jsonb_agg(distinct payment_method order by payment_method) from scoped where coalesce(payment_method,'')<>'')))
);
$body$;
CREATE OR REPLACE FUNCTION public.eva_sales_page(target_company uuid, first_day date, last_day date, filters jsonb, sort_by text, page_number integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
select coalesce(jsonb_agg(r.invoice order by r.ordinality),'[]'::jsonb)
from eva_compact.eva_report_page_rows(target_company,greatest(first_day,date '2025-01-01'),
  last_day,filters,sort_by,page_number) with ordinality r;
$function$;
commit;
