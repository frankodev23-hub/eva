begin;
create table public.company_credit_cache (
  company_id uuid primary key references public.companies(id) on delete cascade,
  queried_at timestamptz not null,
  documents jsonb not null check(jsonb_typeof(documents)='array' and octet_length(documents::text)<=8388608)
);
alter table public.company_credit_cache enable row level security;

create function public.save_company_credit_cache(target_company uuid, rows jsonb, started timestamptz)
returns void language plpgsql security definer set search_path='' as $$
begin
  if private.receivables_snapshot_scope(target_company) is distinct from 'business' then raise exception 'Sin acceso a sincronizar créditos.'; end if;
  if started is null or started>now()+interval '5 minutes' then raise exception 'Fecha de consulta inválida.'; end if;
  insert into public.company_credit_cache as cached values(target_company,started,rows)
    on conflict(company_id) do update set queried_at=excluded.queried_at,documents=excluded.documents
    where cached.queried_at<=excluded.queried_at;
end
$$;

create function public.load_customer_financial_summary(target_company uuid,target_customer text)
returns table(kind text,documents jsonb,queried_at timestamptz)
language sql stable security definer set search_path='' as $$
  with permitted as (
    select c.fields from public.customers c where c.company_id=target_company and c.internal_id=target_customer
      and private.customer_quick_financial_access(target_company,target_customer)
  ), names as (
    select distinct private.followup_name_key(raw.name) as key from permitted p
    cross join lateral unnest(array[p.fields->>'Name',p.fields->>'Company Name']) raw(name)
    where nullif(private.followup_name_key(raw.name),'') is not null
      and not exists(select 1 from public.customers other where other.company_id=target_company and other.internal_id<>target_customer
        and private.followup_name_key(raw.name) in(private.followup_name_key(other.fields->>'Name'),private.followup_name_key(other.fields->>'Company Name')))
  ), portfolio as (
    select s.payload,s.updated_at from public.receivables_snapshots s
    where s.company_id=target_company and s.scope='business' and exists(select 1 from names)
    order by s.updated_at desc,s.user_id limit 1
  ), sources as (
    select s.kind,s.documents,s.queried_at,0 as priority from public.customer_financial_snapshots s
    where s.company_id=target_company and s.customer_id=target_customer and s.user_id=auth.uid() and exists(select 1 from permitted)
    union all
    select 'invoices',coalesce((select jsonb_agg(distinct jsonb_build_object('number',i->>'number','id',i->>'id','cents',i->'balance'))
      from jsonb_array_elements(p.payload->'customers') c cross join lateral jsonb_array_elements(c->'invoices') i
      where private.followup_name_key(c->>'name') in(select key from names)),'[]'::jsonb),p.updated_at,1 from portfolio p
    where coalesce((p.payload->>'missing')::integer,0)=0 or exists(
      select 1 from jsonb_array_elements(p.payload->'customers') row
      where private.followup_name_key(row->>'name') in(select key from names))
    union all
    select 'credits',coalesce((select jsonb_agg(d-'customer') from jsonb_array_elements(cc.documents) d
      where private.followup_name_key(d->>'customer') in(select key from names)),'[]'::jsonb),cc.queried_at,1
    from public.company_credit_cache cc where cc.company_id=target_company and exists(select 1 from names)
  )
  select distinct on (s.kind) s.kind,s.documents,s.queried_at from sources s order by s.kind,s.queried_at desc,s.priority
$$;

revoke all on function public.save_company_credit_cache(uuid,jsonb,timestamptz),public.load_customer_financial_summary(uuid,text) from public,anon,authenticated;
grant execute on function public.save_company_credit_cache(uuid,jsonb,timestamptz),public.load_customer_financial_summary(uuid,text) to authenticated;
commit;
