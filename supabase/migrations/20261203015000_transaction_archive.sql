begin;
create table public.eva_transaction_archive (
  company_id uuid not null references public.companies(id) on delete cascade,
  kind text not null check(kind in ('invoice','credit')),
  record_id text not null check(record_id ~ '^[1-9][0-9]{0,17}$'),
  transaction_date date not null,
  document jsonb not null,
  primary key(company_id,kind,record_id)
);
create index eva_transaction_archive_dates on public.eva_transaction_archive(company_id,kind,transaction_date);
create index eva_transaction_archive_customer on public.eva_transaction_archive(company_id,(private.followup_name_key(document->>'customer')));
alter table public.eva_transaction_archive enable row level security;

create table public.eva_transaction_archive_runs (
  company_id uuid primary key references public.companies(id) on delete cascade,
  run_id uuid unique not null,
  user_id uuid not null,
  full_history boolean not null,
  starts_on date not null,
  ends_on date not null,
  expires_at timestamptz not null
);
alter table public.eva_transaction_archive_runs enable row level security;
create table public.eva_transaction_archive_batches (
  run_id uuid not null references public.eva_transaction_archive_runs(run_id) on update cascade on delete cascade,
  kind text not null check(kind in ('invoice','credit')),
  span daterange not null,
  documents jsonb not null check(jsonb_typeof(documents)='array'),
  primary key(run_id,kind,span)
);
alter table public.eva_transaction_archive_batches enable row level security;
create table public.eva_transaction_archive_state (
  company_id uuid primary key references public.companies(id) on delete cascade,
  completed_at timestamptz not null,
  starts_on date not null,
  ends_on date not null
);
alter table public.eva_transaction_archive_state enable row level security;

