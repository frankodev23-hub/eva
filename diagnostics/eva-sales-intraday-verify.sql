\set ON_ERROR_STOP on
begin read only;

do $verify$
declare
  f regprocedure;
begin
  if not exists(select from eva_sync.sync_sources where source='salesDetails' and search_id=2875
    and key_fields=array['internal_id','line_unique_key'] and not snapshot) then
    raise exception 'Configuración incompatible de EV - Sales Details';
  end if;
  foreach f in array array[
    'public.eva_sales_live_window(uuid)'::regprocedure,
    'public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])'::regprocedure,
    'public.eva_sales_live_status(uuid)'::regprocedure,
    'public.eva_sales_csv_rows(uuid,date,date,jsonb)'::regprocedure,
    'public.eva_customer_sales_today(uuid,text)'::regprocedure
  ] loop
    if not has_function_privilege('authenticated',f,'EXECUTE')
      or has_function_privilege('anon',f,'EXECUTE') then
      raise exception 'Permisos incompatibles en %',f;
    end if;
  end loop;
  if has_function_privilege('authenticated','eva_compact.apply_staged_sales(uuid,uuid,date,date,boolean,timestamptz,boolean)','EXECUTE')
    or has_function_privilege('authenticated','eva_compact.encode_staged_sales(uuid,bigint)','EXECUTE') then
    raise exception 'Función interna accesible';
  end if;
  if not exists(select from cron.job where jobname='eva-200-kpi-rollups' and active) then
    raise exception 'Cron KPI inactivo';
  end if;
  if exists(select from eva_compact.sales_live_document d
    left join eva_compact.sales_details_header h using(company_id,doc) where h.doc is null) then
    raise exception 'Metadatos comerciales sin factura canónica';
  end if;
end
$verify$;

select modified_day,observed_at,baseline_day,baseline_at from eva_compact.sales_live_checkpoint;
select count(*) as tracked_documents from eva_compact.sales_live_document;
select count(*) as out_of_sync_months
from eva_compact.reporting_indexed_months i
left join eva_compact.kpi_typed_month t using(company_id,month_start)
where i.built_at is distinct from t.built_at;
commit;
