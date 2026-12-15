begin;
set local lock_timeout = '2s';
do $rollback$
declare
  detail regprocedure := to_regprocedure('eva_compact.eva_sales_summary_detail(uuid,date,date,date,date,jsonb)');
  job record;
begin
  if detail is not null then
    if not exists(select from pg_proc where oid=detail and proowner=current_user::regrole
        and md5(replace(prosrc,chr(13),''))='b1642ebe715bafda0a7c189691980fdb')
      or not exists(select from pg_proc where oid='public.eva_sales_summary(uuid,date,date,date,date,jsonb)'::regprocedure
        and proowner=current_user::regrole
        and md5(replace(prosrc,chr(13),'')) in ('b5e07ac85a86a7dc2ff38f9afbf4f6eb','e2cda3883939bd2b64e0e92514d48051')) then
      raise exception 'Definiciones de KPI desconocidas';
    end if;
    execute replace(pg_get_functiondef(detail),
      'FUNCTION eva_compact.eva_sales_summary_detail(', 'FUNCTION public.eva_sales_summary(');
  elsif to_regclass('eva_compact.kpi_month_generation') is not null then
    raise exception 'No se encontró el respaldo de la función detallada';
  end if;
  for job in select * from cron.job where jobname='eva-200-kpi-rollups' loop
    if job.username<>current_user or job.database<>current_database()
      or job.command<>'SET statement_timeout = ''8s''; SELECT eva_compact.kpi_prepare_next();' then
      raise exception 'Tarea KPI desconocida';
    end if;
    perform cron.unschedule(job.jobid);
  end loop;
end
$rollback$;
drop function if exists eva_compact.kpi_prepare_next();
drop function if exists eva_compact.kpi_common_ranges();
drop function if exists eva_compact.kpi_fill_result(uuid,text,date,date);
drop function if exists eva_compact.kpi_composed(uuid,date,date,date,date,jsonb,text);
drop function if exists eva_compact.kpi_personalized(uuid,date,date,date,date,jsonb,text);
drop function if exists eva_compact.kpi_typed_ready(uuid,date,date);
drop function if exists eva_compact.kpi_project_month(uuid,date,timestamptz);
drop function if exists eva_compact.kpi_calendar_totals(uuid,date,date);
drop function if exists eva_compact.kpi_cells(uuid,date,date,date,date,text);
drop function if exists eva_compact.kpi_build_month(uuid,date);
drop function if exists eva_compact.kpi_generation(uuid,date,date);
drop function if exists eva_compact.kpi_archive_free(uuid);
drop function if exists eva_compact.kpi_exclusions(uuid,date,date);
drop function if exists eva_compact.eva_sales_summary_detail(uuid,date,date,date,date,jsonb);
drop table if exists eva_compact.kpi_common_result,eva_compact.kpi_rollup,
  eva_compact.kpi_calendar,eva_compact.kpi_month_generation,eva_compact.kpi_retry,
  eva_compact.kpi_typed_invoice,eva_compact.kpi_typed_month;
drop index if exists eva_compact.eva_reporting_document_month;
commit;
