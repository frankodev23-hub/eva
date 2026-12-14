begin;
set local lock_timeout='2s';

create function private.eva_document_number(value text)
returns text language sql immutable strict set search_path='' as $$
  select upper(regexp_replace(value,'[[:space:]#-]+','','g'))
$$;
revoke all on function private.eva_document_number(text) from public,anon,authenticated,service_role;

create index eva_exact_invoice_number on eva_sync.invoices(company_id,private.eva_document_number(payload->>'document_number'));
create index eva_exact_credit_number on eva_sync.credit_memos(company_id,private.eva_document_number(payload->>'document_number'));
create index eva_exact_archive_number on public.eva_transaction_archive(company_id,kind,private.eva_document_number(document->>'number'))
  where kind in ('invoice','credit');
create index eva_exact_payment_target on eva_sync.payment_applications(company_id,applied_transaction_id);

create function private.eva_sync_document(kind text,id text,p jsonb)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',id,'kind',kind,'number',p->>'document_number','date',p->>'transaction_date',
    'customerId',nullif(btrim(p->>'customer_id'),''),'customer',p->>'customer_name','status',p->>'status',
    'currency',p->>'currency','amount',round(eva_sync.ev_numeric(p->>'amount')*100),
    'balance',round(eva_sync.ev_numeric(p->>'amount_remaining')*100),
    'seller',p->>'sales_rep','territory',p->>'territory','location',coalesce(nullif(p->>'customer_location',''),p->>'location'),
    'due',p->>'due_date','created',p->>'created_at','modified',p->>'last_modified_at','terms',p->>'terms')
$$;
revoke all on function private.eva_sync_document(text,text,jsonb) from public,anon,authenticated,service_role;

