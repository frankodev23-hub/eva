begin;
set local lock_timeout = '2s';
drop function public.eva_admin_capture_status(uuid), public.eva_admin_last_manual_sync(uuid), public.eva_admin_can_view_sync(uuid);
grant execute on function public.eva_capture_status(uuid), public.eva_sync_publication_status(uuid),
  public.last_eva_netsuite_sync(uuid) to authenticated;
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

drop function public.eva_admin_rep_catalog(uuid),public.eva_admin_rep_details(uuid,text,text,integer);
create or replace function public.eva_save_rep_contact(c uuid, rep text, primary_phone text, secondary_phone text, contact_email text)
returns void language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
begin
  if private.is_location_admin(c) is not true or not exists(select from eva_sync.invoices i where i.company_id=c and i.payload->>'sales_rep_id'=rep) then
    raise exception 'Vendedor fuera de tu alcance.' using errcode='42501';
  end if;
  if length(coalesce(primary_phone,''))>40 or length(coalesce(secondary_phone,''))>40 or length(coalesce(contact_email,''))>254
    or (nullif(btrim(contact_email),'') is not null and btrim(contact_email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
  then raise exception 'Revisa los datos de contacto.'; end if;
  insert into private.eva_sales_rep_contacts values(c,rep,nullif(btrim(primary_phone),''),nullif(btrim(secondary_phone),''),nullif(btrim(contact_email),''))
  on conflict(company_id,rep_id) do update set phone=excluded.phone,alternate_phone=excluded.alternate_phone,email=excluded.email;
end $$;
notify pgrst, 'reload schema';
commit;
