begin;
set local lock_timeout = '2s';

do $preflight$
begin
  if not exists (
    select from pg_proc where oid='public.eva_sales_summary(uuid,date,date,date,date,jsonb)'::regprocedure
      and proowner=current_user::regrole
      and md5(replace(prosrc,chr(13),'')) in
        ('b1642ebe715bafda0a7c189691980fdb','b5e07ac85a86a7dc2ff38f9afbf4f6eb','e2cda3883939bd2b64e0e92514d48051')
  ) or (
    to_regprocedure('eva_compact.eva_sales_summary_detail(uuid,date,date,date,date,jsonb)') is not null
    and not exists(select from pg_proc
      where oid=to_regprocedure('eva_compact.eva_sales_summary_detail(uuid,date,date,date,date,jsonb)')
        and md5(replace(prosrc,chr(13),''))='b1642ebe715bafda0a7c189691980fdb' and proowner=current_user::regrole)
  ) then
    raise exception 'Versión incompatible de EVA reporting performance';
  end if;
  if not exists (select from cron.job where jobname='eva-200-sales-reporting' and database=current_database()) then
    raise exception 'Falta el programador de la caché base';
  end if;
end
$preflight$;

-- Also cover reinstallations where the pagination migration is already present.
alter function eva_compact.eva_report_page_rows(uuid,date,date,jsonb,text,integer)
  set plan_cache_mode='force_custom_plan';

-- La clave existente comienza por mes. Este índice permite partir del ledger
-- de exclusiones y localizar únicamente los meses donde aparece el documento.
create index if not exists eva_reporting_document_month
  on eva_compact.reporting_invoice_rows(company_id,document_id,month_start);

create table if not exists eva_compact.kpi_month_generation (
  company_id uuid not null,
  month_start date not null,
  built_at timestamptz not null,
  exclusions jsonb not null,
  daily_enabled boolean not null,
  monthly_enabled boolean not null,
  primary key (company_id,month_start)
);
create table if not exists eva_compact.kpi_rollup (
  company_id uuid not null,
  month_start date not null,
  grain text not null check (grain in ('day','month')),
  first_day date not null,
  last_day date not null,
  raw_customer text,
  seller_name text,
  seller_key text,
  location_name text,
  raw_route text,
  payment_method text,
  amount numeric,
  invoice_count bigint not null,
  foreign key (company_id,month_start) references eva_compact.kpi_month_generation
    on delete cascade
);
create index if not exists eva_kpi_rollup_period
  on eva_compact.kpi_rollup(company_id,month_start,grain);
create table if not exists eva_compact.kpi_calendar (
  company_id uuid not null,
  month_start date not null,
  sale_day date not null,
  monthly boolean not null,
  amount numeric,
  invoice_count bigint not null,
  primary key(company_id,month_start,monthly,sale_day),
  foreign key(company_id,month_start) references eva_compact.kpi_month_generation on delete cascade
);
create table if not exists eva_compact.kpi_common_result (
  company_id uuid not null,
  slot text not null check (slot in ('current','previous','all')),
  first_day date not null,
  last_day date not null,
  generation jsonb not null,
  payload jsonb not null,
  primary key (company_id,slot)
);
-- Compact analytical projection. JSON remains the source for archive and
-- generation-miss fallback. The projection contains no invoice payloads.
create table if not exists eva_compact.kpi_typed_month (
  company_id uuid not null,
  month_start date not null,
  built_at timestamptz not null,
  primary key(company_id,month_start)
);
create table if not exists eva_compact.kpi_typed_invoice (
  company_id uuid not null,
  month_start date not null,
  sale_day date not null,
  document_id text not null,
  invoice_number text,
  amount numeric,
  customer text,
  seller text,
  seller_key text,
  location text,
  route text,
  payment text,
  foreign key(company_id,month_start) references eva_compact.kpi_typed_month on delete cascade
);
create index if not exists eva_kpi_typed_period on eva_compact.kpi_typed_invoice(company_id,month_start,sale_day);
create index if not exists eva_kpi_typed_seller on eva_compact.kpi_typed_invoice(company_id,seller_key,month_start,sale_day);
alter table eva_compact.kpi_typed_month enable row level security;
alter table eva_compact.kpi_typed_invoice enable row level security;
revoke all on eva_compact.kpi_typed_month,eva_compact.kpi_typed_invoice from public,anon,authenticated,service_role;
alter table eva_compact.kpi_month_generation enable row level security;
alter table eva_compact.kpi_rollup enable row level security;
alter table eva_compact.kpi_calendar enable row level security;
alter table eva_compact.kpi_common_result enable row level security;
revoke all on eva_compact.kpi_month_generation,eva_compact.kpi_rollup,eva_compact.kpi_calendar,eva_compact.kpi_common_result
  from public,anon,authenticated,service_role;

