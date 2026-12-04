begin;

create table public.sales_invoice_months (
  company_id uuid not null references public.companies(id) on delete cascade,
  month date not null check (extract(day from month)=1),
  updated_at timestamptz not null default now(),
  invoices jsonb not null check (jsonb_typeof(invoices)='array' and octet_length(invoices::text)<=8388608),
  primary key(company_id, month)
);
alter table public.sales_invoice_months enable row level security;
grant select on public.sales_invoice_months to authenticated;
create policy sales_invoice_months_read on public.sales_invoice_months for select to authenticated
  using (private.is_location_admin(company_id));

create function public.save_sales_invoice_month(target_company uuid, target_month date, invoice_rows jsonb, query_started timestamptz)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.is_location_admin(target_company) or not exists(
    select 1 from public.companies c where c.id=target_company and c.netsuite_account='5616726'
  ) then raise exception 'Sin acceso a la sincronización de Ventas.'; end if;
  if query_started is null or query_started > now()+interval '5 minutes' then raise exception 'Fecha de consulta inválida.'; end if;
  insert into public.sales_invoice_months as saved (company_id,month,updated_at,invoices)
    values(target_company,target_month,query_started,invoice_rows)
  on conflict(company_id,month) do update set invoices=excluded.invoices,updated_at=excluded.updated_at
    where saved.updated_at<=excluded.updated_at;
end
$$;

create function public.cached_sales_invoice(target_company uuid, reference text)
returns table(number text, customer text, invoice_id text)
language sql stable security invoker set search_path='' as $$
  select found.number, found.customer, found.invoice_id from (
    select invoice->>'number' as number, invoice->>'customer' as customer, invoice->>'id' as invoice_id
    from public.sales_invoice_months m cross join lateral jsonb_array_elements(m.invoices) invoice
    where m.company_id=target_company and invoice->>'number'=reference
    union
    select invoice->>'number', customer->>'name', invoice->>'id'
    from public.receivables_snapshots s cross join lateral jsonb_array_elements(s.payload->'customers') customer
    cross join lateral jsonb_array_elements(customer->'invoices') invoice
    where s.company_id=target_company and invoice->>'number'=reference
  ) found where reference ~ '^INV[0-9]{1,18}$'
  order by found.invoice_id nulls last, found.customer limit 10
$$;

create function public.customer_dashboard_counts(target_company uuid, full_catalog boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('customers',count(*),'locations',count(distinct nullif(c.location_key,'')),
    'routes',count(distinct nullif(btrim(c.fields->>'CAD Territory'),'')),
    'withoutSeller',count(*) filter(where nullif(c.sales_rep_key,'') is null))
  from public.customers c where c.company_id=target_company and private.company_access(target_company) is not null
    and (full_catalog or private.can_read_customer(c.company_id,c.location_key,c.sales_rep_key))
$$;

revoke all on function public.save_sales_invoice_month(uuid,date,jsonb,timestamptz),
  public.cached_sales_invoice(uuid,text),public.customer_dashboard_counts(uuid,boolean) from public,anon,authenticated;
grant execute on function public.save_sales_invoice_month(uuid,date,jsonb,timestamptz),
  public.cached_sales_invoice(uuid,text),public.customer_dashboard_counts(uuid,boolean) to authenticated;
commit;
