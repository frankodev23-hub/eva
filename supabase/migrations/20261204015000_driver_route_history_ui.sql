begin;

alter table public.customer_eva_details add column delivery_hours text not null default '' check (char_length(delivery_hours)<=600);

create function private.legacy_route_date(value text)
returns date language plpgsql stable set search_path='' as $$
declare parts text[];
begin
  if btrim(value) ~ '^\d{4}-\d{2}-\d{2}$' then return btrim(value)::date; end if;
  parts:=regexp_match(btrim(value),'^(\d{1,2})/(\d{1,2})/(\d{4})$');
  if parts is not null then return make_date(parts[3]::integer,parts[1]::integer,parts[2]::integer); end if;
  return null;
exception when datetime_field_overflow or invalid_datetime_format then return null;
end
$$;

create function private.driver_sheet_matches(target_company uuid, linked_driver text, sheet_driver text)
returns boolean language sql stable security definer set search_path='' as $$
  select linked_driver=sheet_driver or (
    private.location_key(linked_driver)=private.location_key(sheet_driver) and not exists (
      select 1 from public.driver_route_assignments other
      where other.company_id=target_company and other.route_label<>linked_driver
        and private.location_key(other.route_label)=private.location_key(sheet_driver)))
$$;
revoke all on function private.legacy_route_date(text),private.driver_sheet_matches(uuid,text,text) from public,anon,authenticated;

