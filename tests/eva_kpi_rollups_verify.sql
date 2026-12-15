\set ON_ERROR_STOP on
begin;
create function pg_temp.normalize_kpi(result jsonb) returns jsonb language sql as $$
  select result || jsonb_build_object(
    'customers',coalesce((select jsonb_agg(v order by v) from jsonb_array_elements(result->'customers') v),'[]'::jsonb),
    'routes',coalesce((select jsonb_agg(v order by v) from jsonb_array_elements(result->'routes') v),'[]'::jsonb))
$$;
do $test$
declare
  company uuid;
  manager uuid;
  vendor uuid;
  alternate_seller text;
  actor uuid;
  sample record;
  ranges record;
  filters jsonb;
  fast jsonb;
  detailed jsonb;
  old_generation jsonb;
  unaffected jsonb;
  original_payload jsonb;
begin
  if current_setting('cron.launch_active_jobs',true) is distinct from 'off' then
    raise exception 'Requires an isolated restore';
  end if;
  select m.company_id,m.user_id into strict company,manager
  from public.company_members m join public.company_roles r
    on (r.company_id,r.id)=(m.company_id,m.role_id)
  where m.active and r.access_level='owner'
    and exists(select from eva_sync.document_exclusions x where x.company_id=m.company_id)
  limit 1;
  select m.user_id into strict vendor from public.company_members m join public.company_roles r
    on (r.company_id,r.id)=(m.company_id,m.role_id)
  where m.company_id=company and m.active and private.role_assignment(r.name)='sales'
    and nullif(private.followup_name_key(m.sales_rep),'') is not null limit 1;
  select r.*,r.invoice->>'seller' seller into strict sample from eva_compact.reporting_invoice_rows r
  where r.company_id=company and r.sale_day between '2026-05-01' and '2026-11-30'
    and r.invoice->>'amount' is not null and r.invoice->>'seller' is not null
    and not exists(select from eva_sync.document_exclusions e where e.company_id=company and e.document_type='invoice'
      and e.internal_id=r.document_id)
  limit 1;

  foreach actor in array array[manager,vendor,gen_random_uuid()] loop
    perform set_config('request.jwt.claim.sub',actor::text,true);
    for ranges in select * from (values
      (date '2025-01-01',date '2026-12-09',date '2025-01-01',date '2026-12-09'),
      (date '2026-04-13',date '2026-05-21',date '2025-03-17',date '2026-06-22'),
      (date '2027-01-05',date '2028-12-09',date '2025-01-01',date '2028-12-09')
    ) x(lo,hi,portfolio_lo,portfolio_hi) loop
      for filters in select * from (values ('{}'::jsonb),
        (jsonb_build_object('seller',sample.seller,'location',sample.invoice->>'location','route',btrim(sample.invoice->>'route'))),
        ('{"minimum":12345,"maximum":678900}'::jsonb),('{"query":"INV370050"}'::jsonb)
      ) x(f) loop
        fast:=public.eva_sales_summary(company,ranges.lo,ranges.hi,ranges.portfolio_lo,ranges.portfolio_hi,filters);
        detailed:=eva_compact.eva_sales_summary_detail(company,ranges.lo,ranges.hi,ranges.portfolio_lo,ranges.portfolio_hi,filters);
        if pg_temp.normalize_kpi(fast) is distinct from pg_temp.normalize_kpi(detailed) then
          raise exception 'KPI parity differs for range %, filter keys %, actor class %',ranges.lo,
            (select string_agg(key,',') from jsonb_object_keys(filters) key),
            case when actor=manager then 'manager' when actor=vendor then 'seller' else 'external' end;
        end if;
      end loop;
    end loop;
  end loop;

  select r.invoice->>'seller' into strict alternate_seller from eva_compact.reporting_invoice_rows r
  join public.company_members m on m.company_id=r.company_id and m.user_id=vendor
  where r.company_id=company and nullif(private.followup_name_key(r.invoice->>'seller'),'') is not null
    and private.followup_name_key(r.invoice->>'seller')<>private.followup_name_key(m.sales_rep) limit 1;
  update public.company_members set sales_rep=alternate_seller where company_id=company and user_id=vendor;
  perform set_config('request.jwt.claim.sub',vendor::text,true);
  fast:=public.eva_sales_summary(company,'2025-01-01','2026-12-09','2025-01-01','2026-12-09','{}');
  detailed:=eva_compact.eva_sales_summary_detail(company,'2025-01-01','2026-12-09','2025-01-01','2026-12-09','{}');
  if pg_temp.normalize_kpi(fast) is distinct from pg_temp.normalize_kpi(detailed)
    or fast->'options'->'seller' is null
    or exists(select from jsonb_array_elements_text(fast->'options'->'seller') s
      where private.followup_name_key(s)<>private.followup_name_key(alternate_seller)) then
    raise exception 'Changed seller scope reused a different portfolio';
  end if;

  perform set_config('request.jwt.claim.sub',manager::text,true);
  perform eva_compact.kpi_fill_result(company,'previous','2025-01-01','2026-12-09');
  select generation,payload into strict old_generation,original_payload from eva_compact.kpi_common_result
    where company_id=company and slot='previous';
  unaffected:=eva_compact.kpi_generation(company,'2025-01-01','2025-12-31');
  insert into eva_sync.document_exclusions(company_id,document_type,internal_id,customer_id,first_affected_day,financial_day,event_key)
    select company,'invoice',sample.document_id,'isolated-fixture',sample.sale_day,sample.sale_day,x.event_key
    from eva_sync.document_exclusions x where x.company_id=company limit 1;
  if old_generation=eva_compact.kpi_generation(company,'2025-01-01','2026-12-09')
    or unaffected<>eva_compact.kpi_generation(company,'2025-01-01','2025-12-31') then
    raise exception 'Document exclusion invalidated the wrong periods';
  end if;
  fast:=public.eva_sales_summary(company,'2025-01-01','2026-12-09','2025-01-01','2026-12-09','{}');
  if (fast->>'count')::bigint<>(original_payload->>'count')::bigint-1
    or (fast->>'total')::numeric<>(original_payload->>'total')::numeric-(sample.invoice->>'amount')::numeric then
    raise exception 'Stale cached KPI after exclusion';
  end if;
  if not eva_compact.kpi_fill_result(company,'previous','2025-01-01','2026-12-09')
    or eva_compact.kpi_fill_result(company,'previous','2025-01-01','2026-12-09') then
    raise exception 'Result publication was not selective and idempotent';
  end if;
  if not eva_compact.kpi_typed_ready(company,'2025-01-01','2026-12-09') then
    raise exception 'Representative analytical projection is not ready';
  end if;
  update eva_compact.reporting_indexed_months set built_at=clock_timestamp()
    where company_id=company and month_start=sample.month_start;
  if eva_compact.kpi_typed_ready(company,'2025-01-01','2026-12-09') then
    raise exception 'Old typed rows reused after rebuilding the base month';
  end if;
  filters:=jsonb_build_object('query',sample.invoice->>'number','minimum',123);
  fast:=public.eva_sales_summary(company,'2025-01-01','2026-12-09','2025-01-01','2026-12-09',filters);
  detailed:=eva_compact.eva_sales_summary_detail(company,'2025-01-01','2026-12-09','2025-01-01','2026-12-09',filters);
  if pg_temp.normalize_kpi(fast) is distinct from pg_temp.normalize_kpi(detailed) then
    raise exception 'Typed generation mismatch did not use the exact fallback';
  end if;
  raise notice 'KPI parity, changed seller scope, document invalidation and reuse passed';