create or replace function eva_compact.kpi_exclusions(company uuid, from_month date, thru_month date)
returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_array(x.internal_id,x.event_key,r.month_start)
    order by x.internal_id,x.event_key,r.month_start),'[]'::jsonb)
  from eva_sync.document_exclusions x
  cross join lateral (
    select distinct i.month_start from eva_compact.reporting_invoice_rows i
    where i.company_id=company and i.document_id=x.internal_id
      and i.month_start between from_month and thru_month
  ) r
  where x.company_id=company and x.document_type='invoice'
$$;

create or replace function eva_compact.kpi_archive_free(company uuid)
returns boolean language sql stable set search_path='' as $$
  select not exists(select from public.eva_transaction_archive_state where company_id=company)
    and not exists(select from public.sales_invoice_months where company_id=company)
$$;

create or replace function eva_compact.kpi_project_month(company uuid, target_month date, indexed_at timestamptz)
returns void language plpgsql set search_path='' as $$
begin
  if exists(select from eva_compact.kpi_typed_month t where t.company_id=company
    and t.month_start=target_month and t.built_at=indexed_at) then return; end if;
  delete from eva_compact.kpi_typed_month where company_id=company and month_start=target_month;
  insert into eva_compact.kpi_typed_month values(company,target_month,indexed_at);
  insert into eva_compact.kpi_typed_invoice
  select company,target_month,r.sale_day,r.document_id,r.invoice->>'number',(r.invoice->>'amount')::numeric,
    r.invoice->>'customer',r.invoice->>'seller',private.followup_name_key(r.invoice->>'seller'),
    r.invoice->>'location',btrim(r.invoice->>'route'),lower(btrim(r.invoice->>'paymentMethod'))
  from eva_compact.reporting_invoice_rows r
  where r.company_id=company and r.month_start=target_month;
end
$$;

create or replace function eva_compact.kpi_typed_ready(company uuid, lo date, hi date)
returns boolean language sql stable set search_path='' as $$
  select exists(select from eva_compact.kpi_typed_month t where t.company_id=company
      and t.month_start between date_trunc('month',lo)::date and hi)
    and not exists(select from eva_compact.reporting_indexed_months i
      left join eva_compact.kpi_typed_month t using(company_id,month_start)
      where i.company_id=company and i.month_start between date_trunc('month',lo)::date and hi
      and i.built_at is distinct from t.built_at)
    and not exists(select from eva_compact.kpi_typed_month t
      left join eva_compact.reporting_indexed_months i using(company_id,month_start)
      where t.company_id=company and t.month_start between date_trunc('month',lo)::date and hi
      and i.built_at is null)
$$;

create or replace function eva_compact.kpi_generation(company uuid, lo date, hi date)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_array(
    '20261210080000-v1',
    (select jsonb_agg(jsonb_build_array(i.month_start,i.built_at,s.built_at,s.block_count,s.last_block_at)
      order by i.month_start)
     from eva_compact.reporting_indexed_months i
     left join eva_compact.sales_reporting_months s using(company_id,month_start)
     where i.company_id=company and i.month_start between date_trunc('month',lo)::date and hi),
    (select jsonb_agg(jsonb_build_array(b.date_from,b.date_to,b.committed_at) order by b.date_from,b.date_to)
     from eva_compact.import_blocks b where b.company_id=company and b.source='salesDetails'
       and b.date_from <= (date_trunc('month',hi)+interval '1 month - 1 day')::date
       and b.date_to >= date_trunc('month',lo)::date),
    eva_compact.kpi_exclusions(company,date_trunc('month',lo)::date,date_trunc('month',hi)::date))
$$;

create or replace function eva_compact.kpi_build_month(company uuid, target_month date)
returns void language plpgsql set search_path='' as $$
declare
  indexed_at timestamptz;
  exclusions jsonb;
