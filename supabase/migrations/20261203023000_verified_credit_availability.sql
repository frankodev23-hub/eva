begin;

update public.eva_transaction_archive
set document=jsonb_set(document, '{balance}', '0'::jsonb)
where kind in ('invoice','credit') and (document->>'balance')::bigint>0
  and (
    btrim(regexp_replace(lower(coalesce(document->>'status','')), '^.*:', '')) in
      ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad')
    or (kind='credit' and btrim(regexp_replace(lower(coalesce(document->>'status','')), '^.*:', ''))
      not in ('','open','abierto','abierta'))
  );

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
      from public.eva_transaction_archive a
      where a.company_id=target_company and a.kind=k.archive_kind and (a.document->>'balance')::bigint>0
        and (a.kind<>'credit' or btrim(regexp_replace(lower(coalesce(a.document->>'status','')), '^.*:', '')) in ('open','abierto','abierta'))
        and btrim(regexp_replace(lower(coalesce(a.document->>'status','')), '^.*:', '')) not in
          ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad')
        and (a.document->>'customerId'=target_customer or
          (nullif(a.document->>'customerId','') is null and private.followup_name_key(a.document->>'customer') in(select key from names)))), '[]'::jsonb),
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

create or replace function public.load_receivables_snapshot(target_company uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare viewer_scope text := private.receivables_snapshot_scope(target_company);
  source jsonb;
  archive_at timestamptz;
  visible jsonb;
begin
  if viewer_scope is null then raise exception 'Sin acceso a Cobranzas.'; end if;
  select st.completed_at into archive_at from public.eva_transaction_archive_state st where st.company_id=target_company;
  if archive_at is null then
    select s.payload into source from public.receivables_snapshots s
    where s.company_id=target_company and (s.scope='business' or (s.user_id=auth.uid() and s.scope=viewer_scope))
    order by s.updated_at desc, (s.scope='business') desc, s.user_id limit 1;
  end if;
  if archive_at is not null then
    with grouped as (
      select a.document->>'customer' as name,max(a.document->>'location') as location,max(a.document->>'seller') as seller,
        jsonb_agg(jsonb_build_object('id',a.record_id,'number',a.document->>'number','balance',a.document->'balance',
          'daysOpen','', 'created',coalesce(nullif(a.document->>'created',''),a.transaction_date::text),
          'due',coalesce(a.document->>'due','')) order by a.transaction_date desc,a.record_id) as invoices
      from public.eva_transaction_archive a where a.company_id=target_company and a.kind='invoice'
        and (a.document->>'balance')::bigint>0
        and btrim(regexp_replace(lower(coalesce(a.document->>'status','')), '^.*:', '')) not in
          ('paid in full','voided','pagada en su totalidad','pagado en su totalidad')
        group by a.document->>'customer'
    )
    select jsonb_build_object('updated',archive_at,'missing',0,'customers',coalesce(jsonb_agg(
      jsonb_build_object('name',g.name,'location',coalesce(g.location,''),'seller',coalesce(g.seller,''),'route','',
        'invoices',g.invoices)),'[]'::jsonb))
    into source from grouped g;
  end if;
  if source is null then return source; end if;

  with entries as materialized (
    select entry.value,entry.ordinality,private.followup_name_key(entry.value->>'name') as name_key
    from jsonb_array_elements(source->'customers') with ordinality entry(value,ordinality)
  ), requested_names as (
    select distinct name_key from entries
  ), catalog_matches as (
    select n.name_key,
      max(c.fields->>'Customer Location') as location, max(c.fields->>'Sales Rep') as seller,
      max(c.fields->>'CAD Territory') as route
    from requested_names n
    join public.customers c on c.company_id=target_company
      and (private.followup_name_key(c.fields->>'Name')=n.name_key
        or private.followup_name_key(c.fields->>'Company Name')=n.name_key)
    where n.name_key<>''
    group by n.name_key
    having count(distinct c.internal_id)=1
  ), allowed as (
    select entry.value, entry.ordinality, m.location,m.seller,m.route
    from entries entry
    left join catalog_matches m on m.name_key=entry.name_key
    join public.company_members viewer on viewer.company_id=target_company and viewer.user_id=auth.uid()
    where viewer_scope='business' or m.location=any(array_append(viewer.additional_locations,viewer.customer_location))
  )
  select coalesce(jsonb_agg(value || jsonb_build_object('location',coalesce(location,value->>'location'),
    'seller',coalesce(seller,value->>'seller'),'route',coalesce(route,value->>'route')) order by ordinality),'[]'::jsonb)
    into visible from allowed;
  return source || jsonb_build_object('customers',visible,'missing',case when viewer_scope='business' then coalesce((source->>'missing')::integer,0) else 0 end);
end
$$;

create function public.eva_older_credits_to_verify(target_company uuid, before_day date)
returns table(number text) language plpgsql stable security definer set search_path='' as $$
begin
  if private.receivables_snapshot_scope(target_company) is distinct from 'business'
  then raise exception 'Sin acceso a actualizar créditos.'; end if;
  return query
  select distinct upper(a.document->>'number')
  from public.eva_transaction_archive a
  where a.company_id=target_company and a.kind='credit'
    and a.transaction_date<before_day and (a.document->>'balance')::bigint>0
    and upper(a.document->>'number') ~ '^CM[0-9]{1,18}$'
    and btrim(regexp_replace(lower(coalesce(a.document->>'status','')), '^.*:', '')) in ('','open','abierto','abierta')
  order by 1;
end
$$;
revoke all on function public.eva_older_credits_to_verify(uuid,date) from public,anon,authenticated;
grant execute on function public.eva_older_credits_to_verify(uuid,date) to authenticated;
commit;