end
$test$;

do $grain$
declare
  company uuid;
  manager uuid;
  lifted jsonb;
  exact_result jsonb;
  target_month constant date := '2031-01-01';
begin
  select m.company_id,m.user_id into strict company,manager
  from public.company_members m join public.company_roles r on (r.company_id,r.id)=(m.company_id,m.role_id)
  where m.active and r.access_level='owner'
    and exists(select from eva_sync.document_exclusions x where x.company_id=m.company_id) limit 1;
  perform set_config('request.jwt.claim.sub',manager::text,true);
  insert into eva_compact.reporting_indexed_months values(company,target_month,clock_timestamp());
  insert into eva_compact.reporting_invoice_rows
  select company,target_month,target_month+(v%3),('synthetic-kpi-'||v),
    jsonb_build_object('amount',v,'customer','Test', 'seller','Fixture','location','Local','route','T','paymentMethod','cash')
  from generate_series(1,90) v;
  perform eva_compact.kpi_build_month(company,target_month);
  if not exists(select from eva_compact.kpi_month_generation where company_id=company
    and month_start=target_month and daily_enabled and monthly_enabled) then
    raise exception 'Compressible group was not admitted';
  end if;
  lifted:=public.eva_sales_summary(company,target_month,target_month+30,target_month,target_month+30,
    '{"route":"T","payment":"cash"}');
  exact_result:=eva_compact.eva_sales_summary_detail(company,target_month,target_month+30,target_month,target_month+30,
    '{"route":"T","payment":"cash"}');
  if pg_temp.normalize_kpi(lifted) is distinct from pg_temp.normalize_kpi(exact_result)
    or (lifted->>'count')::int<>90 then raise exception 'Monthly cells differ'; end if;
  lifted:=public.eva_sales_summary(company,target_month+1,target_month+1,target_month,target_month+30,'{}');
  exact_result:=eva_compact.eva_sales_summary_detail(company,target_month+1,target_month+1,target_month,target_month+30,'{}');
  if pg_temp.normalize_kpi(lifted) is distinct from pg_temp.normalize_kpi(exact_result)
    or (lifted->>'count')::int<>30 then raise exception 'Partial period differs'; end if;
  raise notice 'Exact weighted daily, monthly, partial and combined dimensions passed';
