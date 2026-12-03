begin;

create table public.credit_products (
  company_id uuid not null references public.companies(id) on delete cascade,
  code text not null check (code ~ '^[A-Z0-9][A-Z0-9_. /-]{0,79}$'),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 500),
  sale_unit text check (char_length(sale_unit) between 1 and 50),
  pieces integer check (pieces between 1 and 100000),
  primary key (company_id, code)
);

create function private.can_manage_credit_products(target_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select from public.company_members m
    where m.company_id = target_company and m.user_id = auth.uid() and m.active
      and 'credits_returns' = any(m.operational_roles))
$$;

alter table public.credit_products enable row level security;
revoke all on public.credit_products from public, anon, authenticated;
grant select on public.credit_products to authenticated;
revoke all on function private.can_manage_credit_products(uuid) from public, anon;
grant execute on function private.can_manage_credit_products(uuid) to authenticated;
create policy credit_products_read on public.credit_products for select to authenticated
  using (private.can_manage_credit_products(company_id));

create function public.import_credit_products(target_company uuid, products jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare imported integer;
begin
  if not private.can_manage_credit_products(target_company) then raise exception 'Sin acceso al catálogo de créditos.'; end if;
  if jsonb_typeof(products) <> 'array' or jsonb_array_length(products) not between 1 and 20000 then
    raise exception 'La importación debe tener entre 1 y 20,000 productos.';
  end if;
  insert into public.credit_products(company_id, code, display_name, sale_unit, pieces)
    select target_company, upper(btrim(p.code)), btrim(p.display_name), nullif(upper(btrim(p.sale_unit)), ''), p.pieces
    from jsonb_to_recordset(products) as p(code text, display_name text, sale_unit text, pieces integer)
    on conflict (company_id, code) do update set display_name = excluded.display_name,
      sale_unit = coalesce(excluded.sale_unit, credit_products.sale_unit),
      pieces = case when excluded.sale_unit is not null and excluded.sale_unit is distinct from credit_products.sale_unit
        then excluded.pieces else coalesce(excluded.pieces, credit_products.pieces) end;
  get diagnostics imported = row_count;
  return imported;
end
$$;

revoke all on function public.import_credit_products(uuid,jsonb) from public, anon;
grant execute on function public.import_credit_products(uuid,jsonb) to authenticated;

commit;
