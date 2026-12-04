begin;

alter table public.eva_product_sales
  drop constraint eva_product_sales_unit_price_check,
  add column raw_values jsonb not null default '{}'::jsonb;

create or replace function public.save_eva_product_sales(target_company uuid, records jsonb, start_day date, end_day date)
returns integer language plpgsql security definer set search_path='' as $$
declare affected integer;
begin
  if start_day is null and end_day is null then
    if not coalesce(private.company_access(target_company) in ('owner','admin'),false)
      and not private.can_manage_credit_products(target_company) then
      raise exception 'Sin acceso para importar el historial de compras.';
    end if;
  elsif start_day is null or end_day is null or start_day > end_day or end_day-start_day > 8
    or not private.can_sync_eva_netsuite(target_company)
    or start_day < (now() at time zone 'America/New_York')::date - 1
    or end_day > (now() at time zone 'America/New_York')::date + 7
    or not exists (select 1 from private.eva_netsuite_sync_schedule s
      where s.company_id=target_company and s.worker_id=auth.uid() and s.leased_until>now()) then
    raise exception 'Sin acceso para sincronizar este intervalo.';
  end if;
  if jsonb_typeof(records) is distinct from 'array' or jsonb_array_length(records)>5000 then
    raise exception 'Lote de historial inválido.';
  end if;
  if start_day is not null and exists (
    select 1 from jsonb_array_elements(records) as row_data
    where (row_data->>'date')::date not between start_day and end_day
  ) then raise exception 'El reporte devolvió compras fuera del intervalo solicitado.'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('eva_product_sales:' || target_company::text,0));
  if start_day is not null then
    delete from public.eva_product_sales where company_id=target_company and sale_date between start_day and end_day;
  end if;
  insert into public.eva_product_sales(company_id,row_key,sale_date,invoice,customer,customer_id,code,description,quantity,unit_price,total,seller,raw_values)
    select target_company,md5(jsonb_build_array(p."date",p.invoice,p.customer_id,p.code,p.quantity,p.unit_price,p.total,p.description)::text ||
      case when coalesce(p.raw_values,'{}'::jsonb)='{}'::jsonb then '' else p.raw_values::text end),
      p."date",p.invoice,p.customer,p.customer_id,p.code,p.description,p.quantity,p.unit_price,p.total,p.seller,coalesce(p.raw_values,'{}'::jsonb)
    from jsonb_to_recordset(records) p("date" date,invoice text,customer text,customer_id text,code text,
      description text,quantity numeric(18,6),unit_price numeric(12,2),total numeric(14,2),seller text,raw_values jsonb)
    on conflict (company_id,row_key) do nothing;
  get diagnostics affected = row_count;
  return affected;
end
$$;

create or replace function public.read_eva_credit_product_sales(target_company uuid, product_code text,
  customer_ids text[], page_offset integer)
returns table(customer text, customer_id text, code text, invoice text, description text, sales_price numeric)
language sql stable security definer set search_path='' as $$
  select p.customer,p.customer_id,p.code,p.invoice,p.description,p.unit_price from public.eva_product_sales p
  where p.company_id=target_company and p.code=product_code and p.unit_price >= 0 and coalesce(p.quantity,1) > 0 and coalesce(p.total,0) >= 0
    and (private.can_manage_credit_products(target_company) or private.company_access(target_company) in ('owner','admin'))
    and (p.customer_id=any(customer_ids) or (
      customer_ids is null and exists (select 1 from public.credit_products c
        where c.company_id=target_company and c.code=product_code and ltrim(c.display_name) like 'PH%')))
  order by p.row_key limit 250 offset greatest(0,page_offset)
$$;

commit;