end
$grain$;

do $worker$
declare
  company uuid;
  saved jsonb;
  result text;
  blocked integer;
begin
  select company_id into strict company from eva_sync.document_exclusions limit 1;
  insert into eva_sync.scheduler_pilot(company_id,lease_id,expires_at)
    values(company,gen_random_uuid(),clock_timestamp()+interval '1 minute')
    on conflict(company_id) do update set expires_at=excluded.expires_at;
  if eva_compact.kpi_prepare_next() is distinct from 'busy' then
    raise exception 'A live import lease did not stop the KPI worker';
  end if;
  update eva_sync.scheduler_pilot set expires_at=clock_timestamp()-interval '1 second' where company_id=company;
  perform eva_compact.kpi_fill_result(company,'previous','2025-01-01','2026-12-09');
  select generation into strict saved from eva_compact.kpi_common_result where company_id=company and slot='previous';
  update eva_compact.import_blocks b set committed_at=clock_timestamp()
  where (b.company_id,b.source,b.date_from,b.date_to)=(select x.company_id,x.source,x.date_from,x.date_to
    from eva_compact.import_blocks x where x.company_id=company and x.source='salesDetails'
      and x.date_to<='2026-12-09' order by x.date_to desc limit 1);
  get diagnostics blocked = row_count;
  if blocked<>1 or saved=eva_compact.kpi_generation(company,'2025-01-01','2026-12-09') then
    raise exception 'Import generation did not invalidate the common result';
  end if;
  result:=eva_compact.kpi_prepare_next();
  if result is distinct from 'completed' then raise exception 'KPI worker did not resume: %',result; end if;
  raise notice 'Worker lease, selective import invalidation and automatic resume passed';
end
$worker$;
rollback;
