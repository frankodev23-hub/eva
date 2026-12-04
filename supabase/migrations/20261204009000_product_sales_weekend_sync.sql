begin;

create or replace function public.save_eva_product_sales(target_company uuid, records jsonb, start_day date, end_day date)
returns integer language plpgsql security definer set search_path='' as $$
declare
  affected integer;
  today date := (now() at time zone 'America/New_York')::date;
  lookback integer := case extract(dow from today) when 0 then 2 when 1 then 3 else 1 end;
begin
  if start_day is null and end_day is null then
    if not coalesce(private.company_access(target_company) in ('owner','admin'),false)
      and not private.can_manage_credit_products(target_company) then
      raise exception 'Sin acceso para importar el historial de compras.';
    end if;
  elsif start_day is null or end_day is null or start_day > end_day or end_day-start_day > 10
    or not private.can_sync_eva_netsuite(target_company)
    or start_day < today - lookback
    or end_day > today + 7
    or not exists (select 1 from private.eva_netsuite_sync_schedule s
      where s.company_id=target_company and s.worker_id=auth.uid() and s.leased_until>now()) then
    raise exception 'Sin acceso para sincronizar este intervalo.';
  end if;
  if jsonb_typeof(records) is distinct from 'array' or jsonb_array_length(records)>(case when start_day is not null and start_day=end_day then 20000 else 5000 end) then
    raise exception 'Lote de historial inválido.';
  end if;
  if start_day is not null and exists (
    select 1 from jsonb_array_elements(records) as row_data
    where (row_data->>'date')::date not between start_day and end_day
  ) then raise exception 'El reporte devolvió compras fuera del intervalo solicitado.'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('eva_product_sales:' || target_company::text,0));
  with incoming as materialized (
    select md5(jsonb_build_array(p."date",p.invoice,p.customer_id,p.code,p.quantity,p.unit_price,p.total,p.description)::text ||
      case when coalesce(p.raw_values,'{}'::jsonb)='{}'::jsonb then '' else p.raw_values::text end) as row_key,
      p."date" as sale_date,p.invoice,p.customer,p.customer_id,p.code,p.description,p.quantity,p.unit_price,p.total,p.seller,
      coalesce(p.raw_values,'{}'::jsonb) as raw_values
    from jsonb_to_recordset(records) p("date" date,invoice text,customer text,customer_id text,code text,
      description text,quantity numeric(18,6),unit_price numeric(12,2),total numeric(14,2),seller text,raw_values jsonb)
  ), removed as (
    delete from public.eva_product_sales p
    where start_day is not null and p.company_id=target_company and p.sale_date between start_day and end_day
      and not exists (select 1 from incoming i where i.row_key=p.row_key)
  )
  insert into public.eva_product_sales(company_id,row_key,sale_date,invoice,customer,customer_id,code,description,quantity,unit_price,total,seller,raw_values)
    select distinct on (i.row_key) target_company,i.row_key,i.sale_date,i.invoice,i.customer,i.customer_id,i.code,i.description,i.quantity,i.unit_price,i.total,i.seller,i.raw_values
    from incoming i
    order by i.row_key, i.customer, i.seller
    on conflict (company_id,row_key) do update set customer=excluded.customer,seller=excluded.seller
      where start_day is not null and (eva_product_sales.customer,eva_product_sales.seller)
        is distinct from (excluded.customer,excluded.seller);
  get diagnostics affected = row_count;
  return affected;
end
$$;

commit;