begin
  select built_at into strict indexed_at from eva_compact.reporting_indexed_months
    where company_id=company and month_start=target_month;
  perform eva_compact.kpi_project_month(company,target_month,indexed_at);
  exclusions := eva_compact.kpi_exclusions(company,target_month,target_month);
  delete from eva_compact.kpi_month_generation where company_id=company and month_start=target_month;
  insert into eva_compact.kpi_month_generation values(company,target_month,indexed_at,exclusions,false,false);

  with facts as materialized (
    select r.sale_day,r.invoice->>'customer' customer,r.invoice->>'seller' seller,
      r.invoice->>'location' location,btrim(r.invoice->>'route') route,
      lower(btrim(r.invoice->>'paymentMethod')) payment,(r.invoice->>'amount')::numeric amount
    from eva_compact.reporting_invoice_rows r
    where r.company_id=company and r.month_start=target_month and not exists(
      select from eva_sync.document_exclusions x where x.company_id=company
      and x.document_type='invoice' and x.internal_id=r.document_id)
  ), cells as materialized (
    select grouping(v.sale_day)=1 monthly,min(v.sale_day) first_day,max(v.sale_day) last_day,
      v.customer,v.seller,v.location,v.route,v.payment,sum(v.amount) amount,count(*) n
    from facts v group by v.customer,v.seller,v.location,v.route,v.payment,grouping sets ((v.sale_day),())
  ), size as (
    select coalesce(sum(n) filter (where monthly),0) total,
      count(*) filter (where not monthly) daily,count(*) filter (where monthly) monthly
    from cells
  ), admission as (
    -- Persiste solo combinaciones que reducen al menos la mitad de las filas.
    update eva_compact.kpi_month_generation g
    set monthly_enabled=s.monthly*2<=s.total,daily_enabled=(s.monthly+s.daily)*2<=s.total
    from size s where g.company_id=company and g.month_start=target_month
    returning g.monthly_enabled,g.daily_enabled
  ), dimensions as (
    insert into eva_compact.kpi_rollup
    select company,target_month,case when c.monthly then 'month' else 'day' end,
      c.first_day,c.last_day,c.customer,c.seller,private.followup_name_key(c.seller),
      c.location,c.route,c.payment,c.amount,c.n
    from cells c cross join admission a
    where (c.monthly and a.monthly_enabled) or (not c.monthly and a.daily_enabled)
  )
  insert into eva_compact.kpi_calendar
  select company,target_month,coalesce(v.sale_day,target_month),grouping(v.sale_day)=1,sum(v.amount),count(*)
  from facts v group by grouping sets ((v.sale_day),());

  if eva_compact.kpi_exclusions(company,target_month,target_month) is distinct from exclusions then
    delete from eva_compact.kpi_month_generation where company_id=company and month_start=target_month;
    return;
  end if;

end
$$;

-- La ruta agregada conserva etiquetas originales para DISTINCT y filtros.
-- Una ventana que parte un mes usa días; los meses sin reducción suficiente
-- o con una generación anterior usan los hechos de ese mismo mes.
create or replace function eva_compact.kpi_cells(
  company uuid, lo date, hi date, active_lo date, active_hi date, seller_scope text
) returns table(first_day date,last_day date,month_start date,amount numeric,invoice_count bigint,
  raw_customer text,seller_name text,location_name text,raw_route text,payment_method text)
language sql stable set search_path='' as $$
  with months as materialized (
    select m::date as month_start,(m+interval '1 month - 1 day')::date as month_end
    from generate_series(date_trunc('month',lo::timestamp),date_trunc('month',hi::timestamp),interval '1 month') m
  ), choices as materialized (
    select m.*,case
      when g.built_at is distinct from i.built_at or g.exclusions is distinct from
        eva_compact.kpi_exclusions(company,m.month_start,m.month_start) then null
      when g.monthly_enabled and m.month_start>=lo and m.month_end<=hi
        and ((m.month_start>=active_lo and m.month_end<=active_hi)
          or m.month_end<active_lo or m.month_start>active_hi) then 'month'
      when g.daily_enabled then 'day'
      end grain
    from months m
    left join eva_compact.kpi_month_generation g on g.company_id=company and g.month_start=m.month_start
    left join eva_compact.reporting_indexed_months i on i.company_id=company and i.month_start=m.month_start
  )
  select r.first_day,r.last_day,r.month_start,r.amount,r.invoice_count,
    r.raw_customer,r.seller_name,r.location_name,r.raw_route,r.payment_method
  from choices m join eva_compact.kpi_rollup r
    on r.company_id=company and r.month_start=m.month_start and r.grain=m.grain
  where r.first_day>=lo and r.last_day<=hi and (seller_scope is null or r.seller_key=seller_scope)
  union all
  select r.sale_day,r.sale_day,r.month_start,(r.invoice->>'amount')::numeric,1::bigint,
    r.invoice->>'customer',r.invoice->>'seller',r.invoice->>'location',btrim(r.invoice->>'route'),
    lower(btrim(r.invoice->>'paymentMethod'))
  from choices m join eva_compact.reporting_invoice_rows r
    on r.company_id=company and r.month_start=m.month_start
  where m.grain is null and r.sale_day between lo and hi
    and (seller_scope is null or private.followup_name_key(r.invoice->>'seller')=seller_scope)
    and not exists(select from eva_sync.document_exclusions x where x.company_id=company
      and x.document_type='invoice' and x.internal_id=r.document_id)
