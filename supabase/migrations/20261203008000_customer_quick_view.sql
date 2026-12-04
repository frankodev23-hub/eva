begin;

create function private.customer_quick_financial_access(target_company uuid, target_customer text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.customers c join public.companies company on company.id=c.company_id
    where c.company_id=target_company and c.internal_id=target_customer and company.netsuite_account='5616726'
      and private.can_read_customer(c.company_id,c.location_key,c.sales_rep_key))
$$;

create table public.customer_eva_details (
  company_id uuid not null,
  customer_id text not null,
  discount_percent numeric(5,2) check (discount_percent between 0 and 100),
  business_hours text not null default '' check (char_length(business_hours)<=600),
  primary key(company_id,customer_id),
  foreign key(company_id,customer_id) references public.customers(company_id,internal_id) on delete cascade
);
alter table public.customer_eva_details enable row level security;
grant select,insert,update on public.customer_eva_details to authenticated;
create policy customer_eva_details_read on public.customer_eva_details for select to authenticated
  using (private.company_access(company_id) is not null);
create policy customer_eva_details_insert on public.customer_eva_details for insert to authenticated
  with check (private.company_access(company_id) is not null);
create policy customer_eva_details_update on public.customer_eva_details for update to authenticated
  using (private.company_access(company_id) is not null) with check (private.company_access(company_id) is not null);

create table public.customer_financial_snapshots (
  company_id uuid not null,
  customer_id text not null,
  user_id uuid not null default auth.uid(),
  kind text not null check(kind in ('invoices','credits')),
  documents jsonb not null check(jsonb_typeof(documents)='array' and octet_length(documents::text)<=1048576),
  queried_at timestamptz not null default now(),
  primary key(company_id,customer_id,user_id,kind),
  foreign key(company_id,customer_id) references public.customers(company_id,internal_id) on delete cascade,
  foreign key(company_id,user_id) references public.company_members(company_id,user_id) on delete cascade
);
alter table public.customer_financial_snapshots enable row level security;
grant select on public.customer_financial_snapshots to authenticated;
create policy customer_financial_snapshots_read on public.customer_financial_snapshots for select to authenticated
  using (user_id=auth.uid() and private.customer_quick_financial_access(company_id,customer_id));

create function public.save_customer_financial_snapshot(target_company uuid,target_customer text,document_kind text,
  document_rows jsonb,query_started timestamptz)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.customer_quick_financial_access(target_company,target_customer) then raise exception 'Sin acceso a los saldos de este cliente.'; end if;
  if query_started is null or query_started>now()+interval '5 minutes' then raise exception 'Fecha de consulta inválida.'; end if;
  insert into public.customer_financial_snapshots as saved(company_id,customer_id,user_id,kind,documents,queried_at)
    values(target_company,target_customer,auth.uid(),document_kind,document_rows,query_started)
  on conflict(company_id,customer_id,user_id,kind) do update set documents=excluded.documents,queried_at=excluded.queried_at
    where saved.queried_at<=excluded.queried_at;
end
$$;

create function public.can_read_customer_finances(target_company uuid,target_customer text)
returns boolean language sql stable security invoker set search_path='' as $$
  select private.customer_quick_financial_access(target_company,target_customer)
$$;

revoke all on function private.customer_quick_financial_access(uuid,text),
  public.can_read_customer_finances(uuid,text),public.save_customer_financial_snapshot(uuid,text,text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function private.customer_quick_financial_access(uuid,text),
  public.can_read_customer_finances(uuid,text),public.save_customer_financial_snapshot(uuid,text,text,jsonb,timestamptz) to authenticated;
commit;