create function public.start_eva_transaction_archive(target_company uuid, full_history boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare new_id uuid := gen_random_uuid(); today date := (now() at time zone 'America/New_York')::date;
  first_day date; last_day date;
begin
  if private.receivables_snapshot_scope(target_company) is distinct from 'business' then raise exception 'Solo un administrador puede sincronizar NetSuite.'; end if;
  if full_history is false and not exists(select 1 from public.eva_transaction_archive_state s where s.company_id=target_company) then
    raise exception 'Completa primero la carga histórica con el parche 1.';
  end if;
  first_day := case when full_history then date '1900-01-01' else (today - interval '1 month')::date end;
  last_day := case when full_history then date '2099-12-31' else today+7 end;
  delete from public.eva_transaction_archive_runs r where r.company_id=target_company and r.expires_at<=now();
  insert into public.eva_transaction_archive_runs as r values(target_company,new_id,auth.uid(),full_history,first_day,last_day,now()+interval '10 minutes')
  on conflict(company_id) do nothing;
  if not found then raise exception 'Ya hay una sincronización activa para esta empresa.'; end if;
  return jsonb_build_object('id',new_id,'from',first_day,'to',last_day);
end
$$;

create function private.eva_archive_run(target_company uuid, target_run uuid)
returns public.eva_transaction_archive_runs language plpgsql security definer set search_path='' as $$
declare run public.eva_transaction_archive_runs;
begin
  if private.receivables_snapshot_scope(target_company) is distinct from 'business' then raise exception 'Sin acceso a sincronizar NetSuite.'; end if;
  select * into run from public.eva_transaction_archive_runs r where r.company_id=target_company and r.run_id=target_run and r.user_id=auth.uid()
    and r.expires_at>now() for update;
  if not found then raise exception 'La sincronización caducó o pertenece a otra sesión.'; end if;
  return run;
end
$$;

create function public.stage_eva_transaction_archive(target_company uuid,target_run uuid, document_kind text, first_day date,last_day date, records jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare run public.eva_transaction_archive_runs; batch daterange;
begin
  run := private.eva_archive_run(target_company,target_run);
  if first_day is null or last_day is null or first_day<run.starts_on or last_day>run.ends_on or first_day>last_day
    or document_kind not in ('invoice','credit') or jsonb_typeof(records) is distinct from 'array'
    or octet_length(records::text)>8388608 then raise exception 'Lote fuera del período o inválido.'; end if;
  if exists(select 1 from jsonb_array_elements(records) r where
    coalesce(r->>'id','') !~ '^[1-9][0-9]{0,17}$' or coalesce(r->>'customer','')=''
    or coalesce(r->>'number','') !~ (case document_kind when 'invoice' then '^INV[0-9]+$' else '^CM[0-9]+$' end)
    or (r->>'date')::date is null or (r->>'date')::date not between first_day and last_day
    or jsonb_typeof(r->'balance') is distinct from 'number' or (r->>'balance')::numeric<0
  ) then raise exception 'El lote tiene documentos sin identidad, fecha o saldo verificable.'; end if;
  batch:=daterange(first_day,last_day,'[]');
  if exists(select 1 from public.eva_transaction_archive_batches b where b.run_id=target_run and b.kind=document_kind and b.span&&batch and b.span<>batch)
  then raise exception 'Hay lotes superpuestos.'; end if;
  insert into public.eva_transaction_archive_batches values(target_run,document_kind,batch,records)
  on conflict(run_id,kind,span) do update set documents=excluded.documents;
  update public.eva_transaction_archive_runs set expires_at=now()+interval '10 minutes' where run_id=target_run;
end
$$;

create function public.finish_eva_transaction_archive(target_company uuid,target_run uuid)
returns bigint language plpgsql security definer set search_path='' as $$
declare run public.eva_transaction_archive_runs; expected datemultirange; changed bigint;
begin
  run:=private.eva_archive_run(target_company,target_run);
  expected:=datemultirange(daterange(run.starts_on,run.ends_on,'[]'));
  if (select range_agg(span) from public.eva_transaction_archive_batches where run_id=target_run and kind='invoice') is distinct from expected
    or (select range_agg(span) from public.eva_transaction_archive_batches where run_id=target_run and kind='credit') is distinct from expected
  then raise exception 'Faltan períodos de facturas o créditos. Se conservó el archivo anterior.'; end if;
  insert into public.eva_transaction_archive(company_id,kind,record_id,transaction_date,document)
  select target_company,b.kind,r->>'id',(r->>'date')::date,r
  from public.eva_transaction_archive_batches b cross join lateral jsonb_array_elements(b.documents) r
  where b.run_id=target_run
  on conflict(company_id,kind,record_id) do update set transaction_date=excluded.transaction_date,document=excluded.document;
  get diagnostics changed=row_count;
  insert into public.eva_transaction_archive_state values(target_company,now(),run.starts_on,run.ends_on)
  on conflict(company_id) do update set completed_at=excluded.completed_at,starts_on=excluded.starts_on,ends_on=excluded.ends_on;
  delete from public.eva_transaction_archive_batches where run_id=target_run;
  delete from public.eva_transaction_archive_runs where run_id=target_run;
  return changed;
end
$$;

create function public.cancel_eva_transaction_archive(target_company uuid,target_run uuid)
returns void language sql security definer set search_path='' as $$
  delete from public.eva_transaction_archive_runs r where r.company_id=target_company and r.run_id=target_run and r.user_id=auth.uid()
$$;

revoke all on function private.eva_archive_run(uuid,uuid),public.start_eva_transaction_archive(uuid,boolean),
  public.stage_eva_transaction_archive(uuid,uuid,text,date,date,jsonb),public.finish_eva_transaction_archive(uuid,uuid),
  public.cancel_eva_transaction_archive(uuid,uuid) from public,anon,authenticated;
grant execute on function public.start_eva_transaction_archive(uuid,boolean),
  public.stage_eva_transaction_archive(uuid,uuid,text,date,date,jsonb),public.finish_eva_transaction_archive(uuid,uuid),
  public.cancel_eva_transaction_archive(uuid,uuid) to authenticated;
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
        and private.followup_name_key(a.document->>'customer') in(select key from names)), '[]'::jsonb),
      st.completed_at, -1
    from public.eva_transaction_archive_state st cross join (values ('invoice','invoices',1),('credit','credits',-1)) k(archive_kind,summary_kind,sign)
    where st.company_id=target_company and exists(select 1 from names)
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

