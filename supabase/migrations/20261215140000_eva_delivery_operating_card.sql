begin;
set local lock_timeout='2s';

create table private.eva_delivery_operating_card_rollback(signature text primary key,definition text not null);
revoke all on private.eva_delivery_operating_card_rollback from public,anon,authenticated,service_role;
insert into private.eva_delivery_operating_card_rollback
select 'public.eva_driver_stop_card(uuid,date,text,text)',pg_get_functiondef('public.eva_driver_stop_card(uuid,date,text,text)'::regprocedure);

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

-- Reuse the published seller portfolio query and keep other sellers' rows out of its response.
do $$
declare ddl text;
begin
  ddl:=replace(pg_get_functiondef('public.eva_seller_delivery_day(uuid,date)'::regprocedure),chr(13),'');
  if strpos(ddl,'promise_due text)')=0 or strpos(ddl,'promise.details->>''due''')=0 then
    raise exception 'Definición de entregas comerciales inesperada';
  end if;
  ddl:=replace(ddl,'public.eva_seller_delivery_day(','public.eva_seller_delivery_progress(');
  ddl:=replace(ddl,'promise_due text)','promise_due text, next_stop boolean, portfolio_completed bigint, portfolio_stops bigint, related_documents jsonb)');
  ddl:=replace(ddl,'promise.details->>''due''',$progress$promise.details->>'due',
    d=(now() at time zone 'America/New_York')::date and result.outcome is null and not exists(
      select from jsonb_array_elements(f.sheet->'rows') with ordinality earlier(doc,position)
      where earlier.position<stops.ord and earlier.doc->>'kind'='INVOICE'
        and not exists(select from public.driver_delivery_results prior
          where (prior.company_id,prior.delivery_day,prior.sheet_id,prior.row_key,prior.invoice)=
            (c,d,a.sheet_id,earlier.doc->>'key',earlier.doc->>'document') and prior.outcome is not null)),
    count(*) filter(where result.outcome='delivered') over(partition by a.sheet_id),
    count(*) over(partition by a.sheet_id),
    (select jsonb_agg(jsonb_build_object('number',doc->>'document','type',doc->>'kind'))
      from jsonb_array_elements(f.sheet->'rows') doc
      where doc->>'kind' in ('INVOICE','CREDIT') and private.eva_delivery_document_customer(c,doc)=x.internal_id)$progress$);
  execute ddl;
end $$;

revoke all on function public.eva_seller_delivery_progress(uuid,date) from public,anon,authenticated,service_role;
grant execute on function public.eva_seller_delivery_progress(uuid,date) to authenticated;
commit;
