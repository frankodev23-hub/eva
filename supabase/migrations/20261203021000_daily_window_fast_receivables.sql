begin;

create index if not exists eva_transaction_archive_open_invoices_company
  on public.eva_transaction_archive(company_id)
  where kind='invoice' and (document->>'balance')::bigint>0;

create or replace function public.start_eva_transaction_archive(target_company uuid, full_history boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare new_id uuid := gen_random_uuid(); today date := (now() at time zone 'America/New_York')::date;
  first_day date; last_day date;
begin
  if private.receivables_snapshot_scope(target_company) is distinct from 'business' then raise exception 'Solo un administrador puede sincronizar NetSuite.'; end if;
  if full_history is false and not exists(select 1 from public.eva_transaction_archive_state s where s.company_id=target_company) then
    raise exception 'Importa primero el CSV histórico desde Configuración.';
  end if;
  first_day := case when full_history then date '2020-01-01' else today-1 end;
  last_day := case when full_history then today else today+7 end;
  delete from public.eva_transaction_archive_runs r where r.company_id=target_company and r.expires_at<=now();
  insert into public.eva_transaction_archive_runs as r values(target_company,new_id,auth.uid(),full_history,first_day,last_day,now()+interval '10 minutes')
  on conflict(company_id) do nothing;
  if not found then raise exception 'Ya hay una sincronización activa para esta empresa.'; end if;
  return jsonb_build_object('id',new_id,'from',first_day,'to',last_day);
end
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
        and (a.document->>'balance')::bigint>0 group by a.document->>'customer'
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
commit;
