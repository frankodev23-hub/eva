begin;

create function private.billing_access(target_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_members m join public.company_roles r
      on r.company_id = m.company_id and r.id = m.role_id
    where m.company_id = target_company and m.user_id = auth.uid() and m.active
      and (r.access_level in ('owner', 'admin')
        or private.followup_name_key(r.name) in ('facturacion', 'billing'))
  )
$$;

create table public.billing_invoices (
  company_id uuid not null references public.companies on delete cascade,
  internal_id text not null check (internal_id ~ '^[1-9][0-9]{0,17}$'),
  customer_id text,
  source_name text not null check (char_length(btrim(source_name)) between 1 and 300),
  document_number text not null check (char_length(btrim(document_number)) between 1 and 120),
  status text not null check (char_length(btrim(status)) between 1 and 100),
  issued_on date not null,
  due_on date,
  amount numeric(20, 6) not null,
  amount_paid numeric(20, 6),
  amount_remaining numeric(20, 6),
  currency text check (char_length(currency) <= 20),
  territory text,
  sales_rep text,
  imported_at timestamptz not null default now(),
  primary key (company_id, internal_id),
  foreign key (company_id, customer_id) references public.customers (company_id, internal_id)
);
create index billing_invoices_date on public.billing_invoices (company_id, issued_on desc, internal_id);
create index billing_invoices_customer on public.billing_invoices (company_id, customer_id);

create table public.billing_customer_aliases (
  company_id uuid not null,
  name_key text not null,
  customer_id text not null,
  primary key (company_id, name_key),
  foreign key (company_id, customer_id) references public.customers (company_id, internal_id)
);
alter table public.billing_invoices enable row level security;
alter table public.billing_customer_aliases enable row level security;
revoke all on public.billing_invoices, public.billing_customer_aliases from public, anon, authenticated;
grant select on public.billing_invoices to authenticated;
create policy billing_invoices_read on public.billing_invoices for select to authenticated
  using (private.billing_access(company_id));