$$;
create or replace function eva_compact.kpi_calendar_totals(company uuid, lo date, hi date)
returns table(month_start date,amount numeric,n bigint)
language sql stable set search_path='' as $$
  with periods as materialized (
    select m::date month_start,(m+interval '1 month - 1 day')::date month_end,
      i.built_at is not null and i.built_at=g.built_at
        and g.exclusions=eva_compact.kpi_exclusions(company,m::date,m::date) as usable
    from generate_series(date_trunc('month',lo::timestamp),date_trunc('month',hi::timestamp),interval '1 month') m
    left join eva_compact.reporting_indexed_months i on i.company_id=company and i.month_start=m::date
    left join eva_compact.kpi_month_generation g using(company_id,month_start)
  )
  select p.month_start,sum(c.amount),sum(c.invoice_count)::bigint
  from periods p join eva_compact.kpi_calendar c on c.company_id=company and c.month_start=p.month_start
  where p.usable and c.invoice_count>0 and
    c.monthly=(p.month_start>=lo and p.month_end<=hi)
    and (c.monthly or c.sale_day between lo and hi)
  group by p.month_start
  union all
  select p.month_start,sum((r.invoice->>'amount')::numeric),count(*)
  from periods p join eva_compact.reporting_invoice_rows r on r.company_id=company and r.month_start=p.month_start
  where not coalesce(p.usable,false) and r.sale_day between lo and hi and not exists(
    select from eva_sync.document_exclusions x where x.company_id=company
    and x.document_type='invoice' and x.internal_id=r.document_id)
  group by p.month_start
$$;

create or replace function eva_compact.kpi_composed(
  target_company uuid,first_day date,last_day date,portfolio_from date,portfolio_to date,
  filters jsonb,seller_scope text
) returns jsonb language sql stable set search_path='' as $body$
with scoped as materialized (
  select r.first_day start_at,r.last_day end_at,r.month_start,r.invoice_count,r.amount,
    r.raw_customer,r.seller_name,r.location_name,r.raw_route,r.payment_method,
    coalesce(nullif(r.raw_customer,''),'Cliente sin nombre') customer,
    coalesce(nullif(r.raw_route,''),'Sin ruta') route,
    (coalesce(filters->>'seller','')='' or r.seller_name=filters->>'seller')
      and (coalesce(filters->>'location','')='' or lower(btrim(r.location_name))=lower(btrim(filters->>'location')))
      and (coalesce(filters->>'route','')='' or r.raw_route=filters->>'route')
      and (coalesce(filters->>'payment','')='' or r.payment_method=filters->>'payment')
      and (coalesce(filters->>'customer','')='' or lower(btrim(r.raw_customer))=lower(btrim(filters->>'customer'))) matches
  from eva_compact.kpi_cells(target_company,greatest(portfolio_from,date '2025-01-01'),portfolio_to,
    first_day,last_day,seller_scope) r
), filtered as materialized (
  select start_at,end_at,month_start,invoice_count,amount,raw_customer,seller_name,location_name,customer,route
  from scoped where matches
), period as materialized (
  select * from filtered where start_at>=first_day and end_at<=last_day
), use_calendar as (
  select seller_scope is null and coalesce(filters->>'seller','')=''
    and coalesce(filters->>'location','')='' and coalesce(filters->>'route','')=''
    and coalesce(filters->>'payment','')='' and coalesce(filters->>'customer','')='' enabled
), period_totals as materialized (
  select t.month_start,t.amount,t.n
  from use_calendar u cross join lateral eva_compact.kpi_calendar_totals(target_company,
    greatest(first_day,portfolio_from,date '2025-01-01'),least(last_day,portfolio_to)) t
  where u.enabled
  union all
  select p.month_start,sum(p.amount),sum(p.invoice_count)::bigint
  from period p cross join use_calendar u where not u.enabled group by p.month_start
), customer_stats as (
  select customer as name,sum(amount) amount,sum(invoice_count)::bigint count,min(start_at) first,max(end_at) last from filtered group by 1
), route_stats as (
  select route name,sum(amount) amount,sum(invoice_count)::bigint count,count(distinct raw_customer) customers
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
  where (not coalesce(marks.coverage @> daterange(m.start_day,m.end_day,'[]'),false)
      or not exists(select from eva_compact.sales_reporting_months s
        join eva_compact.reporting_indexed_months i using(company_id,month_start)
        where s.company_id=target_company and s.month_start=m.month and i.built_at=s.built_at
        and s.block_count=marks.n and s.last_block_at is not distinct from marks.stamp))
), portfolio_options as (
  select jsonb_strip_nulls(jsonb_build_object(
    'seller',(select jsonb_agg(distinct seller_name order by seller_name) from scoped where coalesce(seller_name,'')<>''),
    'location',(select jsonb_agg(distinct location_name order by location_name) from scoped where coalesce(location_name,'')<>''),
    'customer',(select jsonb_agg(distinct raw_customer order by raw_customer) from scoped where coalesce(raw_customer,'')<>''),
    'route',(select jsonb_agg(distinct raw_route order by raw_route) from scoped where coalesce(raw_route,'')<>''),
    'payment',(select jsonb_agg(distinct payment_method order by payment_method) from scoped where coalesce(payment_method,'')<>'')
  )) options
)
select jsonb_build_object(
  'count',(select coalesce(sum(n),0)::bigint from period_totals),'available',(select coalesce(sum(invoice_count),0)::bigint from scoped),
  'customers_count',(select count(distinct raw_customer) from period),
  'total',(select coalesce(sum(amount),0) from period_totals),
  'months',coalesce((select jsonb_object_agg(month_start,amount) from period_totals),'{}'::jsonb),
  'pending',coalesce((select jsonb_agg(month order by month) from pending),'[]'::jsonb),
  'customers',coalesce((select jsonb_agg(to_jsonb(x)) from customer_stats x),'[]'::jsonb),
  'routes',coalesce((select jsonb_agg(to_jsonb(x)) from route_stats x),'[]'::jsonb),
  'sellers',coalesce((select jsonb_object_agg(label,value) from (select seller_name label,sum(amount) value from period where coalesce(seller_name,'')<>'' group by 1) x),'{}'::jsonb),
  'locations',coalesce((select jsonb_object_agg(label,value) from (select location_name label,sum(amount) value from period where coalesce(location_name,'')<>'' group by 1) x),'{}'::jsonb),
  'period_customers',coalesce((select jsonb_object_agg(customer,amount) from (select customer,sum(amount) amount from period group by 1 order by amount desc limit 8) x),'{}'::jsonb),
  'options',(select options from portfolio_options)
);
$body$;

