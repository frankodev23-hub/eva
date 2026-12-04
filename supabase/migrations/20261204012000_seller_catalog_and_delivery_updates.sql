begin;

create function private.customer_catalog_scope(target_company uuid)
returns table(workspace text,rep text,locations text[])
language sql stable security definer set search_path='' as $$
  select private.field_workspace(target_company),private.location_key(m.sales_rep),
    array(select private.location_key(x) from unnest(array_append(m.additional_locations,m.customer_location)) x)
  from public.company_members m where m.company_id=target_company and m.user_id=auth.uid() and m.active
$$;
revoke all on function private.customer_catalog_scope(uuid) from public,anon,authenticated;


create or replace function public.filtered_customer_catalog(target_company uuid, query_text text, page_number integer,
  shared_catalog boolean, filter_location text, filter_route text, filter_seller text, filter_terms text)
returns table (internal_id text, fields jsonb)
language sql stable security definer set search_path = '' as $$
  with viewer as materialized (select * from private.customer_catalog_scope(target_company)), input as (select private.followup_name_key(left(coalesce(query_text,''),120)) as needle),
  candidates as materialized (
    select c.internal_id,c.fields,input.needle
    from public.customers c cross join input cross join viewer
    where c.company_id=target_company
      and (viewer.workspace='management' or (viewer.workspace='seller' and c.sales_rep_key=viewer.rep)
      or (viewer.workspace='other' and (shared_catalog or c.location_key=any(viewer.locations))))
      and (coalesce(filter_location,'')='' or btrim(c.fields->>'Customer Location')=filter_location)
      and (coalesce(filter_route,'')='' or btrim(c.fields->>'CAD Territory')=filter_route)
      and (coalesce(filter_seller,'')='' or btrim(c.fields->>'Sales Rep')=filter_seller)
      and (coalesce(filter_terms,'')='' or btrim(c.fields->>'Terms')=filter_terms)
      and (input.needle='' or private.catalog_index_text(c.internal_id,c.fields) like '%'||input.needle||'%'
        or (length(input.needle)>=4 and private.catalog_index_text(c.internal_id,c.fields) operator(extensions.%>) input.needle))
  ), scored as materialized (
    select c.internal_id,c.fields,case when c.needle='' then 1 else private.catalog_search_score(c.needle,c.internal_id,c.fields) end as score
    from candidates c
  )
  select s.internal_id, case when shared_catalog then jsonb_strip_nulls(jsonb_build_object(
    'Name',s.fields->'Name','Company Name',s.fields->'Company Name','CAD Territory',s.fields->'CAD Territory',
    'Customer Location',s.fields->'Customer Location','Phone',s.fields->'Phone','Terms',s.fields->'Terms','Sales Rep',s.fields->'Sales Rep'))
    else s.fields end
  from scored s where s.score>=0.40 order by s.score desc,s.internal_id
  limit 26 offset greatest(0,least(page_number,10000))*25
$$;