create function private.eva_exact_document_rows(c uuid, exact_reference text, lookup_context text)
returns table(id text,kind text,document jsonb,can_export_costs boolean,show_financial_detail boolean) language sql stable security definer set search_path='' as $$
  with permissions as materialized (
    select p.*, p.access_level in ('owner','admin') manager, private.eva_sales_seller(c) seller,
      case when lookup_context in ('billing','sales','collections') then lookup_context
        when p.access_level in ('owner','admin') or private.eva_sales_seller(c) then 'sales'
        when p.billing then 'billing' when p.collections then 'collections' end scope
    from private.eva_employee_permissions(c,auth.uid()) p where lookup_context in ('billing','sales','collections','general')
  ), reference as (
    select private.eva_document_number(exact_reference) value
    where length(exact_reference)<=64 and exists(select from permissions)
  ), keys as (
    select keys.kind,regexp_replace(value,'^(INV|CM)','') as bare_key
    from reference cross join (values ('invoice','INV'),('credit','CM')) keys(kind,prefix)
    where value ~ '^(INV|CM)?[0-9]{1,18}$' and (value ~ '^[0-9]' or left(value,length(prefix))=prefix)
  ), candidates as materialized (
    select i.internal_id id,k.kind,private.eva_sync_document(k.kind,i.internal_id,i.payload) doc,true synced
    from keys k join eva_sync.invoices i on k.kind='invoice' and i.company_id=c
      and private.eva_document_number(i.payload->>'document_number') in ('INV'||k.bare_key,k.bare_key)
    union all
    select i.internal_id,k.kind,private.eva_sync_document(k.kind,i.internal_id,i.payload),true
    from keys k join eva_sync.credit_memos i on k.kind='credit' and i.company_id=c
      and private.eva_document_number(i.payload->>'document_number') in ('CM'||k.bare_key,k.bare_key)
    union all
    select a.record_id,k.kind,a.document,false
    from keys k join public.eva_transaction_archive a on a.company_id=c and a.kind=k.kind
      and private.eva_document_number(a.document->>'number') in
        ((case k.kind when 'credit' then 'CM' else 'INV' end)||k.bare_key,k.bare_key)
    where (a.kind<>'invoice' or not exists(select from eva_sync.invoices i where (i.company_id,i.internal_id)=(c,a.record_id)))
      and (a.kind<>'credit' or not exists(select from eva_sync.credit_memos i where (i.company_id,i.internal_id)=(c,a.record_id)))
  ), authorized as (
    select d.*,p.manager,p.scope,x.internal_id customer_id,x.fields,
      coalesce(nullif(btrim(d.doc->>'location'),''),x.fields->>'Customer Location') location
    from candidates d cross join permissions p
    left join lateral (
      select customer.internal_id,customer.fields,customer.location_key,customer.sales_rep_key
      from public.customers customer where customer.company_id=c and
        (customer.internal_id=nullif(d.doc->>'customerId','') or (
          nullif(d.doc->>'customerId','') is null and nullif(private.followup_name_key(d.doc->>'customer'),'') is not null
          and private.followup_name_key(d.doc->>'customer') in
            (private.followup_name_key(customer.fields->>'Name'),private.followup_name_key(customer.fields->>'Company Name'))))
      order by customer.internal_id limit 2
    ) x on true
    where not eva_sync.document_excluded(c,d.kind,d.id)
      and (p.manager or (x.internal_id is not null and x.location_key=any(p.locations)
        and case p.scope when 'billing' then p.billing when 'collections' then p.collections
          when 'sales' then p.seller and x.sales_rep_key=p.sales_rep_key and
            (nullif(btrim(d.doc->>'seller'),'') is null or private.location_key(d.doc->>'seller')=p.sales_rep_key)
          else false end))
      and (nullif(d.doc->>'customerId','') is not null or not exists (
        select from public.customers other where other.company_id=c and other.internal_id<>x.internal_id
          and private.followup_name_key(d.doc->>'customer') in
            (private.followup_name_key(other.fields->>'Name'),private.followup_name_key(other.fields->>'Company Name'))
      ))
  )
  select a.id,a.kind,
    jsonb_build_object('id',a.id,'kind',a.kind,'customerId',a.customer_id,
      'number',a.doc->>'number','date',a.doc->>'date','currency',a.doc->>'currency',
      'amount',a.doc->'amount','balance',a.doc->'balance','status',a.doc->>'status',
      'due',a.doc->>'due','created',a.doc->>'created','modified',a.doc->>'modified','terms',a.doc->>'terms',
      'customer',coalesce(nullif(btrim(a.doc->>'customer'),''),nullif(a.fields->>'Company Name',''),a.fields->>'Name'),
      'seller',coalesce(nullif(btrim(a.doc->>'seller'),''),a.fields->>'Sales Rep'),
      'territory',coalesce(nullif(btrim(a.doc->>'territory'),''),a.fields->>'CAD Territory'),'location',a.location,
      'routeEligible',coalesce(a.scope='billing' and a.customer_id is not null
        and lower(btrim(a.doc->>'status'))='open'
        and private.eva_archive_document_access(c,a.doc||jsonb_build_object('customerId',a.customer_id,'location',a.location),a.kind)
        and (not a.synced or a.doc->>'currency'='USD')
        and case when a.doc->>'balance' ~ '^-?[0-9]{1,12}$' then abs((a.doc->>'balance')::bigint)>0 else false end
        and (a.kind='credit' or lower(btrim(coalesce(nullif(a.doc->>'territory',''),a.fields->>'CAD Territory','')))<>'empleado'),false)),
    a.manager and a.scope='sales',a.scope in ('sales','collections')
  from authorized a
  order by a.kind,a.id
$$;
revoke all on function private.eva_exact_document_rows(uuid,text,text) from public,anon,authenticated,service_role;

create function public.eva_find_documents(target_company uuid, exact_reference text, lookup_context text)
returns table(id text,kind text,document jsonb) language sql stable security definer set search_path='' as $$
  select r.id,r.kind,r.document from private.eva_exact_document_rows(target_company,exact_reference,lookup_context) r
