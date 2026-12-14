begin;
set local lock_timeout='2s';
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
create or replace function public.load_customer_financial_summary_pre2886(target_company uuid,target_customer text)
returns table(kind text,documents jsonb,queried_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare found_kinds text[] := '{}'; r record;
begin
 if not coalesce(private.customer_quick_financial_access(target_company,target_customer),false) then return; end if;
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
  select p.k,coalesce(jsonb_agg(jsonb_build_object('number',p.payload->>'document_number','id',p.internal_id,'cents',round(abs(p.remaining)*100)::bigint*p.sign) order by p.internal_id)
    filter(where (case when p.k='invoices' then p.remaining>0 else p.remaining<>0 end) and p.status_key not in ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad')
      and (p.k='invoices' or p.status_key in ('open','abierto','abierta'))),'[]'::jsonb) as docs,max(p.updated_at) as stamp
  from parsed p group by p.k
  having count(*) filter(where (case when p.k='invoices' then p.remaining>0 else p.remaining<>0 end) and p.status_key not in ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad') and (p.k='invoices' or p.status_key in ('open','abierto','abierta')))>0 and bool_and(p.remaining is not null and coalesce(upper(btrim(p.payload->>'currency')),'') in ('USD','US DOLLAR','US DOLLARS','USA DOLLAR','USA DOLLARS') and nullif(btrim(p.payload->>'document_number'),'') is not null)
 loop
  kind:=r.k; documents:=r.docs; queried_at:=r.stamp; found_kinds:=array_append(found_kinds,r.k); return next;
 end loop;
 if cardinality(found_kinds)<2 then
  return query select l.kind,l.documents,l.queried_at from public.load_customer_financial_summary_legacy_20261208(target_company,target_customer) l where not(l.kind=any(found_kinds));
 end if;
end $$;
drop function private.eva_synced_customer_open(uuid,text), public.eva_customer_comment_history(uuid,text), public.eva_append_customer_comment(uuid,text,text,uuid), private.eva_import_customer_note(uuid,text,text,integer,text,numeric,text),private.eva_customer_workbook_key(text);
-- Preserve comments and the audit trail when rolling back application code.
notify pgrst,'reload schema';
commit;
