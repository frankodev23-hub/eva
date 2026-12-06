begin;

create function public.start_eva_transaction_range(target_company uuid, document_kind text, first_day date, last_day date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  run jsonb;
  today date := (now() at time zone 'America/New_York')::date;
begin
  if first_day is null or last_day is null or first_day > last_day or last_day > today then
    raise exception 'Indica un período de actualización válido hasta hoy.';
  end if;
  if not coalesce(private.company_access(target_company) in ('owner','admin'),false) then
    raise exception using errcode='42501', message='Sin acceso a la actualización de NetSuite.';
  end if;
  run := public.start_eva_selected_transaction_sync(target_company,document_kind,null);
  update public.eva_transaction_archive_runs
    set starts_on=first_day, ends_on=last_day
    where company_id=target_company and run_id=(run->>'id')::uuid;
  return run || jsonb_build_object('from',first_day,'to',last_day);
end
$$;
revoke all on function public.start_eva_transaction_range(uuid,text,date,date) from public,anon,authenticated;
grant execute on function public.start_eva_transaction_range(uuid,text,date,date) to authenticated;

create function public.merge_eva_credit_products(target_company uuid, products jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare imported integer;
begin
  if not coalesce(private.company_access(target_company) in ('owner','admin'),false)
     or not coalesce(private.can_manage_credit_products(target_company),false) then
    raise exception using errcode='42501', message='Sin acceso al catálogo de créditos.';
  end if;
  if jsonb_typeof(products) is distinct from 'array' or jsonb_array_length(products)>20000 then
    raise exception 'Se requiere una lista de hasta 20,000 productos.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('credit_products:' || target_company::text, 0));
  insert into public.credit_products(company_id,code,display_name,sale_unit,base_price,product_type,last_modified,upc_code)
    select target_company,upper(btrim(p.code)),btrim(p.display_name),nullif(upper(btrim(p.sale_unit)),''),
      p.base_price,nullif(btrim(p.product_type),''),nullif(btrim(p.last_modified),''),nullif(btrim(p.upc_code),'')
    from jsonb_to_recordset(products) as p(code text,display_name text,sale_unit text,base_price numeric,
      product_type text,last_modified text,upc_code text)
    where nullif(btrim(p.code),'') is not null
  on conflict(company_id,code) do update set
    display_name=excluded.display_name,sale_unit=excluded.sale_unit,base_price=excluded.base_price,
    product_type=excluded.product_type,last_modified=excluded.last_modified,upc_code=excluded.upc_code;
  get diagnostics imported=row_count;
  return imported;
end
$$;
revoke all on function public.merge_eva_credit_products(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.merge_eva_credit_products(uuid,jsonb) to authenticated;

commit;
