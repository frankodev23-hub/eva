begin;
create index if not exists eva_transaction_archive_entity on public.eva_transaction_archive(company_id,kind,(document->>'customerId'))
  where nullif(document->>'customerId','') is not null;

create or replace function public.start_eva_transaction_archive(target_company uuid, full_history boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare new_id uuid := gen_random_uuid(); today date := (now() at time zone 'America/New_York')::date;
  first_day date; last_day date;
begin
  if private.receivables_snapshot_scope(target_company) is distinct from 'business' then raise exception 'Solo un administrador puede sincronizar NetSuite.'; end if;
  if full_history is false and not exists(select 1 from public.eva_transaction_archive_state s where s.company_id=target_company) then
    raise exception 'Completa primero la carga histórica con el parche 1.';
  end if;
  first_day := case when full_history then date '2020-01-01' else (today - interval '1 month')::date end;
  last_day := case when full_history then today else today+7 end;
  delete from public.eva_transaction_archive_runs r where r.company_id=target_company and r.expires_at<=now();
  insert into public.eva_transaction_archive_runs as r values(target_company,new_id,auth.uid(),full_history,first_day,last_day,now()+interval '10 minutes')
  on conflict(company_id) do nothing;
  if not found then raise exception 'Ya hay una sincronización activa para esta empresa.'; end if;
  return jsonb_build_object('id',new_id,'from',first_day,'to',last_day);
end
$$;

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
  ), sources as (
    select s.kind,s.documents,s.queried_at,0 as priority from public.customer_financial_snapshots s
    where s.company_id=target_company and s.customer_id=target_customer and s.user_id=auth.uid() and exists(select 1 from permitted)
    union all
    select s.kind,s.documents,s.queried_at,2 as priority from public.customer_financial_snapshots s
    join public.company_members admin on admin.company_id=s.company_id and admin.user_id=s.user_id and admin.active
    join public.company_roles role on role.company_id=admin.company_id and role.id=admin.role_id
    where s.company_id=target_company and s.customer_id=target_customer and s.kind='credits'
      and s.user_id<>auth.uid() and role.access_level in ('owner','admin') and exists(select 1 from permitted)
    union all
    select k.summary_kind, coalesce((select jsonb_agg(jsonb_build_object('number',a.document->>'number',
      'id',a.record_id,'cents',(a.document->>'balance')::bigint * k.sign) order by a.transaction_date desc,a.record_id)
      from public.eva_transaction_archive a
      where a.company_id=target_company and a.kind=k.archive_kind and (a.document->>'balance')::bigint>0
        and (a.document->>'customerId'=target_customer or
          (nullif(a.document->>'customerId','') is null and private.followup_name_key(a.document->>'customer') in(select key from names)))), '[]'::jsonb),
      st.completed_at, -1
    from public.eva_transaction_archive_state st cross join (values ('invoice','invoices',1),('credit','credits',-1)) k(archive_kind,summary_kind,sign)
    where st.company_id=target_company and exists(select 1 from permitted) and (exists(select 1 from names)
      or exists(select 1 from public.eva_transaction_archive a
        where a.company_id=target_company and a.kind=k.archive_kind and a.document->>'customerId'=target_customer))
    union all
    select 'invoices',coalesce((select jsonb_agg(distinct jsonb_build_object('number',i->>'number','id',i->>'id','cents',i->'balance'))
      from jsonb_array_elements(p.payload->'customers') c cross join lateral jsonb_array_elements(c->'invoices') i
      where private.followup_name_key(c->>'name') in(select key from names)),'[]'::jsonb),p.updated_at,1 from portfolio p
    where not exists(select 1 from public.eva_transaction_archive_state st where st.company_id=target_company) and ( coalesce((p.payload->>'missing')::integer,0)=0 or exists(
      select 1 from jsonb_array_elements(p.payload->'customers') row
      where private.followup_name_key(row->>'name') in(select key from names)))
    union all
    select 'credits',coalesce((select jsonb_agg(d-'customer') from jsonb_array_elements(cc.documents) d
      where private.followup_name_key(d->>'customer') in(select key from names)),'[]'::jsonb),cc.queried_at,1
    from public.company_credit_cache cc where cc.company_id=target_company and exists(select 1 from names) and not exists(select 1 from public.eva_transaction_archive_state st where st.company_id=target_company)
  )
  select distinct on (s.kind) s.kind,s.documents,s.queried_at from sources s order by s.kind,s.queried_at desc,s.priority
$$;

commit;