create or replace function public.customer_catalog_filter_options(target_company uuid, shared_catalog boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  with viewer as materialized (select * from private.customer_catalog_scope(target_company)), visible as materialized (
    select c.fields from public.customers c cross join viewer
    where c.company_id=target_company
      and (viewer.workspace='management' or (viewer.workspace='seller' and c.sales_rep_key=viewer.rep)
      or (viewer.workspace='other' and (shared_catalog or c.location_key=any(viewer.locations))))
  )
  select jsonb_build_object(
    'location', coalesce(jsonb_agg(distinct btrim(fields->>'Customer Location') order by btrim(fields->>'Customer Location'))
      filter (where nullif(btrim(fields->>'Customer Location'),'') is not null), '[]'::jsonb),
    'route', coalesce(jsonb_agg(distinct btrim(fields->>'CAD Territory') order by btrim(fields->>'CAD Territory'))
      filter (where nullif(btrim(fields->>'CAD Territory'),'') is not null), '[]'::jsonb),
    'seller', coalesce(jsonb_agg(distinct btrim(fields->>'Sales Rep') order by btrim(fields->>'Sales Rep'))
      filter (where nullif(btrim(fields->>'Sales Rep'),'') is not null), '[]'::jsonb),
    'terms', coalesce(jsonb_agg(distinct btrim(fields->>'Terms') order by btrim(fields->>'Terms'))
      filter (where nullif(btrim(fields->>'Terms'),'') is not null), '[]'::jsonb)
  ) from visible
$$;

create or replace function public.customer_dashboard_counts(target_company uuid, full_catalog boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  with viewer as materialized (select * from private.customer_catalog_scope(target_company))
  select jsonb_build_object('customers',count(*),'locations',count(distinct nullif(c.location_key,'')),
    'routes',count(distinct nullif(btrim(c.fields->>'CAD Territory'),'')),
    'withoutSeller',count(*) filter(where nullif(c.sales_rep_key,'') is null))
  from public.customers c cross join viewer where c.company_id=target_company
    and (viewer.workspace='management' or (viewer.workspace='seller' and c.sales_rep_key=viewer.rep)
      or (viewer.workspace='other' and (full_catalog or c.location_key=any(viewer.locations))))
$$;


create index if not exists customers_delivery_name on public.customers(company_id,(private.followup_name_key(fields->>'Name')));
create index if not exists customers_delivery_company_name on public.customers(company_id,(private.followup_name_key(fields->>'Company Name')));
create index if not exists eva_archive_invoice_customer_id on public.eva_transaction_archive(company_id,(document->>'customerId')) where kind='invoice';
create index if not exists driver_delivery_company_day on public.driver_delivery_results(company_id,delivery_day,sheet_id,row_key);

create function private.seller_portfolio(target_company uuid)
returns table(internal_id text,fields jsonb)
language sql stable security definer set search_path='' as $$
  with viewer as materialized (select * from private.customer_catalog_scope(target_company))
  select c.internal_id,c.fields from viewer v join public.customers c
    on c.company_id=target_company and c.sales_rep_key=v.rep
  where v.workspace='seller' and nullif(v.rep,'') is not null
$$;
revoke all on function private.seller_portfolio(uuid) from public,anon,authenticated;

create function public.seller_customer_catalog(target_company uuid,query_text text, page_number integer,
  filter_route text, filter_terms text, overdue_days integer)
returns table(internal_id text,fields jsonb,overdue_count integer,overdue_cents bigint,oldest_due text)
language sql stable security definer set search_path='' as $$
  with portfolio as materialized (
    select p.*,private.followup_name_key(left(coalesce(query_text,''),120)) as needle
    from private.seller_portfolio(target_company) p
    where (coalesce(filter_route,'')='' or btrim(p.fields->>'CAD Territory')=filter_route)
      and (coalesce(filter_terms,'')='' or btrim(p.fields->>'Terms')=filter_terms)
  ), names as materialized (
    select distinct p.internal_id,n.key from portfolio p
    cross join lateral (values(private.followup_name_key(p.fields->>'Name')),(private.followup_name_key(p.fields->>'Company Name'))) n(key)
    where nullif(n.key,'') is not null and not exists(select 1 from public.customers other
      where other.company_id=target_company and other.internal_id<>p.internal_id
      and (n.key=private.followup_name_key(other.fields->>'Name') or n.key=private.followup_name_key(other.fields->>'Company Name')))
  ), invoices as (
    select p.internal_id,a.document from portfolio p join public.eva_transaction_archive a
      on a.company_id=target_company and a.kind='invoice' and a.document->>'customerId'=p.internal_id
    union all
    select distinct n.internal_id,a.document from names n join public.eva_transaction_archive a
      on a.company_id=target_company and a.kind='invoice' and nullif(a.document->>'customerId','') is null
      and private.followup_name_key(a.document->>'customer')=n.key
  ), late as (
    select i.internal_id,count(*)::integer as n,sum((i.document->>'balance')::bigint)::bigint as cents,min(i.document->>'due') as oldest
    from invoices i where (i.document->>'balance')::bigint>0 and i.document->>'due' ~ '^\d{4}-\d{2}-\d{2}$'
      and btrim(regexp_replace(lower(coalesce(i.document->>'status','')), '^.*:', '')) not in
        ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad')
      and i.document->>'due' <= ((now() at time zone 'America/New_York')::date - greatest(1,coalesce(overdue_days,1)))::text
    group by i.internal_id
  )
  select p.internal_id,p.fields,coalesce(l.n,0),coalesce(l.cents,0),l.oldest
  from portfolio p left join late l using(internal_id)
  where (coalesce(overdue_days,0)=0 or l.n>0)
    and (p.needle='' or private.catalog_search_score(p.needle,p.internal_id,p.fields)>=0.40)
  order by private.catalog_search_score(p.needle,p.internal_id,p.fields) desc nulls last,p.internal_id
  limit 26 offset greatest(0,least(page_number,10000))*25
$$;
revoke all on function public.seller_customer_catalog(uuid,text,integer,text,text,integer) from public,anon,authenticated;
grant execute on function public.seller_customer_catalog(uuid,text,integer,text,text,integer) to authenticated;


alter table public.driver_delivery_results add column receipt bytea, add column receipt_type text, add column receipt_name text;
alter table public.driver_delivery_results drop constraint driver_delivery_results_payment_check;
alter table public.driver_delivery_results add constraint driver_delivery_results_payment_check
  check(payment in ('pending','unpaid','cash','check','transfer','invoice','other'));

revoke execute on function public.save_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean) from authenticated;

create function public.record_driver_delivery(target_company uuid,target_day date,target_sheet text,target_row text,
  outcome text,payment text,amount numeric,notes text,notify_seller boolean,notify_collections boolean,
  attachment text,attachment_type text,attachment_name text)
returns integer language plpgsql security definer set search_path='' as $$
declare customer text; note_id uuid; body text; sent integer := 0; content bytea; prior record;
begin
  if target_day is distinct from (now() at time zone 'America/New_York')::date then
    raise exception 'Solo puedes registrar las entregas de hoy.';
  end if;
  if attachment is not null then
    if length(attachment)>1398104 or attachment_type not in ('image/jpeg','image/png','application/pdf')
      or attachment_type is null or nullif(btrim(attachment_name),'') is null or length(attachment_name)>255
      or payment in ('pending','unpaid') then raise exception 'Comprobante inválido. Adjunta JPG, PNG o PDF de hasta 1 MB para un pago.'; end if;
    content:=decode(attachment,'base64');
    if octet_length(content)>1048576 or
      (case attachment_type when 'image/jpeg' then substring(content from 1 for 3)<>decode('ffd8ff','hex')
        when 'image/png' then substring(content from 1 for 8)<>decode('89504e470d0a1a0a','hex')
        else substring(content from 1 for 5)<>decode('255044462d','hex') end)
      then raise exception 'El contenido del comprobante no coincide con su formato.'; end if;
  end if;
  select d.returned,d.complaint into prior from public.driver_delivery_results d
    where d.company_id=target_company and d.driver_id=auth.uid() and d.delivery_day=target_day and d.sheet_id=target_sheet and d.row_key=target_row;
  perform public.save_driver_delivery(target_company,target_day,target_sheet,target_row,outcome,payment,amount,coalesce(notes,''),
    coalesce(prior.returned,false),coalesce(prior.complaint,false));
  if content is not null or payment in ('pending','unpaid') then
    update public.driver_delivery_results d set receipt=content,
      receipt_type=case when content is not null then attachment_type end, receipt_name=case when content is not null then attachment_name end
      where d.company_id=target_company and d.driver_id=auth.uid() and d.delivery_day=target_day and d.sheet_id=target_sheet and d.row_key=target_row;
  end if;
  if notify_seller or notify_collections then
    select c.customer_id into customer from private.assigned_driver_customers(target_company,target_day) c
      where c.sheet_id=target_sheet and c.row_key=target_row;
    if customer is not null then
      select concat('Entrega ',d.invoice,' · ',case d.outcome when 'delivered' then 'Entregada' when 'partial' then 'Parcial' else 'No entregada' end,
        case when nullif(btrim(d.notes),'') is not null then ' · '||d.notes else '' end)
        into body from public.driver_delivery_results d
        where d.company_id=target_company and d.driver_id=auth.uid() and d.delivery_day=target_day and d.sheet_id=target_sheet and d.row_key=target_row;
      insert into public.customer_followups(company_id,internal_id,body,shared_notification)
        values(target_company,customer,body,true) returning id into note_id;
      insert into public.customer_notifications(followup_id,company_id,recipient_id)
        select note_id,target_company,m.user_id from public.company_members m
        join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
        join public.customers c on c.company_id=m.company_id and c.internal_id=customer
        where m.company_id=target_company and m.active and m.user_id<>auth.uid()
          and ((notify_seller and c.sales_rep_key=private.location_key(m.sales_rep)
            and exists(select 1 from public.company_roles sr where sr.company_id=m.company_id and (sr.id=m.role_id or sr.id=any(m.additional_role_ids)) and private.role_assignment(sr.name)='sales'))
          or (notify_collections and ((r.access_level in ('owner','admin')) or
            (('collections'=any(m.operational_roles) or private.followup_name_key(r.name)='cuentas por cobrar')
             and c.location_key in (select private.location_key(x) from unnest(array_append(m.additional_locations,m.customer_location)) x)))));
      get diagnostics sent = row_count;
      if sent=0 then delete from public.customer_followups where id=note_id; end if;
    end if;
  end if;
  return sent;
end
$$;

create function public.eva_delivery_detail(target_company uuid,target_day date,target_sheet text)
returns table(sheet_id text,row_key text,route text,customer text,invoice text,outcome text,payment text,
  amount numeric,notes text,receipt_name text,driver_id uuid,delivery_day date)
language sql stable security definer set search_path='' as $$
  with viewer as materialized (select private.is_location_admin(target_company) admin,private.field_workspace(target_company) workspace),
  portfolio as materialized (select p.* from viewer v cross join lateral private.seller_portfolio(target_company) p where v.workspace='seller')
  select sheet->>'id',stop->>'key',sheet#>>'{header,route}',stop->>'customer',stop->>'document',
    d.outcome,d.payment,d.amount,d.notes,d.receipt_name,d.driver_id,f.route_date
  from viewer v join public.billing_route_folders f on f.company_id=target_company and f.route_date=target_day
  cross join lateral jsonb_array_elements(f.sheets) with ordinality sheets(sheet,si)
  cross join lateral jsonb_array_elements(sheet->'rows') with ordinality stops(stop,ri)
  left join lateral (select r.* from public.driver_delivery_results r
    where r.company_id=f.company_id and r.delivery_day=f.route_date and r.sheet_id=sheet->>'id'
      and r.row_key=stop->>'key' and r.invoice=stop->>'document' order by r.updated_at desc,r.driver_id limit 1) d on true
  left join public.eva_transaction_archive a on v.workspace='seller' and a.company_id=f.company_id
    and a.kind='invoice' and a.record_id=nullif(stop->>'invoiceId','')
  where stop->>'kind'='INVOICE' and (target_sheet is null or sheet->>'id'=target_sheet)
    and (v.admin or (v.workspace='seller'
      and target_day between (now() at time zone 'America/New_York')::date-1 and (now() at time zone 'America/New_York')::date
      and exists (select 1 from portfolio p where p.internal_id=nullif(a.document->>'customerId','') or
        (nullif(a.document->>'customerId','') is null and nullif(private.followup_name_key(stop->>'customer'),'') is not null
          and private.followup_name_key(stop->>'customer') in (private.followup_name_key(p.fields->>'Name'),private.followup_name_key(p.fields->>'Company Name'))
          and not exists(select 1 from public.customers c where c.company_id=target_company and c.internal_id<>p.internal_id
            and private.followup_name_key(stop->>'customer') in (private.followup_name_key(c.fields->>'Name'),private.followup_name_key(c.fields->>'Company Name'))))))
      or (v.workspace='driver' and exists(select 1 from public.driver_delivery_stops(target_company,target_day) s
          where s.sheet_id=sheet->>'id' and s.row_key=stop->>'key')))
  order by sheets.si,stops.ri
$$;

create function public.eva_delivery_receipt(target_company uuid,target_day date,target_sheet text,target_row text)
returns table(content text,mime text,name text)
language sql stable security definer set search_path='' as $$
  select encode(r.receipt,'base64'),r.receipt_type,r.receipt_name
  from public.eva_delivery_detail(target_company,target_day,target_sheet) d
  join public.driver_delivery_results r on r.company_id=target_company and r.delivery_day=target_day
    and r.sheet_id=d.sheet_id and r.row_key=d.row_key and r.driver_id=d.driver_id
  where d.row_key=target_row and r.receipt is not null
$$;

create function public.edit_catalog_vehicle(target_company uuid,old_label text,old_territory text,new_label text,new_territory text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.is_location_admin(target_company) then raise exception 'Solo administración puede editar vehículos.'; end if;
  if nullif(btrim(new_territory),'') is null then raise exception 'Indica el territorio.'; end if;
  update public.route_catalog set label=btrim(new_label),territory=btrim(new_territory)
    where company_id=target_company and kind='vehicle' and lower(label)=lower(btrim(old_label))
      and private.location_key(territory) is not distinct from private.location_key(old_territory);
  if not found then raise exception 'Ese vehículo ya no está en el catálogo.'; end if;
end
$$;

revoke all on function public.record_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text),
  public.eva_delivery_detail(uuid,date,text),public.eva_delivery_receipt(uuid,date,text,text),
  public.edit_catalog_vehicle(uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.record_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text),
  public.eva_delivery_detail(uuid,date,text),public.eva_delivery_receipt(uuid,date,text,text),
  public.edit_catalog_vehicle(uuid,text,text,text,text) to authenticated;

commit;
