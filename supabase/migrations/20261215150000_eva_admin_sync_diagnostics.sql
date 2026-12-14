begin;
set local lock_timeout = '2s';

revoke execute on function public.eva_capture_status(uuid), public.eva_sync_publication_status(uuid),
  public.last_eva_netsuite_sync(uuid) from public, anon, authenticated;

create function public.eva_admin_can_view_sync(c uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(private.is_location_admin(c), false)
$$;

create function public.eva_admin_last_manual_sync(c uuid)
returns timestamptz language sql stable security definer set search_path='' as $$
  select s.completed_at from private.eva_netsuite_sync_schedule s
  where s.company_id=c and private.is_location_admin(c)
$$;

create function public.eva_admin_capture_status(c uuid)
returns table(source text, accepted_at timestamptz, validated_at timestamptz,
  run_status text, changes numeric, closed_through date, covered_through text, interval_minutes integer)
language sql stable security definer set search_path='' as $$
  with allowed as materialized (select c company_id where private.is_location_admin(c))
  select s.source, coalesce(p.published_at, commercial.observed_at), checked.finished_at, recent.status,
    eva_sync.ev_numeric(coalesce(p.result->>'changed_or_reversioned',p.result->>'changed')),
    h.last_closed_day, coalesce(commercial.modified_day::text,k.covered_through::text), s.interval_minutes
  from allowed a cross join eva_sync.sync_sources s
  left join eva_sync.publication_pilot p on (p.company_id,p.source)=(a.company_id,s.source)
  left join eva_sync.recovery_pilot h on (h.company_id,h.source)=(a.company_id,s.source)
  left join eva_compact.sales_live_checkpoint commercial on commercial.company_id=a.company_id and s.source='salesDetails'
  left join eva_sync.sync_checkpoints k on (k.company_id,k.source)=(a.company_id,s.source)
  left join lateral (
    select r.status from eva_sync.sync_runs r where (r.company_id,r.source)=(a.company_id,s.source)
    order by r.started_at desc,r.id desc limit 1
  ) recent on true
  left join lateral (
    select r.finished_at from eva_sync.sync_runs r
    where (r.company_id,r.source,r.status)=(a.company_id,s.source,'validated')
    order by r.finished_at desc nulls last,r.id desc limit 1
  ) checked on true
$$;

revoke all on function public.eva_admin_capture_status(uuid), public.eva_admin_last_manual_sync(uuid), public.eva_admin_can_view_sync(uuid) from public, anon, authenticated;
grant execute on function public.eva_admin_capture_status(uuid), public.eva_admin_last_manual_sync(uuid), public.eva_admin_can_view_sync(uuid) to authenticated;
create or replace function public.eva_driver_stop_card(c uuid,d date,s text,r text)
returns jsonb language sql stable security definer set search_path='' set statement_timeout='3s' as $$
  select jsonb_build_object(
    'customer',x.customer,'address',coalesce(nullif(customer.fields->>'Shipping Address',''),nullif(customer.fields->>'Billing Address',''),
      x.fields->>'Shipping Address',x.fields->>'Billing Address'),
    'phone',coalesce(nullif(customer.fields->>'Phone',''),nullif(customer.fields->>'Office Phone',''),x.fields->>'Phone',x.fields->>'Main Phone'),
    'terms',coalesce(nullif(customer.fields->>'Terms',''),nullif(balance.payload->>'terms','')),
    'discount',details.discount_percent,'business_hours',nullif(details.business_hours,''),'delivery_hours',nullif(details.delivery_hours,''),
    'account_balance',eva_sync.ev_numeric(balance.payload->>'balance'),
    'account_balance_at',balance.updated_at,
    'overdue_balance',eva_sync.ev_numeric(balance.payload->>'overdue_balance'),
    'seller',coalesce(rep.seller,invoice.payload->>'sales_rep',customer.fields->>'Sales Rep'),'seller_phone',coalesce(rep.phone,contact.phone),
    'seller_alternate_phone',coalesce(rep.alternate_phone,contact.alternate_phone),'seller_email',coalesce(rep.email,contact.email),
    'route_net',docs.net,'documents',docs.documents)
  from public.driver_route_day(c,d) x
  join private.delivery_sheets f on (f.company_id,f.route_day,f.sheet->>'id')=(c,d,s)
  join lateral jsonb_array_elements(f.sheet->'rows') selected on selected->>'key'=r
  left join public.customers customer on (customer.company_id,customer.internal_id)=(c,private.eva_delivery_document_customer(c,selected))
  left join public.customer_eva_details details on (details.company_id,details.customer_id)=(c,customer.internal_id)
  left join eva_sync.customer_balances balance on (balance.company_id,balance.customer_id)=(c,customer.internal_id)
  left join lateral public.eva_driver_rep_contact(c,d,s,r) rep on true
  left join eva_sync.invoices invoice on (invoice.company_id,invoice.internal_id,invoice.payload->>'document_number')=
    (c,selected->>'invoiceId',selected->>'document')
  left join private.eva_sales_rep_contacts contact on (contact.company_id,contact.rep_id)=(c,invoice.payload->>'sales_rep_id')
  cross join lateral (
    select jsonb_agg(jsonb_build_object('number',items.number,'type',items.kind,'date',items.issued,'original',items.original,
      'available',items.available,'status',items.status) order by items.position) documents,
      case when count(*)=count(items.route_amount) then sum(items.route_amount) end net
    from (
      select distinct on (doc->>'kind',coalesce(nullif(doc->>'invoiceId',''),doc->>'key'))
        doc->>'document' number,doc->>'kind' kind,ord position,
        coalesce(direct.payload->>'transaction_date',archive.document->>'date',nullif(doc->>'date','')) issued,
        coalesce(abs(eva_sync.ev_numeric(direct.payload->>'amount')),abs(eva_sync.ev_numeric(archive.document->>'amount'))/100) original,
        coalesce(abs(eva_sync.ev_numeric(direct.payload->>'amount_remaining')),abs(eva_sync.ev_numeric(archive.document->>'balance'))/100) available,
        coalesce(direct.payload->>'status',archive.document->>'status') status,
        case when doc->>'unavailable' is distinct from 'Saldo no disponible' then
          case when doc->>'kind'='CREDIT' then -1 else 1 end * abs(eva_sync.ev_numeric(doc->>'amount'))
        end route_amount
      from jsonb_array_elements(f.sheet->'rows') with ordinality items(doc,ord)
      left join lateral (
        select i.payload from eva_sync.invoices i where doc->>'kind'='INVOICE'
          and (i.company_id,i.internal_id,i.payload->>'document_number')=(c,doc->>'invoiceId',doc->>'document')
        union all
        select m.payload from eva_sync.credit_memos m where doc->>'kind'='CREDIT'
          and (m.company_id,m.internal_id,m.payload->>'document_number')=(c,doc->>'invoiceId',doc->>'document')
      ) direct on true
      left join public.eva_transaction_archive archive
        on (archive.company_id,archive.kind,archive.record_id,archive.document->>'number')=
          (c,lower(doc->>'kind'),doc->>'invoiceId',doc->>'document')
      where doc->>'kind' in ('INVOICE','CREDIT') and (doc->>'key'=r or
        (customer.internal_id is not null and private.eva_delivery_document_customer(c,doc)=customer.internal_id))
      order by doc->>'kind',coalesce(nullif(doc->>'invoiceId',''),doc->>'key'),ord
    ) items
  ) docs
  where (x.sheet_id,x.row_key)=(s,r)
$$;

create or replace function public.eva_save_rep_contact(c uuid, rep text, primary_phone text, secondary_phone text, contact_email text)
returns void language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
begin
  if private.is_location_admin(c) is not true or not exists(select from eva_sync.invoices i where i.company_id=c and i.payload->>'sales_rep_id'=rep) and not exists(select from eva_sync.customers x where x.company_id=c and x.payload->>'sales_rep_id'=rep) then
    raise exception 'Vendedor fuera de tu alcance.' using errcode='42501';
  end if;
  if length(coalesce(primary_phone,''))>40 or length(coalesce(secondary_phone,''))>40 or length(coalesce(contact_email,''))>254
    or (nullif(btrim(contact_email),'') is not null and btrim(contact_email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
  then raise exception 'Revisa los datos de contacto.'; end if;
  insert into private.eva_sales_rep_contacts values(c,rep,nullif(btrim(primary_phone),''),nullif(btrim(secondary_phone),''),nullif(btrim(contact_email),''))
  on conflict(company_id,rep_id) do update set phone=excluded.phone,alternate_phone=excluded.alternate_phone,email=excluded.email;
end $$;

create function public.eva_admin_rep_catalog(c uuid)
returns table(rep_id text,seller text,linked integer,customers integer,locations text[],territories text[],phone text,alternate_phone text,email text)
language sql stable security definer set search_path='' set statement_timeout='2s' as $$
  with access as materialized(select c company_id where private.is_location_admin(c)),
  customers as materialized (
    select x.payload from access a join eva_sync.customers x using(company_id)
    where nullif(x.payload->>'sales_rep_id','') is not null
  ), portfolio as (
    select payload->>'sales_rep_id' rep,min(nullif(payload->>'sales_rep','')) seller,count(*)::integer customers,
      array_agg(distinct nullif(payload->>'customer_location','')) filter(where nullif(payload->>'customer_location','') is not null) locations,
      array_agg(distinct nullif(payload->>'territory','')) filter(where nullif(payload->>'territory','') is not null) territories
    from customers group by 1
  ), identities as (
    select p.rep,p.seller,0 priority from portfolio p where p.seller is not null
    union all
    select r.rep_id,r.seller,1 from access a cross join lateral public.eva_commercial_rep_directory(a.company_id) r
  ), reps as (
    select distinct on (i.rep) i.rep,i.seller from identities i order by i.rep,i.priority,i.seller
  ), keys as (
    select private.location_key(r.seller) key,count(*) n from reps r group by 1
  )
  select r.rep,r.seller,(select count(*)::integer from public.company_members m where m.company_id=c and m.active
    and k.n=1 and private.location_key(m.sales_rep)=k.key),
    coalesce(p.customers,0),coalesce(p.locations,'{}'),coalesce(p.territories,'{}'),
    contact.phone,contact.alternate_phone,contact.email
  from reps r join keys k on k.key=private.location_key(r.seller)
  left join portfolio p on p.rep=r.rep
  left join private.eva_sales_rep_contacts contact on (contact.company_id,contact.rep_id)=(c,r.rep)
  order by r.seller,r.rep
$$;

create function public.eva_admin_rep_details(c uuid, rep text, section text, page integer default 0)
returns jsonb language sql stable security definer set search_path='' set statement_timeout='2s' as $$
  with access as materialized (select c company_id where private.is_location_admin(c)
     and page between 0 and 999 and length(rep) between 1 and 30),
  clients as (
    select jsonb_build_object('customer',coalesce(nullif(x.payload->>'company_name',''),x.payload->>'name'),
      'location',x.payload->>'customer_location','territory',x.payload->>'territory') row
    from access a join eva_sync.customers x using(company_id)
    where section='customers' and x.payload->>'sales_rep_id'=rep
    order by coalesce(x.payload->>'company_name',x.payload->>'name'),x.payload->>'internal_id'
    limit 50 offset greatest(0,least(999,page))*50
  ), docs as (
    select f.route_day, f.sheet->>'id' sheet_id,f.sheet->>'name' sheet_name,f.sheet->'header' header,stop
    from access a join private.delivery_sheets f using(company_id)
    cross join lateral jsonb_array_elements(f.sheet->'rows') stop
    where section in ('routes','sheets')
      and (section='sheets' or exists (
        select from private.eva_route_dispatch d
        where (d.company_id,d.day,d.sheet_id)=(a.company_id,f.route_day,f.sheet->>'id')
      ))
      and (
        exists(select from eva_sync.invoices i where stop->>'kind'='INVOICE'
          and (i.company_id,i.internal_id,i.payload->>'document_number')=(c,stop->>'invoiceId',stop->>'document')
          and i.payload->>'sales_rep_id'=rep)
        or exists(select from eva_sync.credit_memos m where stop->>'kind'='CREDIT'
          and (m.company_id,m.internal_id,m.payload->>'document_number')=(c,stop->>'invoiceId',stop->>'document')
          and m.payload->>'sales_rep_id'=rep)
        or exists(select from eva_sync.customers x where x.company_id=c
          and x.payload->>'internal_id'=private.eva_delivery_document_customer(c,stop) and x.payload->>'sales_rep_id'=rep)
      )
  ), sheets as (
    select jsonb_build_object('day',d.route_day,'route',d.header->>'route','driver',d.header->>'driver',
      'vehicle',d.header->>'vehicle','sheet',d.sheet_name,'customer',d.stop->>'customer','document',d.stop->>'document',
      'state',coalesce((
        select r.outcome from public.driver_delivery_results r
        where (r.company_id,r.delivery_day,r.sheet_id,r.row_key,r.invoice)=(c,d.route_day,d.sheet_id,d.stop->>'key',d.stop->>'document')
        order by r.updated_at desc limit 1
      ),'pending')) row
    from docs d order by d.route_day desc,d.sheet_id,d.stop->>'key'
    limit 50 offset greatest(0,least(999,page))*50
  )
  select coalesce((select jsonb_agg(row) from (select row from clients union all select row from sheets) data),'[]'::jsonb)
$$;
revoke all on function public.eva_admin_rep_catalog(uuid),public.eva_admin_rep_details(uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.eva_admin_rep_catalog(uuid),public.eva_admin_rep_details(uuid,text,text,integer) to authenticated;

notify pgrst, 'reload schema';
commit;
