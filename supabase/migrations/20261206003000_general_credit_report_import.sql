begin;

create table public.eva_general_credit_lines (
  company_id uuid not null references public.companies(id) on delete cascade,
  row_key text not null,
  credit_date date not null,
  document_number text not null,
  location text not null,
  fields jsonb not null check (jsonb_typeof(fields) = 'object'),
  imported_at timestamptz not null default now(),
  primary key (company_id, row_key)
);

create index eva_general_credit_lines_period
  on public.eva_general_credit_lines(company_id, credit_date, document_number);

alter table public.eva_general_credit_lines enable row level security;
revoke all on public.eva_general_credit_lines from public, anon, authenticated;

create function public.import_eva_general_credit_lines(target_company uuid, records jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare inserted integer;
begin
  if not coalesce(private.can_manage_credit_products(target_company), false) then
    raise exception using errcode = '42501', message = 'Sin acceso para importar el Reporte Créditos General.';
  end if;
  if jsonb_typeof(records) is distinct from 'array'
    or jsonb_array_length(records) > 250 or octet_length(records::text) > 4194304 then
    raise exception 'Lote del Reporte Créditos General inválido.';
  end if;
  if exists (
    select from jsonb_array_elements(records) r
    where jsonb_typeof(r) <> 'object'
      or coalesce(r->>'row_key', '') !~ '^[0-9a-f]{64}:[1-9][0-9]{0,5}$'
      or nullif(btrim(r->>'document_number'), '') is null
      or nullif(r->>'credit_date', '') is null
  ) then raise exception 'Hay líneas sin identificación, fecha o documento.'; end if;

  insert into public.eva_general_credit_lines(company_id, row_key, credit_date, document_number, location, fields)
  select target_company, r->>'row_key', (r->>'credit_date')::date,
    r->>'document_number', coalesce(r->>'location', ''), r - 'row_key'
  from jsonb_array_elements(records) r
  on conflict(company_id, row_key) do nothing;
  get diagnostics inserted = row_count;
  return inserted;
end
$$;

revoke all on function public.import_eva_general_credit_lines(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.import_eva_general_credit_lines(uuid,jsonb) to authenticated;

commit;
