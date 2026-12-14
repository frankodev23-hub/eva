begin;
set local lock_timeout='2s';

create table private.eva_customer_notes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  customer_id text not null,
  body text not null check (length(btrim(body)) between 1 and 8000),
  origin text not null check (origin in ('eva','workbook')),
  created_at timestamptz not null default now(),
  author_id uuid,
  batch text,
  foreign key (company_id,customer_id) references public.customers(company_id,internal_id)
);
create index eva_customer_notes_customer on private.eva_customer_notes(company_id,customer_id,created_at,id);
create unique index eva_customer_notes_workbook on private.eva_customer_notes(company_id,customer_id,md5(btrim(body))) where origin='workbook';
revoke all on private.eva_customer_notes from public,anon,authenticated,service_role;

create table private.eva_customer_note_import (
  batch text not null,
  company_id uuid not null,
  customer_id text not null,
  sheet_line integer not null,
  note_id uuid,
  old_discount numeric,
  imported_discount numeric,
  applied_at timestamptz not null default clock_timestamp(),
  reverted_at timestamptz,
  primary key(batch,company_id,customer_id)
);
revoke all on private.eva_customer_note_import from public,anon,authenticated,service_role;

create function public.eva_customer_comment_history(c uuid,k text)
returns table(id uuid,body text,origin text,created_at timestamptz,author_id uuid)
language sql stable security definer set search_path='' as $$
  select n.id,n.body,n.origin,n.created_at,n.author_id
  from public.customers x join private.eva_customer_notes n on (n.company_id,n.customer_id)=(x.company_id,x.internal_id)
  where (x.company_id,x.internal_id)=(c,k) and private.can_read_customer(c,x.location_key,x.sales_rep_key)
  order by n.created_at desc,n.id
$$;

create function public.eva_append_customer_comment(c uuid,k text,comment text,request_id uuid)
returns uuid language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
begin
  if auth.uid() is null or request_id is null or not exists (
    select from public.customers x where (x.company_id,x.internal_id)=(c,k)
    and private.can_read_customer(c,x.location_key,x.sales_rep_key)
  ) then raise insufficient_privilege; end if;
  insert into private.eva_customer_notes(id,company_id,customer_id,body,origin,author_id)
    values(request_id,c,k,comment,'eva',auth.uid()) on conflict(id) do nothing;
  if not exists(select from private.eva_customer_notes n where (n.id,n.company_id,n.customer_id,n.body,n.author_id,n.origin)
    =(request_id,c,k,comment,auth.uid(),'eva')) then raise insufficient_privilege; end if;
  return request_id;
end $$;

create function private.eva_customer_workbook_key(value text)
returns text language sql immutable set search_path='' as $$
  select regexp_replace(lower(btrim(value)), '[^[:alnum:]]+', '', 'g')
$$;

create function private.eva_import_customer_note(c uuid,k text,customer_name text,sheet_line integer,
  note text,discount numeric,workbook_batch text)
returns text language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare previous numeric; added uuid; changed numeric; raw_comment text;
begin
  if (nullif(btrim(note),'') is null and discount is null) or discount not between 0 and 100 then
    return 'empty_or_invalid';
  end if;
  select x.fields->>'Comments' into raw_comment from public.customers x where (x.company_id,x.internal_id)=(c,k) for update;
  if not found then return 'unmatched'; end if;
  if (select array_agg(distinct x.internal_id) from public.customers x where x.company_id=c and
    private.eva_customer_workbook_key(customer_name) in (private.eva_customer_workbook_key(x.fields->>'Name'),private.eva_customer_workbook_key(x.fields->>'Company Name'))) is distinct from array[k]
  or (select array_agg(distinct x.internal_id) from eva_sync.customers x where x.company_id=c and
    private.eva_customer_workbook_key(customer_name) in (private.eva_customer_workbook_key(x.payload->>'name'),private.eva_customer_workbook_key(x.payload->>'company_name'))) is distinct from array[k]
  then return 'review_identity'; end if;
  if exists(select from private.eva_customer_note_import a where (a.batch,a.company_id,a.customer_id)=(workbook_batch,c,k)) then return 'already_processed'; end if;
  select d.discount_percent into previous from public.customer_eva_details d where (d.company_id,d.customer_id)=(c,k) for update;
  if previous is not null and discount is not null and previous<>discount then return 'review_discount'; end if;
  if previous is null and discount is not null then
    insert into public.customer_eva_details as d(company_id,customer_id,discount_percent) values(c,k,discount)
      on conflict(company_id,customer_id) do update set discount_percent=excluded.discount_percent where d.discount_percent is null
      returning discount_percent into changed;
    if changed is null then return 'review_discount'; end if;
  end if;
  if nullif(btrim(note),'') is not null and btrim(note) is distinct from btrim(raw_comment)
    and not exists(select from private.eva_customer_notes n where (n.company_id,n.customer_id)=(c,k) and btrim(n.body)=btrim(note)) then
    insert into private.eva_customer_notes(company_id,customer_id,body,origin,batch)
      values(c,k,note,'workbook',workbook_batch) on conflict do nothing returning id into added;
  end if;
  insert into private.eva_customer_note_import(batch,company_id,customer_id,sheet_line,note_id,old_discount,imported_discount)
    values(workbook_batch,c,k,sheet_line,added,previous,changed);
  return case when added is not null and changed is not null then 'both'
    when added is not null then 'note' when changed is not null then 'discount' else 'unchanged' end;
