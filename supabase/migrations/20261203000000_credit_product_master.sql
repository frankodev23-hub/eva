begin;

drop function public.import_credit_products(uuid, jsonb);

alter table public.credit_products
  drop column pieces,
  add column base_price numeric(12,2) check (base_price >= 0),
  add column product_type text,
  add column last_modified text;

create function public.replace_credit_products(target_company uuid, products jsonb)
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
  insert into public.credit_products(company_id, code, display_name, sale_unit, base_price, product_type, last_modified)
    select target_company, upper(btrim(p.code)), btrim(p.display_name), nullif(upper(btrim(p.sale_unit)), ''),
      p.base_price, nullif(btrim(p.product_type), ''), nullif(btrim(p.last_modified), '')
    from jsonb_to_recordset(products) as p(code text, display_name text, sale_unit text,
      base_price numeric, product_type text, last_modified text);
  get diagnostics imported = row_count;
  return imported;
end
$$;

revoke all on function public.replace_credit_products(uuid,jsonb) from public, anon;
grant execute on function public.replace_credit_products(uuid,jsonb) to authenticated;

commit;
