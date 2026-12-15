begin;
set local lock_timeout='2s';

create function public.eva_document_print_detail(c uuid, reference text, context text, document_id text, kind text)
returns jsonb language sql stable security definer set search_path='' as $$
  with exact as materialized (
    select r.document doc,r.show_financial_detail allow_details,r.can_export_costs allow_costs
    from private.eva_exact_document_rows(c,reference,context) r
    where (r.id,r.kind)=(document_id,$5)
  ), compact_header as materialized (
    select h.*,n.value number,d.value issued,s.value original_status,cur.value currency_name,
      rep.value seller_name,terms.value payment_terms,po.value po_number,ord.value origin_order,loc.value warehouse
    from eva_compact.sales_details_header h
    join eva_compact.dictionary n on (n.company_id,n.id)=(c,h.document_number)
    left join eva_compact.dictionary d on (d.company_id,d.id)=(c,h.transaction_date)
    left join eva_compact.dictionary s on (s.company_id,s.id)=(c,h.status)
    left join eva_compact.dictionary cur on (cur.company_id,cur.id)=(c,h.currency)
    left join eva_compact.dictionary rep on (rep.company_id,rep.id)=(c,h.sales_rep)
    left join eva_compact.dictionary terms on (terms.company_id,terms.id)=(c,h.terms)
    left join eva_compact.dictionary po on (po.company_id,po.id)=(c,h.po_check)
    left join eva_compact.dictionary ord on (ord.company_id,ord.id)=(c,h.created_from)
    left join eva_compact.dictionary loc on (loc.company_id,loc.id)=(c,h.location)
    where h.company_id=c and h.doc=case when document_id~'^[0-9]{1,18}$' then document_id::bigint end
      and regexp_replace(private.eva_document_number(n.value),'^(INV|CM)','')=
        regexp_replace(private.eva_document_number(reference),'^(INV|CM)','')
      and (($5='invoice' and n.value ilike 'INV%') or ($5='credit' and n.value ilike 'CM%'))
  ), visible as materialized (
    select * from exact
    union all
    select jsonb_build_object('id',document_id,'kind',$5,'number',h.number,'date',h.issued,
      'customerId',h.customer_id::text,'customer',coalesce(x.fields->>'Company Name',x.fields->>'Name'),
      'status',h.original_status,'currency',h.currency_name,'seller',h.seller_name,'terms',h.payment_terms,
      'routeEligible',false),true,false
    from compact_header h
    join public.customers x on (x.company_id,x.internal_id)=(c,h.customer_id::text)
    cross join lateral private.eva_employee_permissions(c,auth.uid()) p
    where not exists(select from exact)
      and not eva_sync.document_excluded(c,$5,document_id)
      and not exists(select from eva_sync.invoices i where $5='invoice' and (i.company_id,i.internal_id)=(c,document_id))
      and not exists(select from eva_sync.credit_memos m where $5='credit' and (m.company_id,m.internal_id)=(c,document_id))
      and not exists(select from public.eva_transaction_archive a where (a.company_id,a.kind,a.record_id)=(c,$5,document_id))
      and context in ('sales','general','collections')
      and (p.access_level in ('owner','admin') or (x.location_key=any(p.locations) and
        case when context='collections' then p.collections
          when private.eva_sales_seller(c) then x.sales_rep_key=p.sales_rep_key and
            (h.seller_name is null or private.location_key(h.seller_name)=p.sales_rep_key)
          when context='general' then p.collections and not p.billing
          else false end))
  )
  select jsonb_build_object(
    'document',v.doc || jsonb_strip_nulls(jsonb_build_object('memo',nullif(i.payload->>'memo',''))),
    'lines',lines.items,'applications',apps.items,'commercialLineTotal',lines.commercial_total,
    'print',jsonb_strip_nulls(jsonb_build_object('company',company.name,'billTo',nullif(a.document->>'billTo',''),
      'po',coalesce(nullif(m.payload->>'po_check',''),nullif(a.document->>'po',''),h.po_number),'order',coalesce(i.payload->>'created_from',h.origin_order),
      'location',coalesce(h.warehouse,v.doc->>'location')))
  )
  from visible v
  join public.companies company on company.id=c
  left join compact_header h on h.customer_id::text=v.doc->>'customerId'
  left join public.eva_transaction_archive a on (a.company_id,a.kind,a.record_id,a.document->>'customerId')=(c,$5,document_id,v.doc->>'customerId')
  left join eva_sync.invoices i on $5='invoice' and (i.company_id,i.internal_id,i.payload->>'customer_id')=(c,document_id,v.doc->>'customerId')
  left join eva_sync.credit_memos m on $5='credit' and (m.company_id,m.internal_id,m.payload->>'customer_id')=(c,document_id,v.doc->>'customerId')
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'code',coalesce(nullif(item.payload->>'item_name',''),l.item_id::text),
      'item',coalesce(nullif(n.value,''),nullif(item.payload->>'display_name',''),item.payload->>'description'),
      'catalogName',nullif(item.payload->>'display_name',''),
      'quantity',l.quantity,'unit',u.value,'unitPrice',l.unit_price,'amount',l.amount)
      || case when v.allow_costs then jsonb_build_object('estimatedCost',l.estimated_cost,
        'estimatedProfit',l.estimated_gross_profit,'margin',round(100*l.estimated_gross_profit/nullif(l.amount,0),2))
        else '{}'::jsonb end order by l.line),'[]'::jsonb) items,
      case when count(*)=count(l.amount) then sum(l.amount) end commercial_total
    from eva_compact.sales_details_line l
    left join eva_compact.dictionary n on (n.company_id,n.id)=(c,l.item_name)
    left join eva_compact.dictionary u on (u.company_id,u.id)=(c,l.units)
    left join eva_sync.items item on (item.company_id,item.item_id)=(c,l.item_id::text)
    where v.allow_details and (l.company_id,l.doc)=(c,h.doc)
  ) lines
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'number',coalesce(nullif(a.payload->>'payment_number',''),p.payload->>'document_number',cm.payload->>'document_number'),
      'date',coalesce(nullif(a.payload->>'payment_date',''),p.payload->>'transaction_date',cm.payload->>'transaction_date'),
      'type',case when cm.internal_id is not null or a.payload->>'transaction_type' ~* '(credit|custcred)' or a.payload->>'payment_number' ~* '^CM[0-9]' then 'credit'
        when p.internal_id is not null or a.payload->>'transaction_type' ~* '(payment|custpymt)' then 'payment' end,
      'linkType',a.applied_link_type,'appliedTo',a.payload->>'applied_document_number',
      'method',coalesce(nullif(a.payload->>'payment_method',''),p.payload->>'payment_method'),
      'reference',coalesce(nullif(a.payload->>'po_check',''),p.payload->>'po_check',cm.payload->>'po_check'),
      'amount',round(eva_sync.ev_numeric(a.payload->>'applied_amount')*100))
      order by a.payment_id,a.applied_transaction_id,a.line_unique_key,a.applied_link_type),'[]'::jsonb) items
    from eva_sync.payment_applications a
    left join eva_sync.payments p on (p.company_id,p.internal_id,p.payload->>'customer_id')=(c,a.payment_id,v.doc->>'customerId')
    left join eva_sync.credit_memos cm on (cm.company_id,cm.internal_id,cm.payload->>'customer_id')=(c,a.payment_id,v.doc->>'customerId')
    where v.allow_details and a.company_id=c
      and (nullif(a.payload->>'customer_id','')=v.doc->>'customerId'
        or (nullif(a.payload->>'customer_id','') is null and (p.internal_id is not null or cm.internal_id is not null)))
      and (a.applied_transaction_id=document_id or ($5='credit' and a.payment_id=document_id))
      and not eva_sync.document_excluded(c,case when cm.internal_id is not null or a.payload->>'transaction_type' ~* '(credit|custcred)'
        or a.payload->>'payment_number' ~* '^CM[0-9]' then 'credit' else 'payment' end,a.payment_id)
  ) apps
$$;
revoke all on function public.eva_document_print_detail(uuid,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.eva_document_print_detail(uuid,text,text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
