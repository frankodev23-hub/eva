\set ON_ERROR_STOP on
create temp table eva_200_benchmark (operation text, ms numeric, payload_bytes bigint);
do $$
declare c uuid; owner_user uuid; sample int; scope record; t timestamptz; payload jsonb;
begin
  if current_setting('cron.launch_active_jobs',true) is distinct from 'off' then raise exception 'Requires isolated restore'; end if;
  select m.company_id,m.user_id into strict c,owner_user
  from public.company_members m join public.company_roles r on (r.company_id,r.id)=(m.company_id,m.role_id)
  where m.active and r.access_level='owner'
    and exists(select from eva_compact.reporting_indexed_months i where i.company_id=m.company_id)
  limit 1;
  perform set_config('request.jwt.claim.sub',owner_user::text,true);
  for scope in select * from (values
    ('2025',date '2025-01-01',date '2025-12-31'),
    ('2026',date '2026-01-01',date '2026-12-09'),
    ('consolidado',date '2025-01-01',date '2026-12-09')
  ) as ranges(label,first_day,last_day) loop
    for sample in 1..15 loop
      t:=clock_timestamp();
      payload:=public.read_eva_sales_reporting(c,scope.first_day,scope.last_day);
      insert into eva_200_benchmark values (scope.label||' anterior',1000*extract(epoch from clock_timestamp()-t),octet_length(payload::text));
      t:=clock_timestamp();
      payload:=public.eva_sales_summary(c,scope.first_day,scope.last_day,scope.first_day,scope.last_day,'{}');
      insert into eva_200_benchmark values(scope.label||' KPI',1000*extract(epoch from clock_timestamp()-t),octet_length(payload::text));
      t:=clock_timestamp();
      payload:=public.eva_sales_page(c,scope.first_day,scope.last_day,'{}','date-desc',0);
      insert into eva_200_benchmark values(scope.label||' pagina',1000*extract(epoch from clock_timestamp()-t),octet_length(payload::text));
    end loop;
  end loop;
end $$;
select operation,count(*) samples,round(percentile_cont(.5) within group(order by ms)::numeric,1) p50_ms,
  round(percentile_cont(.95) within group(order by ms)::numeric,1) p95_ms,max(payload_bytes) payload_bytes
from eva_200_benchmark group by 1 order by 1;