-- Compone indicadores desde una sola agrupación de dimensiones. Los recuentos
-- distintos se resuelven con las claves exactas de cliente y ruta-cliente.
create or replace function eva_compact.kpi_personalized(
  target_company uuid, first_day date, last_day date, portfolio_from date,
  portfolio_to date, filters jsonb, seller_scope text
) returns jsonb language sql stable set search_path='' as $typed$
with bounds as (
  select greatest(portfolio_from,date '2025-01-01') lo,portfolio_to hi
), saved_portfolio as materialized (
  select p.available,p.options
  from (
    select r.payload from eva_compact.kpi_common_result r cross join bounds b
    where seller_scope is null and r.company_id=target_company
      and r.first_day=b.lo and r.last_day=b.hi
      and r.generation=eva_compact.kpi_generation(target_company,b.lo,b.hi)
    limit 1
  ) selected
  cross join lateral jsonb_to_record(selected.payload) p(available bigint,options jsonb)
), excluded_documents as materialized (
  select x.internal_id from eva_sync.document_exclusions x
  where x.company_id=target_company and x.document_type='invoice'
), combinations as materialized (
  select grouping(r.customer,coalesce(nullif(r.route,''),'Sin ruta'),r.seller,r.location,r.month_start) dimension,
    r.customer,coalesce(nullif(r.route,''),'Sin ruta') route,r.seller,r.location,r.month_start,
    count(*) n,sum(r.amount) amount,min(r.sale_day) first_day,max(r.sale_day) last_day,
    count(*) filter(where r.sale_day between first_day and last_day) period_n,
    sum(r.amount) filter(where r.sale_day between first_day and last_day) period_amount
  from eva_compact.kpi_typed_invoice r cross join bounds b
  where r.company_id=target_company and r.month_start between date_trunc('month',b.lo)::date and b.hi
    and r.sale_day between b.lo and b.hi and (seller_scope is null or r.seller_key=seller_scope)
    and not exists(select from excluded_documents x where x.internal_id=r.document_id)
    and (coalesce(filters->>'seller','')='' or r.seller=filters->>'seller')
    and (coalesce(filters->>'location','')='' or lower(btrim(r.location))=lower(btrim(filters->>'location')))
    and (coalesce(filters->>'route','')='' or r.route=filters->>'route')
    and (coalesce(filters->>'payment','')='' or r.payment=filters->>'payment')
    and (coalesce(filters->>'customer','')='' or lower(btrim(r.customer))=lower(btrim(filters->>'customer')))
    and (filters->>'minimum' is null or r.amount>=(filters->>'minimum')::numeric)
    and (filters->>'maximum' is null or r.amount<=(filters->>'maximum')::numeric)
    and (coalesce(btrim(filters->>'query'),'')=''
      or strpos(lower(concat_ws(' ',r.customer,r.invoice_number)),lower(btrim(filters->>'query')))>0)
  group by grouping sets ((r.customer,coalesce(nullif(r.route,''),'Sin ruta')),(r.seller),(r.location),(r.month_start))
), customer_keys as materialized (
  select customer,sum(amount) amount,sum(n) n,min(first_day) first_day,max(last_day) last_day,
    sum(period_amount) period_amount,sum(period_n) period_n
  from combinations where dimension=7 group by customer
), customers as materialized (
  select coalesce(nullif(customer,''),'Cliente sin nombre') name,
    sum(amount) amount,sum(n)::bigint count,min(first_day) first,max(last_day) last,
    sum(period_amount) period_amount,sum(period_n) period_n
  from customer_keys group by 1
), routes as (
  select route name,sum(period_amount) amount,sum(period_n)::bigint count,count(customer) customers
  from combinations where dimension=7 and period_n>0 group by 1
), labels as (
  select grouping(r.customer,r.seller,r.location,r.route,r.payment) dimension,
    r.customer,r.seller,r.location,r.route,r.payment,count(*) n
  from eva_compact.kpi_typed_invoice r cross join bounds b
  where not exists(select from saved_portfolio)
    and r.company_id=target_company and r.month_start between date_trunc('month',b.lo)::date and b.hi
    and r.sale_day between b.lo and b.hi and (seller_scope is null or r.seller_key=seller_scope)
    and not exists(select from excluded_documents x where x.internal_id=r.document_id)
  group by grouping sets ((),(r.customer),(r.seller),(r.location),(r.route),(r.payment))
), live_portfolio as (
  select max(n) filter(where dimension=31) available,
    jsonb_strip_nulls(jsonb_build_object(
      'customer',jsonb_agg(customer order by customer) filter(where dimension=15 and coalesce(customer,'')<>''),
      'seller',jsonb_agg(seller order by seller) filter(where dimension=23 and coalesce(seller,'')<>''),
      'location',jsonb_agg(location order by location) filter(where dimension=27 and coalesce(location,'')<>''),
      'route',jsonb_agg(route order by route) filter(where dimension=29 and coalesce(route,'')<>''),
      'payment',jsonb_agg(payment order by payment) filter(where dimension=30 and coalesce(payment,'')<>'')
    )) options from labels
), months as (
  select c.month_start,c.period_amount,c.period_n from combinations c where c.dimension=30 and c.period_n>0
), coverage_months as (
  select d::date as month,greatest(d::date,first_day) start_day,
    least((d+interval '1 month - 1 day')::date,last_day) end_day
  from generate_series(date_trunc('month',greatest(first_day,date '2025-01-01')::timestamp),
    date_trunc('month',last_day::timestamp),interval '1 month') d
), pending as (
  select m.month from coverage_months m
  cross join lateral (
    select count(*) n,max(b.committed_at) stamp,range_agg(daterange(b.date_from,b.date_to,'[]')) coverage
    from eva_compact.import_blocks b where b.company_id=target_company and b.source='salesDetails'
      and b.date_from <= (m.month+interval '1 month - 1 day')::date and b.date_to>=m.month
  ) marks
  where not coalesce(marks.coverage @> daterange(m.start_day,m.end_day,'[]'),false)
    or not exists(select from eva_compact.sales_reporting_months s
      join eva_compact.reporting_indexed_months i using(company_id,month_start)
      where s.company_id=target_company and s.month_start=m.month and i.built_at=s.built_at
        and s.block_count=marks.n and s.last_block_at is not distinct from marks.stamp)
)
select jsonb_build_object(
  'count',(select coalesce(sum(period_n),0)::bigint from months),
  'available',coalesce((select available from saved_portfolio),(select available from live_portfolio),0),
  'customers_count',(select count(customer) from customer_keys where period_n>0),
  'total',(select coalesce(sum(period_amount),0) from months),
  'months',coalesce((select jsonb_object_agg(month_start,period_amount) from months),'{}'::jsonb),
  'pending',coalesce((select jsonb_agg(month order by month) from pending),'[]'::jsonb),
  'customers',coalesce((select jsonb_agg(to_jsonb(x)) from (select name,amount,count,first,last from customers) x),'[]'::jsonb),
  'routes',coalesce((select jsonb_agg(to_jsonb(x)) from routes x),'[]'::jsonb),
  'sellers',coalesce((select jsonb_object_agg(seller,period_amount) from combinations
    where dimension=27 and period_n>0 and coalesce(seller,'')<>''),'{}'::jsonb),
  'locations',coalesce((select jsonb_object_agg(location,period_amount) from combinations
    where dimension=29 and period_n>0 and coalesce(location,'')<>''),'{}'::jsonb),
  'period_customers',coalesce((select jsonb_object_agg(name,period_amount)
    from (select name,period_amount from customers where period_n>0 order by period_amount desc limit 8) x),'{}'::jsonb),
  'options',coalesce((select options from saved_portfolio),(select options from live_portfolio),'{}'::jsonb)
)
$typed$;