end $$;
revoke all on function private.eva_import_customer_note(uuid,text,text,integer,text,numeric,text),private.eva_customer_workbook_key(text) from public,anon,authenticated,service_role;
revoke all on function public.eva_customer_comment_history(uuid,text),public.eva_append_customer_comment(uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.eva_customer_comment_history(uuid,text),public.eva_append_customer_comment(uuid,text,text,uuid) to authenticated;

create function private.eva_synced_customer_open(target_company uuid,target_customer text)
returns table(kind text,documents jsonb,queried_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare r record;
begin
 for r in
  with raw as (
   select 'invoices'::text as k,i.internal_id,i.payload,i.updated_at,1 as sign
   from eva_sync.invoices i where i.company_id=target_company and i.payload->>'customer_id'=target_customer
   union all
   select 'credits',c.internal_id,c.payload,c.updated_at,-1
   from eva_sync.credit_memos c where c.company_id=target_company and c.payload->>'customer_id'=target_customer
  ), parsed as (
   select *,case when btrim(payload->>'amount_remaining') ~ '^[+-]?(([0-9]+|[0-9]{1,3}(,[0-9]{3})+)(\.[0-9]+)?|\.[0-9]+)$'
     then eva_sync.ev_numeric(payload->>'amount_remaining') end as remaining,
     btrim(regexp_replace(lower(coalesce(payload->>'status','')), '^.*:', '')) as status_key
   from raw
  )
  select p.k,coalesce(jsonb_agg(jsonb_build_object('number',p.payload->>'document_number','id',p.internal_id,'memo',nullif(p.payload->>'memo',''),'cents',round(abs(p.remaining)*100)::bigint*p.sign) order by p.internal_id)
    filter(where (case when p.k='invoices' then p.remaining>0 else p.remaining<>0 end) and p.status_key not in ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad')
      and (p.k='invoices' or p.status_key in ('open','abierto','abierta'))),'[]'::jsonb) as docs,max(p.updated_at) as stamp
  from parsed p group by p.k
  having count(*) filter(where (case when p.k='invoices' then p.remaining>0 else p.remaining<>0 end) and p.status_key not in ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad') and (p.k='invoices' or p.status_key in ('open','abierto','abierta')))>0 and bool_and(p.remaining is not null and coalesce(upper(btrim(p.payload->>'currency')),'') in ('USD','US DOLLAR','US DOLLARS','USA DOLLAR','USA DOLLARS') and nullif(btrim(p.payload->>'document_number'),'') is not null)
 loop
  kind:=r.k; documents:=r.docs; queried_at:=r.stamp; return next;
 end loop;
end $$;
revoke all on function private.eva_synced_customer_open(uuid,text) from public,anon,authenticated,service_role;

create or replace function public.load_customer_financial_summary_pre2886(target_company uuid,target_customer text)
returns table(kind text,documents jsonb,queried_at timestamptz)
language sql stable security definer set search_path='' as $$
  with allowed as materialized (
    select target_company c,target_customer k where private.customer_quick_financial_access(target_company,target_customer)
  ), synced as materialized (
    select x.* from allowed a cross join lateral private.eva_synced_customer_open(a.c,a.k) x
  )
  select * from synced
  union all
  select f.* from allowed a cross join lateral public.load_customer_financial_summary_legacy_20261208(a.c,a.k) f
    where not exists(select from synced s where s.kind=f.kind)
$$;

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
    'customer_comment',nullif(customer.fields->>'Comments',''),
    'notes',coalesce((select jsonb_agg(jsonb_build_object('id',n.id,'body',n.body,'origin',n.origin,'created_at',n.created_at)
      order by n.created_at,n.id) from private.eva_customer_notes n where (n.company_id,n.customer_id)=(c,customer.internal_id)),'[]'::jsonb),
    'territory',coalesce(nullif(customer.fields->>'CAD Territory',''),balance.payload->>'territory'),
    'location',coalesce(nullif(customer.fields->>'Customer Location',''),balance.payload->>'customer_location'),
    'financial',coalesce(finances.items,'[]'::jsonb),
    'overdue_balance',eva_sync.ev_numeric(balance.payload->>'overdue_balance'),
    'seller',coalesce(rep.seller,invoice.payload->>'sales_rep',customer.fields->>'Sales Rep'),'seller_phone',coalesce(rep.phone,contact.phone),
    'seller_alternate_phone',coalesce(rep.alternate_phone,contact.alternate_phone),'seller_email',coalesce(rep.email,contact.email),
    'route_net',docs.net,'documents',docs.documents)
  from public.driver_route_day(c,d) x
  join private.delivery_sheets f on (f.company_id,f.route_day,f.sheet->>'id')=(c,d,s)
  join lateral jsonb_array_elements(f.sheet->'rows') selected on selected->>'key'=r
  left join public.customers customer on (customer.company_id,customer.internal_id)=(c,private.eva_delivery_document_customer(c,selected))
  left join public.customer_eva_details details on (details.company_id,details.customer_id)=(c,customer.internal_id)
  left join lateral (
    select jsonb_agg(jsonb_build_object('kind',entry.kind,'documents',
       case when entry.kind='invoices' then eva_sync.filter_document_array(c,'invoice',entry.documents) else entry.documents end)) items
    from (
      select distinct on (list.kind) list.kind,list.documents from (
        select 0 priority, primary_source.kind,primary_source.documents from private.eva_synced_customer_open(c,customer.internal_id) primary_source
        union all
        select 1, archived.kind, archived.documents from public.load_driver_stop_finances(c,customer.internal_id,d,s,r) archived
      ) list order by list.kind,list.priority
    ) entry
  ) finances on customer.internal_id is not null
  left join eva_sync.customer_balances balance on (balance.company_id,balance.customer_id)=(c,customer.internal_id)
  left join lateral public.eva_driver_rep_contact(c,d,s,r) rep on true
  left join eva_sync.invoices invoice on (invoice.company_id,invoice.internal_id,invoice.payload->>'document_number')=
    (c,selected->>'invoiceId',selected->>'document')
  left join private.eva_sales_rep_contacts contact on (contact.company_id,contact.rep_id)=(c,invoice.payload->>'sales_rep_id')
  cross join lateral (
    select jsonb_agg(jsonb_build_object('number',items.number,'type',items.kind,'date',items.issued,'original',items.original,
      'available',items.available,'memo',items.memo,'status',items.status) order by items.position) documents,
      case when count(*)=count(items.route_amount) then sum(items.route_amount) end net
    from (
      select distinct on (doc->>'kind',coalesce(nullif(doc->>'invoiceId',''),doc->>'key'))
        doc->>'document' number,doc->>'kind' kind,ord position,
        coalesce(direct.payload->>'transaction_date',archive.document->>'date',nullif(doc->>'date','')) issued,
        coalesce(abs(eva_sync.ev_numeric(direct.payload->>'amount')),abs(eva_sync.ev_numeric(archive.document->>'amount'))/100) original,
        coalesce(abs(eva_sync.ev_numeric(direct.payload->>'amount_remaining')),abs(eva_sync.ev_numeric(archive.document->>'balance'))/100) available,
        coalesce(nullif(direct.payload->>'memo',''),nullif(archive.document->>'comments','')) memo,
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
notify pgrst,'reload schema';
commit;