-- The dated folder is authoritative. Historical folders may only store the date on the sheet.
create view private.delivery_sheets as
  select f.company_id,f.id,f.name,coalesce(f.route_date,private.legacy_route_date(s.sheet#>>'{header,date}')) route_day,
    s.sheet,s.sheet_order
  from public.billing_route_folders f
  cross join lateral jsonb_array_elements(f.sheets) with ordinality s(sheet,sheet_order);
revoke all on private.delivery_sheets from public,anon,authenticated;


create or replace function public.driver_delivery_stops(target_company uuid, target_day date)
returns table (sheet_id text, row_key text, route text, customer text, invoice text,
  outcome text, payment text, amount numeric, notes text, returned boolean, complaint boolean)
language sql stable security definer set search_path='' as $$
  select sheet->>'id', stop->>'key', sheet#>>'{header,route}', stop->>'customer', stop->>'document',
    result.outcome,result.payment,result.amount,result.notes,result.returned,result.complaint
  from public.driver_route_assignments a
  join public.company_members m on m.company_id=a.company_id and m.user_id=a.user_id and m.active
  join private.delivery_sheets f on f.company_id=a.company_id and f.route_day=target_day
  cross join lateral jsonb_array_elements(sheet->'rows') with ordinality stops(stop,stop_order)
  left join public.driver_delivery_results result on result.company_id=f.company_id and result.driver_id=a.user_id
    and result.delivery_day=f.route_day and result.sheet_id=sheet->>'id' and result.row_key=stop->>'key'
  where target_day <= (now() at time zone 'America/New_York')::date and a.company_id=target_company and a.user_id=auth.uid()
    and exists(select 1 from public.company_roles r where r.company_id=m.company_id
      and (r.id=m.role_id or r.id=any(m.additional_role_ids)) and private.role_assignment(r.name)='driver')
    and private.driver_sheet_matches(a.company_id,a.route_label,sheet#>>'{header,driver}') and stop->>'kind'='INVOICE'
    and nullif(stop->>'key','') is not null and nullif(sheet->>'id','') is not null
  order by f.id,f.sheet_order,stops.stop_order
$$;

create or replace function private.assigned_driver_customers(target_company uuid, target_day date)
returns table(sheet_id text,row_key text,customer_id text,fields jsonb)
language sql stable security definer set search_path='' as $$
  select sheet->>'id', stop->>'key', c.internal_id, c.fields
  from public.driver_route_assignments a
  join public.company_members m on m.company_id=a.company_id and m.user_id=a.user_id and m.active
  join private.delivery_sheets f on f.company_id=a.company_id
    and f.route_day<=(now() at time zone 'America/New_York')::date
    and (target_day is null or f.route_day=target_day)
  cross join lateral jsonb_array_elements(sheet->'rows') stop
  join lateral (
    select min(candidate.internal_id) as internal_id from public.customers candidate
    left join public.eva_transaction_archive invoice on invoice.company_id=f.company_id and invoice.kind='invoice'
      and invoice.record_id=nullif(stop->>'invoiceId','')
    where candidate.company_id=f.company_id and (
      candidate.internal_id=nullif(invoice.document->>'customerId','') or
      (nullif(invoice.document->>'customerId','') is null and nullif(private.followup_name_key(stop->>'customer'),'') is not null
        and private.followup_name_key(stop->>'customer') in
          (private.followup_name_key(candidate.fields->>'Name'),private.followup_name_key(candidate.fields->>'Company Name'))))
    having count(*)=1
  ) matched on true
  join public.customers c on c.company_id=f.company_id and c.internal_id=matched.internal_id
  where a.company_id=target_company and a.user_id=auth.uid()
    and exists(select 1 from public.company_roles r where r.company_id=m.company_id
      and (r.id=m.role_id or r.id=any(m.additional_role_ids)) and private.role_assignment(r.name)='driver')
    and private.driver_sheet_matches(a.company_id,a.route_label,sheet#>>'{header,driver}') and stop->>'kind'='INVOICE'
    and nullif(stop->>'key','') is not null and nullif(sheet->>'id','') is not null
$$;

create or replace function private.assigned_driver_stop_customer(target_company uuid,target_day date,target_sheet text,target_row text)
returns table(sheet_id text,row_key text,customer_id text,fields jsonb)
language sql stable security definer set search_path='' as $$
  select sheet->>'id', stop->>'key', c.internal_id, c.fields
  from public.driver_route_assignments a
  join public.company_members m on m.company_id=a.company_id and m.user_id=a.user_id and m.active
  join private.delivery_sheets f on f.company_id=a.company_id
    and f.route_day<=(now() at time zone 'America/New_York')::date
    and f.route_day=target_day and f.sheet->>'id'=target_sheet
  join lateral (select stop from jsonb_array_elements(sheet->'rows') stop where stop->>'key'=target_row and stop->>'kind'='INVOICE') selected_stop on true
  join lateral (
    select min(candidate.internal_id) as internal_id from public.customers candidate
    left join public.eva_transaction_archive invoice on invoice.company_id=f.company_id and invoice.kind='invoice'
      and invoice.record_id=nullif(stop->>'invoiceId','')
    where candidate.company_id=f.company_id and (
      candidate.internal_id=nullif(invoice.document->>'customerId','') or
      (nullif(invoice.document->>'customerId','') is null and nullif(private.followup_name_key(stop->>'customer'),'') is not null
        and private.followup_name_key(stop->>'customer') in
          (private.followup_name_key(candidate.fields->>'Name'),private.followup_name_key(candidate.fields->>'Company Name'))))
    having count(*)=1
  ) matched on true
  join public.customers c on c.company_id=f.company_id and c.internal_id=matched.internal_id
  where a.company_id=target_company and a.user_id=auth.uid()
    and exists(select 1 from public.company_roles r where r.company_id=m.company_id
      and (r.id=m.role_id or r.id=any(m.additional_role_ids)) and private.role_assignment(r.name)='driver')
    and private.driver_sheet_matches(a.company_id,a.route_label,sheet#>>'{header,driver}') and stop->>'kind'='INVOICE'
    and nullif(stop->>'key','') is not null and nullif(sheet->>'id','') is not null
$$;

create or replace function public.record_driver_delivery(target_company uuid,target_day date,target_sheet text,target_row text,
  outcome text,payment text,amount numeric,notes text,notify_seller boolean,notify_collections boolean,
  attachment text,attachment_type text,attachment_name text)
returns integer language plpgsql security definer set search_path='' as $$
declare customer text; note_id uuid; body text; sent integer := 0; content bytea; prior record;
begin
  if target_day is null or target_day > (now() at time zone 'America/New_York')::date then
    raise exception 'Elige una fecha de entrega de hoy o anterior.';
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
    select c.customer_id into customer from private.assigned_driver_stop_customer(target_company,target_day,target_sheet,target_row) c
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

create or replace function public.eva_delivery_detail(target_company uuid,target_day date,target_sheet text)
returns table(sheet_id text,row_key text,route text,customer text,invoice text,outcome text,payment text,
  amount numeric,notes text,receipt_name text,driver_id uuid,delivery_day date)
language sql stable security definer set search_path='' as $$
  with viewer as materialized (select private.is_location_admin(target_company) admin,private.field_workspace(target_company) workspace),
  portfolio as materialized (select p.* from viewer v cross join lateral private.seller_portfolio(target_company) p where v.workspace='seller')
  select sheet->>'id',stop->>'key',sheet#>>'{header,route}',stop->>'customer',stop->>'document',
    d.outcome,d.payment,d.amount,d.notes,d.receipt_name,d.driver_id,f.route_day
  from viewer v join private.delivery_sheets f on f.company_id=target_company and f.route_day=target_day
  cross join lateral jsonb_array_elements(sheet->'rows') with ordinality stops(stop,ri)
  left join lateral (select r.* from public.driver_delivery_results r
    where r.company_id=f.company_id and r.delivery_day=f.route_day and r.sheet_id=sheet->>'id'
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
  order by f.sheet_order,stops.ri
$$;

create or replace function public.admin_driver_route_history(target_company uuid, first_day date, last_day date,
  driver_filter text, page_number integer)
returns table(route_day date,sheet_id text,sheet_name text,driver text,route text,vehicle text,stops integer)
language sql stable security definer set search_path='' as $$
  select f.route_day,sheet->>'id',coalesce(sheet->>'name',f.name),sheet#>>'{header,driver}',
    sheet#>>'{header,route}',sheet#>>'{header,vehicle}',
    (select count(*)::integer from jsonb_array_elements(sheet->'rows') stop where stop->>'kind'='INVOICE')
  from private.delivery_sheets f
  where private.is_location_admin(target_company) and f.company_id=target_company
    and f.route_day between first_day and last_day and last_day-first_day between 0 and 366
    and nullif(btrim(sheet#>>'{header,driver}'),'') is not null
    and (coalesce(btrim(driver_filter),'')='' or strpos(lower(sheet#>>'{header,driver}'),lower(btrim(driver_filter)))>0)
  order by f.route_day desc,f.id,f.sheet_order
  limit 51 offset greatest(0,least(page_number,10000))*50
$$;


create function public.driver_route_dates(target_company uuid, first_day date,last_day date)
returns table(route_day date)
language sql stable security definer set search_path='' as $$
  select distinct f.route_day from private.delivery_sheets f
  join public.driver_route_assignments a on a.company_id=f.company_id and a.user_id=auth.uid()
  where f.company_id=target_company and private.field_workspace(target_company)='driver'
    and f.route_day between first_day and least(last_day,(now() at time zone 'America/New_York')::date)
    and last_day-first_day between 0 and 366
    and private.driver_sheet_matches(f.company_id,a.route_label,f.sheet#>>'{header,driver}')
    and exists(select 1 from jsonb_array_elements(f.sheet->'rows') stop where stop->>'kind'='INVOICE')
  order by f.route_day desc
$$;

create function public.driver_stop_seller(target_company uuid,target_day date,target_sheet text,target_row text)
returns table(seller text,phone text)
language sql stable security definer set search_path='' as $$
  select c.fields->>'Sales Rep', (
    select case when count(distinct p.phone)=1 then min(p.phone) end
    from public.company_members m join auth.users u on u.id=m.user_id
    cross join lateral (select regexp_replace(split_part(split_part(lower(coalesce(to_jsonb(u)->'raw_user_meta_data'->>'phone','')),'ext',1),'x',1),'[^+0-9]','','g') phone) p
    where m.company_id=target_company and m.active and length(p.phone) between 7 and 16
      and private.location_key(m.sales_rep)=private.location_key(c.fields->>'Sales Rep')
      and exists(select 1 from public.company_roles r where r.company_id=m.company_id
        and (r.id=m.role_id or r.id=any(m.additional_role_ids)) and private.role_assignment(r.name)='sales')
  )
  from private.assigned_driver_stop_customer(target_company,target_day,target_sheet,target_row) c
$$;
revoke all on function public.driver_route_dates(uuid,date,date),public.driver_stop_seller(uuid,date,text,text) from public,anon,authenticated;
grant execute on function public.driver_route_dates(uuid,date,date),public.driver_stop_seller(uuid,date,text,text) to authenticated;
commit;
