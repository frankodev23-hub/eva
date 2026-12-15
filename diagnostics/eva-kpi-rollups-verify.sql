begin read only;
do $verify$
declare private_function regprocedure;
begin
  if not exists(select from pg_proc
    where oid='public.eva_sales_summary(uuid,date,date,date,date,jsonb)'::regprocedure
    and md5(replace(prosrc,chr(13),''))='e2cda3883939bd2b64e0e92514d48051'
    and prosecdef and provolatile='s' and has_function_privilege('authenticated',oid,'EXECUTE')
    and not has_function_privilege('anon',oid,'EXECUTE')) then
    raise exception 'Firma o permisos de KPI incompatibles';
  end if;
  foreach private_function in array array[
    'eva_compact.kpi_exclusions(uuid,date,date)'::regprocedure,
    'eva_compact.kpi_archive_free(uuid)'::regprocedure,
    'eva_compact.kpi_project_month(uuid,date,timestamptz)'::regprocedure,
    'eva_compact.kpi_typed_ready(uuid,date,date)'::regprocedure,
    'eva_compact.kpi_personalized(uuid,date,date,date,date,jsonb,text)'::regprocedure,
    'eva_compact.kpi_generation(uuid,date,date)'::regprocedure,
    'eva_compact.kpi_build_month(uuid,date)'::regprocedure,
    'eva_compact.kpi_cells(uuid,date,date,date,date,text)'::regprocedure,
    'eva_compact.kpi_calendar_totals(uuid,date,date)'::regprocedure,
    'eva_compact.kpi_composed(uuid,date,date,date,date,jsonb,text)'::regprocedure,
    'eva_compact.kpi_fill_result(uuid,text,date,date)'::regprocedure,
    'eva_compact.kpi_common_ranges()'::regprocedure,
    'eva_compact.kpi_prepare_next()'::regprocedure,
    'eva_compact.eva_sales_summary_detail(uuid,date,date,date,date,jsonb)'::regprocedure
  ] loop
    if exists(select from (values ('anon'),('authenticated'),('service_role')) r(role_name)
      where has_function_privilege(r.role_name,private_function,'EXECUTE')) then
      raise exception 'Función interna expuesta';
    end if;
  end loop;
  if exists(select from pg_class c
    cross join (values ('anon'),('authenticated'),('service_role')) r(role_name)
    where c.oid in ('eva_compact.kpi_month_generation'::regclass,'eva_compact.kpi_rollup'::regclass,
      'eva_compact.kpi_calendar'::regclass,'eva_compact.kpi_common_result'::regclass,'eva_compact.kpi_retry'::regclass,
      'eva_compact.kpi_typed_invoice'::regclass,'eva_compact.kpi_typed_month'::regclass)
      and (not c.relrowsecurity or has_table_privilege(r.role_name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))) then
    raise exception 'Datos internos de KPI expuestos';
  end if;
  if (select count(*) from cron.job where jobname='eva-200-kpi-rollups' and database=current_database()
      and command='SET statement_timeout = ''8s''; SELECT eva_compact.kpi_prepare_next();')<>1 then
    raise exception 'Programación de KPI incompatible';
  end if;
end
$verify$;
select jobid,jobname,schedule,active from cron.job
  where jobname in ('eva-200-kpi-rollups','eva-200-sales-reporting','eva-ev-daily-maintenance') order by jobid;
select count(*) as months, count(*) filter(where daily_enabled) as daily_dimensions,
  count(*) filter(where monthly_enabled) as monthly_dimensions from eva_compact.kpi_month_generation;
select count(*) filter(where r.generation=eva_compact.kpi_generation(r.company_id,r.first_day,r.last_day)
    and eva_compact.kpi_archive_free(r.company_id)) as valid_common_results,
  count(*) as total_common_results from eva_compact.kpi_common_result r;
select count(*) from eva_compact.kpi_retry where retry_at>now();
select count(*) as projected_months,
  pg_total_relation_size('eva_compact.kpi_typed_invoice') as analytical_bytes
from eva_compact.kpi_typed_month;
rollback;