create function public.import_billing_invoices(target_company uuid, invoice_rows jsonb, preview boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare report jsonb;
begin
  if not private.billing_access(target_company) then
    raise exception 'Tu cuenta no tiene permisos de Facturación.';
  end if;
  perform 1 from public.companies where id = target_company for update;
  if not private.billing_access(target_company) then
    raise exception 'Tu cuenta no tiene permisos de Facturación.';
  end if;
  if invoice_rows is null or jsonb_typeof(invoice_rows) <> 'array' or preview is null then
    raise exception 'La importación de facturas no es válida.';
  end if;
  if jsonb_array_length(invoice_rows) not between 1 and 20000 or octet_length(invoice_rows::text) > 15000000 then
    raise exception 'La importación debe tener entre 1 y 20,000 facturas.';
  end if;
  if exists (select 1 from jsonb_to_recordset(invoice_rows) as r(internal_id text)
      group by internal_id having count(*) > 1) then
    raise exception 'El reporte contiene un Internal ID de factura repetido.';
  end if;

  with incoming as (
    select r.*, private.followup_name_key(r.source_name) as name_key
    from jsonb_to_recordset(invoice_rows) as r(
      internal_id text, source_name text, document_number text, status text,
      issued_on date, due_on date, amount numeric, amount_paid numeric, amount_remaining numeric,
      currency text, territory text, sales_rep text)
  ), names as (
    select key, min(c.internal_id) as customer_id
    from public.customers c
    cross join lateral (values
      (private.followup_name_key(c.fields->>'Company Name')),
      (private.followup_name_key(c.fields->>'Name'))) n(key)
    where c.company_id = target_company and key <> ''
    group by key having count(distinct c.internal_id) = 1
  ), resolved as (
    select r.*, old.internal_id is null as is_new,
      coalesce(a.customer_id,
        case when private.followup_name_key(old.source_name) = r.name_key then old.customer_id end,
        n.customer_id) as customer_id
    from incoming r
    left join names n on n.key = r.name_key
    left join public.billing_customer_aliases a on a.company_id = target_company and a.name_key = r.name_key
    left join public.billing_invoices old on old.company_id = target_company and old.internal_id = r.internal_id
  ), saved as (
    insert into public.billing_invoices (company_id, internal_id, customer_id, source_name,
      document_number, status, issued_on, due_on, amount, amount_paid, amount_remaining, currency, territory, sales_rep)
    select target_company, internal_id, customer_id, source_name, document_number, status,
      issued_on, due_on, amount, amount_paid, amount_remaining, currency, territory, sales_rep
    from resolved where not preview
    on conflict (company_id, internal_id) do update set
      customer_id = excluded.customer_id, source_name = excluded.source_name,
      document_number = excluded.document_number, status = excluded.status,
      issued_on = excluded.issued_on, due_on = excluded.due_on, amount = excluded.amount,
      amount_paid = excluded.amount_paid, amount_remaining = excluded.amount_remaining,
      currency = excluded.currency, territory = excluded.territory, sales_rep = excluded.sales_rep,
      imported_at = now()
    returning internal_id
  )
  select jsonb_build_object('new', count(*) filter (where is_new),
    'existing', count(*) filter (where not is_new),
    'linked', count(*) filter (where customer_id is not null),
    'review', count(*) filter (where customer_id is null))
  into report from resolved;

  return report;
end
$$;

create function public.link_billing_customer(target_company uuid, invoice_id text, target_customer text)
returns void language plpgsql security definer set search_path = '' as $$
declare source_key text;
begin
  if not private.billing_access(target_company) then
    raise exception 'Tu cuenta no tiene permisos de Facturación.';
  end if;
  perform 1 from public.companies where id = target_company for update;
  if not private.billing_access(target_company) then
    raise exception 'Tu cuenta no tiene permisos de Facturación.';
  end if;
  select private.followup_name_key(source_name) into source_key
  from public.billing_invoices where company_id = target_company and internal_id = invoice_id;
  if source_key is null or source_key = '' or not exists (
    select 1 from public.customers where company_id = target_company and internal_id = target_customer
  ) then
    raise exception 'Verifica la factura y el cliente seleccionados.';
  end if;
  insert into public.billing_customer_aliases values (target_company, source_key, target_customer)
  on conflict (company_id, name_key) do update set customer_id = excluded.customer_id;
  update public.billing_invoices set customer_id = target_customer
  where company_id = target_company and private.followup_name_key(source_name) = source_key;
end
$$;

create function public.billing_invoice_statuses(target_company uuid)
returns table (status text) language sql stable security invoker set search_path = '' as $$
  select distinct i.status from public.billing_invoices i where i.company_id = target_company order by i.status
$$;

create function public.billing_invoice_list(target_company uuid, date_from date, date_to date,
  statuses text[], customer_ids text[], only_review boolean, page_offset integer, page_limit integer)
returns setof public.billing_invoices language sql stable security invoker set search_path = '' as $$
  select i.* from public.billing_invoices i
  where i.company_id = target_company
    and (date_from is null or i.issued_on >= date_from) and (date_to is null or i.issued_on <= date_to)
    and (coalesce(cardinality(statuses), 0) = 0 or i.status = any(statuses))
    and (coalesce(cardinality(customer_ids), 0) = 0 or i.customer_id = any(customer_ids))
    and (not only_review or i.customer_id is null)
  order by i.issued_on desc, i.internal_id
  offset greatest(page_offset, 0) limit greatest(1, least(page_limit, 500))
$$;

revoke all on function private.billing_access(uuid), public.import_billing_invoices(uuid, jsonb, boolean),
  public.link_billing_customer(uuid, text, text), public.billing_invoice_statuses(uuid),
  public.billing_invoice_list(uuid, date, date, text[], text[], boolean, integer, integer)
  from public, anon, authenticated;
grant execute on function private.billing_access(uuid), public.import_billing_invoices(uuid, jsonb, boolean),
  public.link_billing_customer(uuid, text, text), public.billing_invoice_statuses(uuid),
  public.billing_invoice_list(uuid, date, date, text[], text[], boolean, integer, integer)
  to authenticated;

commit;