create or replace function eva_compact.kpi_fill_result(company uuid, result_slot text, lo date, hi date)
returns boolean language sql volatile set search_path='' as $$
  with eligible as materialized (
    select eva_compact.kpi_generation(company,lo,hi) generation
    where eva_compact.kpi_archive_free(company)
      and pg_try_advisory_xact_lock(hashtextextended(company::text||':'||result_slot,200080))
  ), saved as (
    insert into eva_compact.kpi_common_result
    select company,result_slot,lo,hi,e.generation,eva_compact.kpi_composed(company,lo,hi,lo,hi,'{}',null)
    from eligible e
    where not exists(select from eva_compact.kpi_common_result r
      where r.company_id=company and r.slot=result_slot and r.first_day=lo and r.last_day=hi
        and r.generation=e.generation)
    on conflict(company_id,slot) do update set first_day=excluded.first_day,last_day=excluded.last_day,
      generation=excluded.generation,payload=excluded.payload
    returning 1
  ) select exists(select from saved)
$$;

create or replace function eva_compact.kpi_common_ranges()
returns table(company_id uuid,slot text,lo date,hi date)
language sql stable set search_path='' as $$
  with limits as (
    select b.company_id,greatest(min(b.date_from),date '2025-01-01') starts_on,
      least(max(b.date_to),(now() at time zone 'America/New_York')::date-1) ends_on
    from eva_compact.import_blocks b where b.source='salesDetails' and b.date_to>=date '2025-01-01'
    group by b.company_id
  ), ranges as (
    select l.company_id,v.slot,v.lo,v.hi,v.priority from limits l
    cross join lateral (values
      ('current',greatest(l.starts_on,date_trunc('year',l.ends_on)::date),l.ends_on,1),
      ('previous',greatest(l.starts_on,(date_trunc('year',l.ends_on)-interval '1 year')::date),
        (date_trunc('year',l.ends_on)-interval '1 day')::date,2),
      ('all',l.starts_on,l.ends_on,3)
    ) v(slot,lo,hi,priority)
    where v.lo<=v.hi
  )
  select distinct on(r.company_id,r.lo,r.hi) r.company_id,r.slot,r.lo,r.hi
  from ranges r order by r.company_id,r.lo,r.hi,r.priority
