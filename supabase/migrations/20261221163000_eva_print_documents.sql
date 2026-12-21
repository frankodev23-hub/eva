begin;
set local lock_timeout='2s';
create table private.eva_print_prior_91 as
select pg_get_functiondef(oid) definition from pg_proc
where pronamespace in ('public'::regnamespace,'eva_demo_reads'::regnamespace)
and proname in ('eva_document_print_with_profile','eva_save_company_document_profile');
alter table private.eva_print_prior_91 enable row level security;
revoke all on private.eva_print_prior_91 from public,anon,authenticated,service_role;

-- Optional print-only supplements transcribed from an authorized original.
create table if not exists private.eva_print_credit_description (
 company_id uuid not null, doc bigint not null, line bigint not null, reference text not null,
 source_pdf text not null, description text not null, quantity numeric not null, rate numeric not null, amount numeric not null,
 primary key(company_id,doc,line)
);
alter table private.eva_print_credit_description enable row level security;
revoke all on private.eva_print_credit_description from public,anon,authenticated,service_role;
create function private.eva_print_address(f jsonb, prefix text, customer text, original text)
returns text language sql immutable set search_path='' as $addr$
 with src as (
  select coalesce(nullif(btrim(original),''),nullif(btrim(f->>(prefix||' Address')),''),
   nullif(btrim(f->>('Default '||prefix||' Address')),''),
   case when nullif(f->>(prefix||' Address 1'),'') is not null then
    concat_ws(E'\n',f->>(prefix||' Address 1'),nullif(f->>(prefix||' Address 2'),''),
       concat_ws(' ',f->>(prefix||' City'),coalesce(f->>(prefix||' State/Province'),f->>(prefix||' State')),f->>(prefix||' Zip')),
       f->>(prefix||' Country')) end) addr
 )
 select case when addr is null then null
   when customer is null or strpos(lower(addr),lower(customer))=1 or
     (original is not null and position(E'\n' in original)>0 and original !~ '^[0-9]') then addr
   else concat_ws(E'\n',customer,addr) end from src
$addr$;

-- Called only after exact document visibility and line access were granted.
create function private.eva_print_enrich(cid uuid, p jsonb)
returns jsonb language plpgsql stable set search_path='' as $fn$
declare
 d jsonb:=p->'document'; pr jsonb:=coalesce(p->'print','{}'); f jsonb; a jsonb;
 k text:=d->>'customerId'; ref text:=d->>'id'; nm text; bill text; ship text;
 rows_out jsonb; so text;