create or replace function public.load_receivables_snapshot(target_company uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare viewer_scope text := private.receivables_snapshot_scope(target_company);
  source jsonb;
  source_at timestamptz;
  archive_at timestamptz;
  visible jsonb;
begin
  if viewer_scope is null then raise exception 'Sin acceso a Cobranzas.'; end if;
  select s.payload,s.updated_at into source,source_at
  from public.receivables_snapshots s
  where s.company_id=target_company and (s.scope='business'
    or (s.user_id=auth.uid() and s.scope=viewer_scope))
  order by s.updated_at desc, (s.scope='business') desc, s.user_id
  limit 1;
  select st.completed_at into archive_at from public.eva_transaction_archive_state st where st.company_id=target_company;
  if archive_at is not null and (source_at is null or archive_at>=source_at) then
    with grouped as (
      select a.document->>'customer' as name,max(a.document->>'location') as location,max(a.document->>'seller') as seller,
        jsonb_agg(jsonb_build_object('id',a.record_id,'number',a.document->>'number','balance',a.document->'balance',
          'daysOpen','', 'created',coalesce(nullif(a.document->>'created',''),a.transaction_date::text),
          'due',coalesce(a.document->>'due','')) order by a.transaction_date desc,a.record_id) as invoices
      from public.eva_transaction_archive a where a.company_id=target_company and a.kind='invoice'
        and (a.document->>'balance')::bigint>0 group by a.document->>'customer'
    )
    select jsonb_build_object('updated',archive_at,'missing',0,'customers',coalesce(jsonb_agg(
      jsonb_build_object('name',g.name,'location',coalesce(g.location,''),'seller',coalesce(g.seller,''),'route','',
        'invoices',g.invoices)),'[]'::jsonb))
    into source from grouped g;
  end if;
  if source is null then return source; end if;

  with catalog_matches as (
    select private.followup_name_key(alias.name) as name_key,
      max(c.fields->>'Customer Location') as location, max(c.fields->>'Sales Rep') as seller,
      max(c.fields->>'CAD Territory') as route
    from public.customers c
    cross join lateral (select distinct name from unnest(array[c.fields->>'Name',c.fields->>'Company Name']) as raw(name)
      where nullif(private.followup_name_key(name),'') is not null) alias
    where c.company_id=target_company
    group by private.followup_name_key(alias.name)
    having count(distinct c.internal_id)=1
  ), allowed as (
    select entry.value, entry.ordinality, m.location,m.seller,m.route
    from jsonb_array_elements(source->'customers') with ordinality entry(value,ordinality)
    left join catalog_matches m on m.name_key=private.followup_name_key(entry.value->>'name')
    join public.company_members viewer on viewer.company_id=target_company and viewer.user_id=auth.uid()
    where viewer_scope='business' or m.location=any(array_append(viewer.additional_locations,viewer.customer_location))
  )
  select coalesce(jsonb_agg(value || jsonb_build_object('location',coalesce(location,value->>'location'),
    'seller',coalesce(seller,value->>'seller'),'route',coalesce(route,value->>'route')) order by ordinality),'[]'::jsonb)
    into visible from allowed;
  return source || jsonb_build_object('customers',visible,'missing',case when viewer_scope='business' then coalesce((source->>'missing')::integer,0) else 0 end);
end
$$;
create function public.read_eva_sales_archive(target_company uuid, first_day date, last_day date)
returns table(month date,updated_at timestamptz,invoices jsonb)
language sql stable security definer set search_path='' as $$
  with archive_state as (
    select completed_at from public.eva_transaction_archive_state s
    where s.company_id=target_company and private.receivables_snapshot_scope(target_company)='business'
  ), documents as (
    select date_trunc('month',a.transaction_date)::date as month,
      jsonb_agg(a.document || jsonb_build_object('id',a.record_id,'seller',coalesce(a.document->>'seller',''),
        'location',coalesce(a.document->>'location','')) order by a.transaction_date,a.record_id) as invoices
    from public.eva_transaction_archive a
    where a.company_id=target_company and a.kind='invoice' and a.transaction_date between first_day and last_day
      and (a.document->>'amount') is not null and exists(select 1 from archive_state)
    group by 1
  )
  select distinct on (r.month) r.month,r.updated_at,r.invoices
  from (
    select d.month,st.completed_at as updated_at,d.invoices from documents d cross join archive_state st
    union all
    select s.month,s.updated_at,s.invoices from public.sales_invoice_months s
    where s.company_id=target_company and s.month between first_day and last_day
      and private.receivables_snapshot_scope(target_company)='business'
  ) r order by r.month,r.updated_at desc

$$;
revoke all on function public.read_eva_sales_archive(uuid,date,date) from public,anon,authenticated;
grant execute on function public.read_eva_sales_archive(uuid,date,date) to authenticated;

commit;
