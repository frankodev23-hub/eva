begin;

create index if not exists eva_delivery_invoice_lookup
  on public.driver_delivery_results(company_id,upper(btrim(invoice)),updated_at desc);

-- Use the existing sales RPC to enforce the salesperson's portfolio permissions.
create function public.read_eva_seller_sales_archive(target_company uuid, first_day date, last_day date)
returns table(month date,updated_at timestamptz,invoices jsonb)
language sql stable security definer set search_path='' as $$
  select archive.month,archive.updated_at,coalesce((
    select jsonb_agg(sale.invoice || jsonb_build_object(
      'route',coalesce(nullif(btrim(delivery.route),''),nullif(btrim(sale.invoice->>'territory'),''),
          nullif(btrim(customer.fields->>'CAD Territory'),'')),
      'paymentMethod',coalesce(nullif(btrim(sale.invoice->>'paymentMethod'),''),delivery.payment)
    ) order by sale.position)
    from jsonb_array_elements(archive.invoices) with ordinality sale(invoice,position)
    left join public.customers customer on customer.company_id=target_company
      and customer.internal_id=sale.invoice->>'customerId'
    left join lateral (
      select d.route,d.payment from public.driver_delivery_results d
      where d.company_id=target_company and upper(btrim(d.invoice))=upper(btrim(sale.invoice->>'number'))
        and upper(btrim(d.customer))=upper(btrim(sale.invoice->>'customer'))
        and d.delivery_day>=first_day
      order by d.updated_at desc,d.driver_id,d.sheet_id,d.row_key limit 1
    ) delivery on true
  ),'[]'::jsonb)
  from public.read_eva_sales_archive(target_company,first_day,last_day) archive
$$;
revoke all on function public.read_eva_seller_sales_archive(uuid,date,date) from public,anon,authenticated;
grant execute on function public.read_eva_seller_sales_archive(uuid,date,date) to authenticated;

create or replace function public.save_eva_product_sales(target_company uuid, records jsonb, start_day date, end_day date)
returns integer language plpgsql security definer set search_path='' as $$
declare
  affected integer;
  today date := (now() at time zone 'America/New_York')::date;
begin
  if start_day is null and end_day is null then
    if not coalesce(private.company_access(target_company) in ('owner','admin'),false)
      and not private.can_manage_credit_products(target_company) then
      raise exception 'Sin acceso para importar el historial de compras.';
    end if;
  elsif start_day is null or end_day is null or start_day > end_day or end_day-start_day > 10
    or not private.can_run_eva_netsuite_report(target_company,'purchases')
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

  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('eva_product_sales:' || target_company::text,0)) then
    raise exception using errcode='55P03', message='Hay otra escritura de compras en curso.';
  end if;
  with incoming as materialized (
    select md5(jsonb_build_array(p."date",p.invoice,p.customer_id,p.code,p.quantity,p.unit_price,p.total,p.description)::text ||
      case when coalesce(p.raw_values,'{}'::jsonb)='{}'::jsonb then '' else p.raw_values::text end) as row_key,
      p."date" as sale_date,p.invoice,p.customer,p.customer_id,p.code,p.description,p.quantity,p.unit_price,p.total,p.seller,
      coalesce(p.raw_values,'{}'::jsonb) as raw_values
    from jsonb_to_recordset(records) p("date" date,invoice text,customer text,customer_id text,code text,
      description text,quantity numeric(18,6),unit_price numeric(12,2),total numeric(14,2),seller text,raw_values jsonb)
  ), unique_incoming as materialized (
    select distinct on (i.row_key) i.* from incoming i order by i.row_key,i.customer,i.seller
  ), obsolete as materialized (
    select stored.row_key from public.eva_product_sales stored
    left join unique_incoming i on i.row_key=stored.row_key
    where start_day is not null and stored.company_id=target_company
      and stored.sale_date between start_day and end_day and i.row_key is null
  ), removed as (
    delete from public.eva_product_sales p using obsolete o
    where p.company_id=target_company and p.row_key=o.row_key
  )
  insert into public.eva_product_sales(company_id,row_key,sale_date,invoice,customer,customer_id,code,description,quantity,unit_price,total,seller,raw_values)
    select target_company,i.row_key,i.sale_date,i.invoice,i.customer,i.customer_id,i.code,i.description,i.quantity,i.unit_price,i.total,i.seller,i.raw_values
    from unique_incoming i
    left join public.eva_product_sales existing on existing.company_id=target_company and existing.row_key=i.row_key
    where existing.row_key is null or (start_day is not null
      and (existing.customer,existing.seller) is distinct from (i.customer,i.seller))
    on conflict (company_id,row_key) do update set customer=excluded.customer,seller=excluded.seller
      where start_day is not null and (eva_product_sales.customer,eva_product_sales.seller)
        is distinct from (excluded.customer,excluded.seller);
  get diagnostics affected = row_count;
  return affected;
end
$$;

commit;