$$;

create table if not exists eva_compact.kpi_retry (
  company_id uuid not null,
  task text not null,
  retry_at timestamptz not null,
  error_code text not null,
  primary key(company_id,task)
);
alter table eva_compact.kpi_retry enable row level security;
revoke all on eva_compact.kpi_retry from public,anon,authenticated,service_role;

create or replace function eva_compact.kpi_prepare_next()
returns text language plpgsql set search_path='' set lock_timeout='250ms' as $$
declare
  work record;
begin
  -- Comparte exclusión mutua con el constructor de la caché base y las
  -- publicaciones protegidas por lease. Cada turno ejecuta una sola unidad.
  if not pg_try_advisory_xact_lock(816204200) or
    exists(select from eva_sync.scheduler_pilot where expires_at>clock_timestamp()) then
    return 'busy';
  end if;
  select r.company_id,r.slot task,r.lo,r.hi,null::date as month_start into work
  from eva_compact.kpi_common_ranges() r
  where eva_compact.kpi_archive_free(r.company_id)
    and not exists(select from eva_compact.kpi_retry x
      where (x.company_id,x.task)=(r.company_id,r.slot) and x.retry_at>clock_timestamp())
    and not exists(select from eva_compact.kpi_common_result x
      where (x.company_id,x.slot,x.first_day,x.last_day)=(r.company_id,r.slot,r.lo,r.hi)
      and x.generation=eva_compact.kpi_generation(r.company_id,r.lo,r.hi))
  order by r.hi desc,(r.hi-r.lo) limit 1;
  if not found then
    select i.company_id,i.month_start::text task,null::date lo,null::date hi,i.month_start into work
    from eva_compact.reporting_indexed_months i
    left join eva_compact.kpi_month_generation g using(company_id,month_start)
    left join eva_compact.kpi_typed_month t using(company_id,month_start)
    where (g.built_at is distinct from i.built_at or t.built_at is distinct from i.built_at
      or g.exclusions is distinct from eva_compact.kpi_exclusions(i.company_id,i.month_start,i.month_start))
      and not exists(select from eva_compact.kpi_retry x where (x.company_id,x.task)=(i.company_id,i.month_start::text)
        and x.retry_at>clock_timestamp())
    order by i.month_start desc,i.company_id limit 1;
    if not found then return 'idle'; end if;
  end if;

  begin
    if work.month_start is null then
      if not eva_compact.kpi_fill_result(work.company_id,work.task,work.lo,work.hi) then return 'busy'; end if;
    else
      if not pg_try_advisory_xact_lock(hashtextextended(work.company_id::text||':'||work.month_start::text,46000)) then
        return 'busy';
      end if;
      perform eva_compact.kpi_build_month(work.company_id,work.month_start);
    end if;
    delete from eva_compact.kpi_retry where (company_id,task)=(work.company_id,work.task);
    return 'completed';
  exception when query_canceled or lock_not_available or deadlock_detected or serialization_failure then
    insert into eva_compact.kpi_retry values(work.company_id,work.task,clock_timestamp()+interval '5 minutes',sqlstate)
    on conflict(company_id,task) do update set retry_at=excluded.retry_at,error_code=excluded.error_code;
    return 'deferred';
  end;