$$;
revoke all on function public.eva_find_documents(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.eva_find_documents(uuid,text,text) to authenticated;

create function public.eva_exact_document_detail(target_company uuid, exact_reference text, lookup_context text,
  document_id text, document_kind text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('document',r.document,'lines',lines.items,'applications',applications.items)
  from private.eva_exact_document_rows(target_company,exact_reference,lookup_context) r
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('item',n.value,'quantity',l.quantity,'unit',u.value,
      'unitPrice',l.unit_price,'amount',l.amount) ||
      case when r.can_export_costs then jsonb_build_object('estimatedCost',l.estimated_cost,
        'estimatedProfit',l.estimated_gross_profit,
        'margin',round(100*l.estimated_gross_profit/nullif(l.amount,0),2)) else '{}'::jsonb end order by l.line),'[]'::jsonb) items
    from eva_compact.sales_details_header h join eva_compact.sales_details_line l
      on (l.company_id,l.doc)=(h.company_id,h.doc)
    left join eva_compact.dictionary n on (n.company_id,n.id)=(l.company_id,l.item_name)
    left join eva_compact.dictionary u on (u.company_id,u.id)=(l.company_id,l.units)
    where r.show_financial_detail and h.company_id=target_company and h.doc=case when r.id ~ '^[0-9]{1,18}$' then r.id::bigint end
      and h.customer_id=case when r.document->>'customerId' ~ '^[0-9]{1,18}$' then (r.document->>'customerId')::bigint end
  ) lines
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('number',p.payload->>'payment_number','date',p.payload->>'payment_date',
      'type',p.payload->>'transaction_type','linkType',p.applied_link_type,'appliedTo',p.payload->>'applied_document_number',
      'amount',round(eva_sync.ev_numeric(p.payload->>'applied_amount')*100))
      order by p.payment_id,p.applied_transaction_id,p.line_unique_key,p.applied_link_type),'[]'::jsonb) items
    from eva_sync.payment_applications p
    where r.show_financial_detail and p.company_id=target_company and p.payload->>'customer_id'=r.document->>'customerId'
      and (p.applied_transaction_id=r.id or (r.kind='credit' and p.payment_id=r.id))
      and not eva_sync.document_excluded(target_company,'payment',p.payment_id)
  ) applications
  where (r.id,r.kind)=(document_id,document_kind)