begin
 select fields into f from public.customers where company_id=cid and internal_id=k;
 select document into a from public.eva_transaction_archive where company_id=cid and kind=d->>'kind'
   and record_id=ref and document->>'customerId'=k;
 nm:=coalesce(nullif(f->>'Company Name',''),d->>'customer',f->>'Name');
 bill:=private.eva_print_address(f,'Billing',nm,coalesce(nullif(nullif(pr->>'billTo',''),nm),nullif(a->>'billTo',nm)));
 ship:=private.eva_print_address(f,'Shipping',coalesce(nullif(a->>'shipToName',''),nm),coalesce(nullif(nullif(pr->>'shipTo',''),nm),nullif(a->>'shipTo',nm)));
 if lower(f->>'Shipping Same As Billing') in ('yes','true','t') or lower(f->>'Billing Same As Shipping') in ('yes','true','t') then
  ship:=coalesce(ship,bill);
  bill:=coalesce(bill,ship);
 end if;
 pr:=pr||jsonb_strip_nulls(jsonb_build_object(
  'billTo',coalesce(bill,nm),'shipTo',ship,
  'phone',coalesce(nullif(pr->>'phone',''),a->>'customerPhone',nullif(f->>'Phone',''),f->>'Main Phone'),
  'route',coalesce(nullif(pr->>'route',''),a->>'cadTerritory',f->>'CAD Territory'),
  'subsidiary',coalesce(pr->>'subsidiary',a->>'subsidiary',case when exists(select from public.companies where id=cid and netsuite_account='5616726' and name='CAD Import Inc') then 'CAD Import Inc' end)));
 p:=jsonb_set(p,'{print}',pr);
 if d->>'kind'='credit' and ref ~ '^[0-9]{1,18}$' then
  with billed as (
   select l.line,row_number() over(order by l.line) pos from eva_compact.sales_details_line l
   where l.company_id=cid and l.doc=ref::bigint
  )
  select jsonb_agg(case when x.description is not null then r.entry || jsonb_build_object('description',x.description)
    else r.entry end order by r.pos) into rows_out
  from jsonb_array_elements(p->'lines') with ordinality r(entry,pos)
  left join billed b on b.pos=r.pos
  left join private.eva_print_credit_description x on x.company_id=cid and x.doc=ref::bigint and x.line=b.line
   and x.reference=d->>'number' and x.quantity=abs((r.entry->>'quantity')::numeric)
   and x.rate=(r.entry->>'unitPrice')::numeric and x.amount=abs((r.entry->>'amount')::numeric);
  return jsonb_set(p,'{lines}',coalesce(rows_out,p->'lines'));
 end if;
 if d->>'kind'<>'invoice' or ref !~ '^[0-9]{1,18}$' then return p; end if;
 so:=regexp_replace(btrim(pr->>'order'),'^Sales Order\s*#?\s*','','i');
 with orders as materialized (
  select h.doc,h.customer_id from eva_compact.dictionary n
  join eva_compact.sales_orders_header h on (h.company_id,h.sales_order_number)=(n.company_id,n.id)
  where n.company_id=cid and n.field='sales_order_number' and n.value=so and h.customer_id=case when k ~ '^[0-9]{1,18}$' then k::bigint end
 ), requested as materialized (
  select l.item_id,l.units,l.transaction_quantity,l.quantity_ordered,l.quantity_fulfilled,
    count(*) over(partition by l.item_id,l.units) matches
  from orders o join eva_compact.sales_orders_line l on l.company_id=cid and l.doc=o.doc
  where (select count(*) from orders)=1
 ), dispatched as materialized (
  select l.item_id,l.units,sum(l.transaction_quantity) shipped
  from orders o join eva_compact.item_fulfillments_header h on h.company_id=cid
    and h.source_transaction_id=o.doc and h.customer_id=o.customer_id and h.customer_id=case when k ~ '^[0-9]{1,18}$' then k::bigint end
  join eva_compact.dictionary s on s.company_id=cid and s.id=h.status and s.value='Shipped'
  join eva_compact.item_fulfillments_line l on l.company_id=cid and l.doc=h.doc
  group by l.item_id,l.units
 ), billed as (
  select l.*,row_number() over(order by l.line) pos,count(*) over(partition by l.item_id,l.units) matches
  from eva_compact.sales_details_line l join eva_compact.sales_details_header h using(company_id,doc)
  where l.company_id=cid and l.doc=ref::bigint and h.customer_id::text=k
 )
 select jsonb_agg(r.line||jsonb_strip_nulls(jsonb_build_object(
   'ordered',case when b.matches=1 and o.matches=1 then coalesce(o.transaction_quantity,o.quantity_ordered) end,
   'shipped',case when b.transaction_quantity=0 then 0
     when b.transaction_quantity=fm.shipped or b.transaction_quantity=o.quantity_fulfilled
       then b.transaction_quantity
     when b.matches=1 and o.matches=1 and b.transaction_quantity is null and fm.shipped=o.quantity_fulfilled then fm.shipped
     when b.transaction_quantity>0 and b.matches=1 and o.matches=1 and fm.shipped>=b.transaction_quantity and o.quantity_fulfilled>=b.transaction_quantity then b.transaction_quantity end))
   order by r.pos) into rows_out
 from jsonb_array_elements(p->'lines') with ordinality r(line,pos)
 left join billed b on b.pos=r.pos
 left join requested o on o.item_id=b.item_id and o.units=b.units and o.matches=1
 left join dispatched fm on fm.item_id=b.item_id and fm.units=b.units;
 return jsonb_set(p,'{lines}',coalesce(rows_out,p->'lines'));
end $fn$;
revoke all on function private.eva_print_address(jsonb,text,text,text),private.eva_print_enrich(uuid,jsonb) from public,anon,authenticated,service_role;

do $patch$
declare src text;
begin
 for src in select definition from private.eva_print_prior_91 loop
  if position('eva_save_company_document_profile' in src)>0 then
   if position('''printLogo''' in src)=0 then raise exception 'Unknown profile'; end if;
   execute replace(src,'''printLogo''','''printLogo'',''invoiceNotice''');
  else
   if position('then payload ||' in src)=0 then raise exception 'Unknown reader'; end if;
   execute replace(src,'then payload ||','then private.eva_print_enrich(c,payload) ||');
  end if;
 end loop;
end $patch$;

update private.eva_company_document_profiles
set fields=jsonb_build_object('legalName','CAD Import Inc','phone','(302) 628-4178',
 'invoiceNotice','ALL PRICES ARE SUBJECT TO CHANGE WITHOUT NOTICE AND ARE NOT GUARANTEED',
 'invoiceTerms',$terms$Any check with NSF will be charged $50.00.
Damaged Product: Claim must be made within a maximum of 36 hours after delivery.
If not paid by due date, a 2% finance charge will be applied.$terms$)||fields,updated_at=clock_timestamp()
where company_id=(select id from public.companies where netsuite_account='5616726' and name='CAD Import Inc');
notify pgrst,'reload schema';
commit;