end
$$;

do $detail$
begin
  if to_regprocedure('eva_compact.eva_sales_summary_detail(uuid,date,date,date,date,jsonb)') is null then
    execute replace(pg_get_functiondef('public.eva_sales_summary(uuid,date,date,date,date,jsonb)'::regprocedure),
      'FUNCTION public.eva_sales_summary(', 'FUNCTION eva_compact.eva_sales_summary_detail(');
  end if;
end
$detail$;

create or replace function public.eva_sales_summary(
  target_company uuid,first_day date,last_day date,portfolio_from date,portfolio_to date,filters jsonb
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  manager boolean := coalesce(private.company_access(target_company),'') in ('owner','admin');
  seller_scope text;
  cached jsonb;
  weighted_filters boolean;
begin
  if not manager and private.field_workspace(target_company)='seller' then
    select private.followup_name_key(m.sales_rep) into seller_scope from public.company_members m
      where m.company_id=target_company and m.user_id=auth.uid() and m.active;
  end if;
  weighted_filters := coalesce(btrim(filters->>'query'),'')='' and filters->>'minimum' is null and filters->>'maximum' is null;
  if (manager or nullif(seller_scope,'') is not null)
    and first_day is not null and last_day is not null and portfolio_from is not null and portfolio_to is not null
    and eva_compact.kpi_archive_free(target_company) then
    -- Directorios y resultados completos empiezan siempre por autorización
    -- efectiva. Una asignación de vendedor jamás puede usar la entrada admin.
    if manager and weighted_filters and (first_day,last_day)=(portfolio_from,portfolio_to)
      and coalesce(filters->>'seller','')='' and coalesce(filters->>'location','')=''
      and coalesce(filters->>'route','')='' and coalesce(filters->>'payment','')=''
      and coalesce(filters->>'customer','')='' then
      select r.payload into cached from eva_compact.kpi_common_result r
      where r.company_id=target_company and r.first_day=$2 and r.last_day=$3
        and r.generation=eva_compact.kpi_generation(target_company,$2,$3)
      limit 1;
      if found then return cached; end if;
    end if;
    if eva_compact.kpi_typed_ready(target_company,greatest(portfolio_from,date '2025-01-01'),portfolio_to)
      and (not weighted_filters or not exists(select from eva_compact.kpi_month_generation g
        where g.company_id=target_company and g.month_start between date_trunc('month',portfolio_from)::date and portfolio_to
          and (g.daily_enabled or g.monthly_enabled)
          and exists(select from eva_compact.kpi_rollup r where (r.company_id,r.month_start)=(g.company_id,g.month_start)))) then
      return eva_compact.kpi_personalized(target_company,first_day,last_day,portfolio_from,portfolio_to,filters,seller_scope);
    end if;
    if weighted_filters then
      return eva_compact.kpi_composed(target_company,first_day,last_day,portfolio_from,portfolio_to,filters,seller_scope);
    end if;
  end if;
  return eva_compact.eva_sales_summary_detail(target_company,first_day,last_day,portfolio_from,portfolio_to,filters);
end
$$;

revoke all on function eva_compact.kpi_exclusions(uuid,date,date),eva_compact.kpi_archive_free(uuid),
  eva_compact.kpi_project_month(uuid,date,timestamptz),eva_compact.kpi_typed_ready(uuid,date,date),
  eva_compact.kpi_personalized(uuid,date,date,date,date,jsonb,text),
  eva_compact.kpi_generation(uuid,date,date),eva_compact.kpi_build_month(uuid,date),
  eva_compact.kpi_cells(uuid,date,date,date,date,text),eva_compact.kpi_calendar_totals(uuid,date,date),
  eva_compact.kpi_composed(uuid,date,date,date,date,jsonb,text),
  eva_compact.kpi_fill_result(uuid,text,date,date),eva_compact.kpi_common_ranges(),eva_compact.kpi_prepare_next(),
  eva_compact.eva_sales_summary_detail(uuid,date,date,date,date,jsonb)
from public,anon,authenticated,service_role;

do $schedule$
declare
  job_command constant text := 'SET statement_timeout = ''8s''; SELECT eva_compact.kpi_prepare_next();';
begin
  if exists(select from cron.job where jobname='eva-200-kpi-rollups'
      and (command<>job_command or database<>current_database() or username<>current_user)) then
    raise exception 'Tarea de KPI incompatible';
  end if;
  if not exists(select from cron.job where jobname='eva-200-kpi-rollups') then
    perform cron.schedule('eva-200-kpi-rollups','* * * * *',job_command);
  end if;
end
$schedule$;
commit;
