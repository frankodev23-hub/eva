begin;

alter table public.credit_products add column upc_code text check (upc_code ~ '^[0-9]{8,14}$');
create index credit_products_company_upc on public.credit_products (company_id, upc_code) where upc_code is not null;

create or replace function public.replace_credit_products(target_company uuid, products jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare imported integer;
begin
  if not private.can_manage_credit_products(target_company) then
    raise exception 'Sin acceso al catálogo de créditos.';
  end if;
  if jsonb_typeof(products) is distinct from 'array' then
    raise exception 'Se requiere una lista de productos.';
  end if;
  if jsonb_array_length(products) not between 1 and 20000 then
    raise exception 'La importación debe tener entre 1 y 20,000 productos.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('credit_products:' || target_company::text, 0));
  delete from public.credit_products where company_id = target_company;
  insert into public.credit_products(company_id, code, display_name, sale_unit, base_price, product_type, last_modified, upc_code)
    select target_company, upper(btrim(p.code)), btrim(p.display_name), nullif(upper(btrim(p.sale_unit)), ''),
      p.base_price, nullif(btrim(p.product_type), ''), nullif(btrim(p.last_modified), ''), nullif(btrim(p.upc_code), '')
    from jsonb_to_recordset(products) as p(code text, display_name text, sale_unit text,
      base_price numeric, product_type text, last_modified text, upc_code text);
  get diagnostics imported = row_count;
  return imported;
end
$$;

create table public.credit_drafts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  credit_date date not null,
  po text not null check (char_length(btrim(po)) between 1 and 100),
  customer_name text not null check (char_length(customer_name) between 1 and 500),
  details jsonb not null check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 2000000),
  updated_at timestamptz not null default now()
);
alter table public.credit_drafts enable row level security;
revoke all on public.credit_drafts from public,anon,authenticated;
grant select,insert,update on public.credit_drafts to authenticated;
create policy credit_drafts_own on public.credit_drafts to authenticated
  using (user_id=auth.uid() and private.can_manage_credit_products(company_id))
  with check (user_id=auth.uid() and private.can_manage_credit_products(company_id));
create index credit_drafts_owner_updated on public.credit_drafts(company_id,user_id,updated_at desc,id desc);

commit;
