-- Ejecutar una vez en Supabase SQL Editor con el UUID de la empresa.
begin;
do $$
declare
  company uuid := null; -- Sustituye null por 'UUID_DE_LA_EMPRESA'::uuid
  removed integer;
begin
  if company is null or not exists (select 1 from public.companies where id = company) then
    raise exception 'Indica el UUID de la empresa cuyo catálogo deseas vaciar.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('credit_products:' || company::text, 0));
  delete from public.credit_products where company_id = company;
  get diagnostics removed = row_count;
  raise notice 'Productos retirados del catálogo de la empresa: %', removed;
end
$$;
commit;