$$;
revoke all on function public.eva_exact_document_detail(uuid,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.eva_exact_document_detail(uuid,text,text,text,text) to authenticated;

create function private.eva_check_route_additions()
returns trigger language plpgsql security definer set search_path='' as $$
declare previous jsonb := '[]';
begin
  if tg_op='UPDATE' then previous:=old.sheets; end if;
  if exists(
    select from jsonb_array_elements(new.sheets) s
    cross join lateral jsonb_array_elements(coalesce(s->'rows','[]')) r
    where r->>'kind' in ('INVOICE','CREDIT')
      and not exists(select from jsonb_array_elements(previous) old_sheet
        cross join lateral jsonb_array_elements(coalesce(old_sheet->'rows','[]')) old_row
        where old_sheet->>'id'=s->>'id' and old_row->>'invoiceId'=r->>'invoiceId'
          and old_row->>'document'=r->>'document' and old_row->>'kind' in ('INVOICE','CREDIT','COBRO'))
      and not exists(select from private.eva_exact_document_rows(new.company_id,r->>'document','billing') doc
        where doc.id=r->>'invoiceId' and doc.kind=case when r->>'kind'='CREDIT' then 'credit' else 'invoice' end
          and doc.document->>'number'=r->>'document' and doc.document->>'routeEligible'='true')
  ) then raise exception 'La hoja contiene un documento nuevo sin saldo operativo o fuera de tu alcance.' using errcode='42501'; end if;
  return new;
end $$;
revoke all on function private.eva_check_route_additions() from public,anon,authenticated,service_role;
create trigger eva_check_route_additions before insert or update of sheets on public.billing_route_folders
  for each row execute function private.eva_check_route_additions();

create table private.eva_exact_document_rollback(signature text primary key, definition text not null);
revoke all on private.eva_exact_document_rollback from public,anon,authenticated,service_role;
insert into private.eva_exact_document_rollback
select signature,pg_get_functiondef(signature::regprocedure)
from unnest(array['private.eva_dispatch_scope(uuid,jsonb)','public.eva_validate_route_export(uuid,jsonb)']) signature;

-- Keep exact-search documents on the same route and export authorization paths as the inbox.
do $$
declare ddl text; anchor text;
begin
  select definition into strict ddl from private.eva_exact_document_rollback where signature='private.eva_dispatch_scope(uuid,jsonb)';
  anchor:='customer.internal_id=case';
  if strpos(ddl,anchor)=0 then raise exception 'Definición de rutas inesperada'; end if;
  ddl:=replace(ddl,anchor,'customer.internal_id=coalesce(case');
  anchor:='i.payload->>''document_number''=stop->>''document'') end';
  if strpos(ddl,anchor)=0 then raise exception 'Definición de documentos de ruta inesperada'; end if;
  execute replace(ddl,anchor,$fallback$
    i.payload->>'document_number'=stop->>'document') end,
    (select a.document->>'customerId' from public.eva_transaction_archive a
      where a.company_id=c and a.kind=case when stop->>'kind'='CREDIT' then 'credit' else 'invoice' end
        and a.record_id=stop->>'invoiceId' and a.document->>'number'=stop->>'document'
        and (a.kind<>'invoice' or not exists(select from eva_sync.invoices i where (i.company_id,i.internal_id)=(c,a.record_id)))
        and (a.kind<>'credit' or not exists(select from eva_sync.credit_memos i where (i.company_id,i.internal_id)=(c,a.record_id)))))
  $fallback$);
  select definition into strict ddl from private.eva_exact_document_rollback where signature='public.eva_validate_route_export(uuid,jsonb)';
  anchor:='union all' || chr(10) || '      select a.company_id,a.kind,a.record_id,a.document';
  ddl:=replace(ddl,chr(13),'');
  if strpos(ddl,anchor)=0 then raise exception 'Definición de exportación inesperada'; end if;
  ddl:=replace(ddl,anchor,$credits$
      union all
      select i.company_id,'credit'::text,i.internal_id,
        private.eva_sync_document('credit',i.internal_id,i.payload)
      from eva_sync.credit_memos i where r.source_kind='credit' and (i.company_id,i.internal_id)=(target_company,r.invoice_id)
        and i.payload->>'currency'='USD'
      union all
      select a.company_id,a.kind,a.record_id,a.document
  $credits$);
  anchor:='where (a.company_id,a.kind,a.record_id)=(target_company,r.source_kind,r.invoice_id)';
  if strpos(ddl,anchor)=0 then raise exception 'Identidad de exportación inesperada'; end if;
  ddl:=replace(ddl,anchor,anchor||' and (a.kind<>''credit'' or not exists(select from eva_sync.credit_memos i where (i.company_id,i.internal_id)=(target_company,r.invoice_id)))');
  anchor:=$number$r.document = regexp_replace(btrim(a.document->>'number'),'^(INV|CM)[[:space:]]*#?[[:space:]]*(?=[0-9])','','i')$number$;
  if strpos(ddl,anchor)=0 then raise exception 'Formato de exportación inesperado'; end if;
  execute replace(ddl,anchor,$number$
    regexp_replace(private.eva_document_number(r.document),'^(INV|CM)(?=[0-9])','') =
    regexp_replace(private.eva_document_number(a.document->>'number'),'^(INV|CM)(?=[0-9])','')
  $number$);
end $$;
commit;
