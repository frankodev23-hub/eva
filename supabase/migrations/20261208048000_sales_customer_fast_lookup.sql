begin;
create or replace function public.resolve_sales_customer(target_company uuid, customer_name text)
returns table(internal_id text, fields jsonb)
language sql stable security definer set search_path='' as $$
  select c.internal_id,c.fields from public.customers c
  cross join private.customer_catalog_scope(target_company) viewer
  where c.company_id=target_company and nullif(private.followup_name_key(customer_name),'') is not null
    and (private.followup_name_key(c.fields->>'Name')=private.followup_name_key(customer_name)
      or private.followup_name_key(c.fields->>'Company Name')=private.followup_name_key(customer_name))
    and (viewer.workspace='management' or (viewer.workspace='seller' and c.sales_rep_key=viewer.rep)
      or (viewer.workspace='other' and c.location_key=any(viewer.locations)))
  limit 2
$$;
revoke all on function public.resolve_sales_customer(uuid,text) from public,anon,authenticated;
grant execute on function public.resolve_sales_customer(uuid,text) to authenticated;
create index if not exists eva_archive_finance_customer_id on public.eva_transaction_archive(company_id,kind,(document->>'customerId'));
create index if not exists eva_archive_finance_legacy_name on public.eva_transaction_archive(company_id,kind,(private.followup_name_key(document->>'customer'))) where nullif(document->>'customerId','') is null;
create or replace function public.load_customer_financial_summary(target_company uuid,target_customer text)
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
  ), archive_state as (
    select completed_at from public.eva_transaction_archive_state where company_id=target_company
  ), sources as (
    select s.kind,s.documents,s.queried_at,0 as priority from public.customer_financial_snapshots s
    where s.company_id=target_company and s.customer_id=target_customer and s.user_id=auth.uid() and exists(select 1 from permitted) and not exists(select 1 from archive_state)
    union all
    select s.kind,s.documents,s.queried_at,2 as priority from public.customer_financial_snapshots s
    join public.company_members admin on admin.company_id=s.company_id and admin.user_id=s.user_id and admin.active
    join public.company_roles role on role.company_id=admin.company_id and role.id=admin.role_id
    where s.company_id=target_company and s.customer_id=target_customer and s.kind='credits'
      and s.user_id<>auth.uid() and role.access_level in ('owner','admin') and exists(select 1 from permitted) and not exists(select 1 from archive_state)
    union all
    select k.summary_kind, coalesce((select jsonb_agg(jsonb_build_object('number',a.document->>'number',
      'id',a.record_id,'cents',(a.document->>'balance')::bigint * k.sign) order by a.transaction_date desc,a.record_id)
      from (
        select a.* from public.eva_transaction_archive a where a.company_id=target_company and a.kind=k.archive_kind and a.document->>'customerId'=target_customer
        union all
        select a.* from public.eva_transaction_archive a join names n on private.followup_name_key(a.document->>'customer')=n.key
        where a.company_id=target_company and a.kind=k.archive_kind and nullif(a.document->>'customerId','') is null
      ) a where (a.document->>'balance')::bigint>0
        and (a.kind<>'credit' or btrim(regexp_replace(lower(coalesce(a.document->>'status','')), '^.*:', '')) in ('open','abierto','abierta'))
        and btrim(regexp_replace(lower(coalesce(a.document->>'status','')), '^.*:', '')) not in
          ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad')
), '[]'::jsonb),
      st.completed_at, -1
    from archive_state st cross join (values ('invoice','invoices',1),('credit','credits',-1)) k(archive_kind,summary_kind,sign)
    where exists(select 1 from permitted) and (exists(select 1 from names)
      or exists(select 1 from public.eva_transaction_archive a
        where a.company_id=target_company and a.kind=k.archive_kind and a.document->>'customerId'=target_customer))
    union all
    select 'invoices',coalesce((select jsonb_agg(distinct jsonb_build_object('number',i->>'number','id',i->>'id','cents',i->'balance'))
      from jsonb_array_elements(p.payload->'customers') c cross join lateral jsonb_array_elements(c->'invoices') i
      where private.followup_name_key(c->>'name') in(select key from names)),'[]'::jsonb),p.updated_at,1 from portfolio p
    where not exists(select 1 from archive_state) and ( coalesce((p.payload->>'missing')::integer,0)=0 or exists(
      select 1 from jsonb_array_elements(p.payload->'customers') row
      where private.followup_name_key(row->>'name') in(select key from names)))
    union all
    select 'credits',coalesce((select jsonb_agg(d-'customer') from jsonb_array_elements(cc.documents) d
      where private.followup_name_key(d->>'customer') in(select key from names)),'[]'::jsonb),cc.queried_at,1
    from public.company_credit_cache cc where cc.company_id=target_company and exists(select 1 from names) and not exists(select 1 from archive_state)
  )
  select distinct on (s.kind) s.kind,s.documents,s.queried_at from sources s order by s.kind,s.queried_at desc,s.priority
$$;


commit;
