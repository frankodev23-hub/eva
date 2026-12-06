begin;

insert into public.company_roles(company_id,name,access_level)
select company.id,role.name,'employee' from public.companies company
cross join (values ('Venta'),('Vendedor')) role(name)
on conflict (company_id,lower(name)) do nothing;

create or replace function private.role_assignment(name text)
returns text language sql immutable set search_path = '' as $$
  select case
    when lower(btrim(name)) in ('venta','sales','administrador de ventas','sales manager') then 'sales_management'
    when lower(btrim(name)) in ('ventas', 'vendedor', 'vendedores', 'sales rep', 'sales representative') then 'sales'
    when lower(btrim(name)) in ('conductor', 'conductores', 'driver', 'drivers') then 'driver'
    else 'location' end
$$;

create or replace function public.create_company(company_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  company uuid;
  owner_role uuid;
  account_email text := private.verified_email();
begin
  if account_email is null then
    raise exception 'Verifica tu correo antes de crear una empresa.';
  end if;
  perform 1 from auth.users where id = auth.uid() for update;
  if exists (select 1 from public.company_members where user_id = auth.uid())
     or exists (select 1 from public.company_invitations
       where email = account_email and expires_at > now()) then
    raise exception 'Esta cuenta ya pertenece a una empresa o tiene una invitación pendiente.';
  end if;
  insert into public.companies (name) values (btrim(company_name)) returning id into company;
  insert into public.company_roles (company_id, name, access_level)
    values (company, 'Propietario', 'owner') returning id into owner_role;
  insert into public.company_roles (company_id, name, access_level)
    values (company, 'Administrador', 'admin'), (company, 'Venta', 'employee'), (company, 'Vendedor', 'employee'),
           (company, 'Cuentas por Cobrar', 'employee'), (company, 'Secretaría', 'employee'),
           (company, 'Facturación', 'employee'), (company, 'Despacho', 'employee'),
           (company, 'Conductor', 'employee');
  insert into public.company_members (company_id, user_id, email, role_id)
    values (company, auth.uid(), account_email, owner_role);
  return company;
end
$$;

create function private.field_workspace(target_company uuid)
returns text language sql stable security definer set search_path='' as $$
  select case
    when r.access_level in ('owner','admin') then 'management'
    when lower(btrim(r.name)) in ('venta','sales','administrador de ventas','sales manager') then 'management'
    when private.role_assignment(r.name)='sales' then 'seller'
    when private.role_assignment(r.name)='driver' then 'driver'
    when exists(select 1 from public.company_roles extra where extra.company_id=m.company_id
      and extra.id=any(m.additional_role_ids) and private.role_assignment(extra.name)='sales'
      and lower(btrim(extra.name)) not in ('venta','sales','administrador de ventas','sales manager')) then 'seller'
    else 'other' end
  from public.company_members m join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
  where m.company_id=target_company and m.user_id=auth.uid() and m.active
$$;
revoke all on function private.field_workspace(uuid) from public,anon,authenticated;
grant execute on function private.field_workspace(uuid) to authenticated;



create or replace function private.can_read_customer(target_company uuid, customer_location_key text, customer_sales_rep_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_members m join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
    where m.company_id=target_company and m.user_id=auth.uid() and m.active
      and (private.field_workspace(target_company)='management' or case private.field_workspace(target_company)
        when 'seller' then nullif(private.location_key(m.sales_rep),'')=customer_sales_rep_key
        when 'driver' then false
        else customer_location_key=private.location_key(m.customer_location)
          or exists(select 1 from unnest(m.additional_locations) location where private.location_key(location)=customer_location_key)
      end)
  )
$$;

create policy customer_eva_details_field_scope on public.customer_eva_details
  as restrictive for all to authenticated
  using (private.field_workspace(company_id) in ('management','other') or
    (private.field_workspace(company_id)='seller' and exists (
      select 1 from public.customers c where c.company_id=customer_eva_details.company_id
        and c.internal_id=customer_eva_details.customer_id)))
  with check (private.field_workspace(company_id) in ('management','other') or
    (private.field_workspace(company_id)='seller' and exists (
      select 1 from public.customers c where c.company_id=customer_eva_details.company_id
        and c.internal_id=customer_eva_details.customer_id)));

create or replace function private.sales_visit_access(target_company uuid, seller text, location text, write_access boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_members m join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
    where m.company_id=target_company and m.user_id=auth.uid() and m.active and (
      (r.access_level in ('owner','admin') or (not write_access and private.field_workspace(target_company)='management'))
      or (private.field_workspace(target_company)='seller' and nullif(btrim(m.sales_rep),'') is not null
          and private.followup_name_key(m.sales_rep)=private.followup_name_key(seller))
      or (not write_access and private.field_workspace(target_company)='other' and ('collections'=any(m.operational_roles) or private.followup_name_key(r.name)='cuentas por cobrar')
          and location=any(array_append(m.additional_locations,m.customer_location)))
    )
  )
$$;


drop policy sales_route_visits_read on public.sales_route_visits;
create policy sales_route_visits_read on public.sales_route_visits for select to authenticated
  using (private.sales_visit_access(company_id,seller,location,false)
    and (private.field_workspace(company_id)<>'seller' or exists (
      select 1 from public.customers c where c.company_id=sales_route_visits.company_id
        and c.internal_id=sales_route_visits.customer_id)));

alter table public.sales_route_visits add column visit_order integer not null default 2147483647;

create function public.reorder_sales_visits(target_company uuid, target_day date, ordered_ids uuid[])
returns void language plpgsql security definer set search_path='' as $$
declare expected integer;
begin
  if private.field_workspace(target_company) is distinct from 'seller' then
    raise exception 'Sin acceso para ordenar estas visitas.';
  end if;
  perform 1 from public.sales_route_visits v where v.company_id=target_company and v.visit_date=target_day
    order by v.id for update;
  select count(*) into expected from public.sales_route_visits v
  join public.customers c on c.company_id=v.company_id and c.internal_id=v.customer_id
  where v.company_id=target_company and v.visit_date=target_day and private.sales_visit_access(v.company_id,v.seller,v.location,true)
    and private.can_read_customer(c.company_id,c.location_key,c.sales_rep_key);
  if cardinality(ordered_ids) is distinct from expected or expected=0 or
    (select count(distinct id) from unnest(ordered_ids) id)<>expected then
    raise exception 'La lista de visitas cambió. Vuelve a cargar el día.';
  end if;
  update public.sales_route_visits v set visit_order=ordered.position::integer
    from unnest(ordered_ids) with ordinality ordered(id,position), public.customers c
    where v.id=ordered.id and v.company_id=target_company and v.visit_date=target_day
      and c.company_id=v.company_id and c.internal_id=v.customer_id
      and private.sales_visit_access(v.company_id,v.seller,v.location,true)
      and private.can_read_customer(c.company_id,c.location_key,c.sales_rep_key);
  get diagnostics expected = row_count;
  if expected<>cardinality(ordered_ids) then raise exception 'La lista incluye visitas ajenas o de otro día.'; end if;
end
$$;
revoke all on function public.reorder_sales_visits(uuid,date,uuid[]) from public,anon,authenticated;
grant execute on function public.reorder_sales_visits(uuid,date,uuid[]) to authenticated;


create or replace function public.customer_catalog_filter_options(target_company uuid, shared_catalog boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  with visible as materialized (
    select c.fields from public.customers c
    where c.company_id=target_company and private.company_access(target_company) is not null
      and (shared_catalog and private.field_workspace(target_company) in ('management','other') or private.can_read_customer(c.company_id,c.location_key,c.sales_rep_key))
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

create or replace function public.filtered_customer_catalog(target_company uuid, query_text text, page_number integer,
  shared_catalog boolean, filter_location text, filter_route text, filter_seller text, filter_terms text)
returns table (internal_id text, fields jsonb)
language sql stable security definer set search_path = '' as $$
  with input as (select private.followup_name_key(left(coalesce(query_text,''),120)) as needle),
  candidates as materialized (
    select c.internal_id,c.fields,input.needle
    from public.customers c cross join input
    where c.company_id=target_company and private.company_access(target_company) is not null
      and (shared_catalog and private.field_workspace(target_company) in ('management','other') or private.can_read_customer(c.company_id,c.location_key,c.sales_rep_key))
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

create or replace function private.catalog_customer_page(target_company uuid, query_text text, page_number integer, full_access boolean)
returns table (internal_id text, fields jsonb) language plpgsql stable security definer set search_path = '' as $$
declare
  needle text := private.followup_name_key(left(query_text, 120));
  result_offset integer := greatest(0, least(page_number, 10000)) * 25;
begin
  if private.company_access(target_company) is null then
    return;
  end if;

  if needle = '' then
    return query select c.internal_id, c.fields
      from public.customers c
      where c.company_id = target_company
        and (not full_access and private.field_workspace(target_company) in ('management','other') or private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key))
      order by c.internal_id limit 26 offset result_offset;
    return;
  end if;

  return query
    with candidates as materialized (
      select c.internal_id, c.fields
      from public.customers c
      where c.company_id = target_company
        and (
          private.catalog_index_text(c.internal_id, c.fields) like '%' || needle || '%'
          or (length(needle) >= 4 and private.catalog_index_text(c.internal_id, c.fields)
            operator(extensions.%>) needle)
        )
        and (not full_access and private.field_workspace(target_company) in ('management','other') or private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key))
    ), scored as materialized (
      select c.internal_id, c.fields,
        private.catalog_search_score(needle, c.internal_id, c.fields) as score
      from candidates c
    )
    select c.internal_id, c.fields from scored c
    where c.score >= 0.40
    order by c.score desc, c.internal_id limit 26 offset result_offset;
end
$$;

create or replace function public.customer_dashboard_counts(target_company uuid, full_catalog boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('customers',count(*),'locations',count(distinct nullif(c.location_key,'')),
    'routes',count(distinct nullif(btrim(c.fields->>'CAD Territory'),'')),
    'withoutSeller',count(*) filter(where nullif(c.sales_rep_key,'') is null))
  from public.customers c where c.company_id=target_company and private.company_access(target_company) is not null
    and (full_catalog and private.field_workspace(target_company) in ('management','other') or private.can_read_customer(c.company_id,c.location_key,c.sales_rep_key))
$$;

create or replace function private.eva_archive_document_access(target_company uuid, doc jsonb, document_kind text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(private.field_workspace(target_company)='management',false)
    or (document_kind='invoice' and private.field_workspace(target_company)='other' and private.sales_visit_access(target_company,doc->>'seller',doc->>'location',true))
    or (private.field_workspace(target_company) in ('seller','other') and exists (
      select 1 from public.customers c where c.company_id=target_company
        and (c.internal_id=nullif(doc->>'customerId','') or (
          nullif(doc->>'customerId','') is null and private.followup_name_key(doc->>'customer') in
            (private.followup_name_key(c.fields->>'Name'),private.followup_name_key(c.fields->>'Company Name'))
          and not exists(select 1 from public.customers duplicate where duplicate.company_id=c.company_id
            and duplicate.internal_id<>c.internal_id and private.followup_name_key(doc->>'customer') in
              (private.followup_name_key(duplicate.fields->>'Name'),private.followup_name_key(duplicate.fields->>'Company Name')))))
        and private.customer_quick_financial_access(target_company,c.internal_id)
        and (document_kind='credit' or (document_kind='invoice' and (private.billing_access(target_company)
          or private.receivables_snapshot_scope(target_company) is not null))
          or (document_kind='invoice' and private.field_workspace(target_company)='seller'))
    ))
$$;

create or replace function public.read_eva_sales_archive(target_company uuid, first_day date, last_day date)
returns table(month date,updated_at timestamptz,invoices jsonb)
language sql stable security definer set search_path='' as $$
  with archive_state as (
    select completed_at from public.eva_transaction_archive_state s
    where s.company_id=target_company
  ), documents as (
    select date_trunc('month',a.transaction_date)::date as month,
      jsonb_agg(a.document || jsonb_build_object('id',a.record_id,'seller',coalesce(a.document->>'seller',''),
        'location',coalesce(a.document->>'location','')) order by a.transaction_date,a.record_id) as invoices
    from public.eva_transaction_archive a
    where a.company_id=target_company and a.kind='invoice' and a.transaction_date between first_day and last_day
      and (a.document->>'amount') is not null and exists(select 1 from archive_state)
      and private.eva_archive_document_access(target_company,a.document,'invoice')
    group by 1
  )
  select distinct on (r.month) r.month,r.updated_at,r.invoices
  from (
    select d.month,st.completed_at as updated_at,d.invoices from documents d cross join archive_state st
    union all
    select s.month,s.updated_at,s.invoices from public.sales_invoice_months s
    where s.company_id=target_company and s.month between first_day and last_day
      and private.field_workspace(target_company)='management'
      and not exists(select 1 from documents d where d.month=s.month)
  ) r order by r.month,r.updated_at desc

$$;

create or replace function public.driver_delivery_stops(target_company uuid, target_day date)
returns table (sheet_id text, row_key text, route text, customer text, invoice text,
  outcome text, payment text, amount numeric, notes text, returned boolean, complaint boolean)
language sql stable security definer set search_path='' as $$
  select sheet->>'id', stop->>'key', sheet#>>'{header,route}', stop->>'customer', stop->>'document',
    result.outcome,result.payment,result.amount,result.notes,result.returned,result.complaint
  from public.driver_route_assignments a
  join public.company_members m on m.company_id=a.company_id and m.user_id=a.user_id and m.active
  join public.billing_route_folders f on f.company_id=a.company_id and f.route_date=target_day
  cross join lateral jsonb_array_elements(f.sheets) with ordinality sheets(sheet,sheet_order)
  cross join lateral jsonb_array_elements(sheet->'rows') with ordinality stops(stop,stop_order)
  left join public.driver_delivery_results result on result.company_id=f.company_id and result.driver_id=a.user_id
    and result.delivery_day=f.route_date and result.sheet_id=sheet->>'id' and result.row_key=stop->>'key'
  where target_day <= (now() at time zone 'America/New_York')::date and a.company_id=target_company and a.user_id=auth.uid()
    and exists(select 1 from public.company_roles r where r.company_id=m.company_id
      and (r.id=m.role_id or r.id=any(m.additional_role_ids)) and private.role_assignment(r.name)='driver')
    and sheet#>>'{header,driver}'=a.route_label and stop->>'kind'='INVOICE'
    and nullif(stop->>'key','') is not null and nullif(sheet->>'id','') is not null
  order by f.id,sheets.sheet_order,stops.stop_order
$$;


create function private.assigned_driver_customers(target_company uuid, target_day date)
returns table(sheet_id text,row_key text,customer_id text,fields jsonb)
language sql stable security definer set search_path='' as $$
  select sheet->>'id', stop->>'key', c.internal_id, c.fields
  from public.driver_route_assignments a
  join public.company_members m on m.company_id=a.company_id and m.user_id=a.user_id and m.active
  join public.billing_route_folders f on f.company_id=a.company_id
    and f.route_date<=(now() at time zone 'America/New_York')::date
    and (target_day is null or f.route_date=target_day)
  cross join lateral jsonb_array_elements(f.sheets) sheet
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
    and sheet#>>'{header,driver}'=a.route_label and stop->>'kind'='INVOICE'
    and nullif(stop->>'key','') is not null and nullif(sheet->>'id','') is not null
$$;
revoke all on function private.assigned_driver_customers(uuid,date) from public,anon,authenticated;

create function public.driver_route_day(target_company uuid, target_day date)
returns table(sheet_id text,row_key text,route text,customer text,invoice text,customer_id text,fields jsonb)
language sql stable security definer set search_path='' as $$
  select s.sheet_id,s.row_key,s.route,s.customer,s.invoice,c.customer_id,c.fields
    from public.driver_delivery_stops(target_company,target_day) with ordinality s
    left join private.assigned_driver_customers(target_company,target_day) c using(sheet_id,row_key)
    order by s.ordinality
$$;
revoke all on function public.driver_route_day(uuid,date) from public,anon,authenticated;
grant execute on function public.driver_route_day(uuid,date) to authenticated;


create or replace function private.customer_quick_financial_access(target_company uuid, target_customer text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.customers c join public.companies company on company.id=c.company_id
    where c.company_id=target_company and c.internal_id=target_customer and company.netsuite_account='5616726'
      and (private.can_read_customer(c.company_id,c.location_key,c.sales_rep_key)
        or (private.field_workspace(target_company)='driver' and exists (
          select 1 from private.assigned_driver_customers(target_company,null) a where a.customer_id=target_customer))))
$$;
create function public.read_eva_customer_documents(target_company uuid, target_customer text, document_kind text, page_number integer)
returns table(id text,document jsonb)
language sql stable security definer set search_path='' as $$
  with permitted as (
    select c.fields from public.customers c where c.company_id=target_company and c.internal_id=target_customer
      and private.field_workspace(target_company) in ('seller','management')
      and private.customer_quick_financial_access(target_company,target_customer)
  ), names as (
    select distinct private.followup_name_key(raw.name) as key from permitted p
    cross join lateral unnest(array[p.fields->>'Name',p.fields->>'Company Name']) raw(name)
    where nullif(private.followup_name_key(raw.name),'') is not null
      and not exists(select 1 from public.customers other where other.company_id=target_company
        and other.internal_id<>target_customer and private.followup_name_key(raw.name) in
        (private.followup_name_key(other.fields->>'Name'),private.followup_name_key(other.fields->>'Company Name')))
  )
  select a.record_id,a.document from public.eva_transaction_archive a
  where a.company_id=target_company and document_kind in ('invoice','credit') and a.kind=document_kind
    and exists(select 1 from permitted)
    and (a.document->>'customerId'=target_customer or
      (nullif(a.document->>'customerId','') is null and private.followup_name_key(a.document->>'customer') in(select key from names)))
  order by a.transaction_date desc,a.record_id
  limit 26 offset greatest(0,least(page_number,10000))*25
$$;
revoke all on function public.read_eva_customer_documents(uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.read_eva_customer_documents(uuid,text,text,integer) to authenticated;

commit;
