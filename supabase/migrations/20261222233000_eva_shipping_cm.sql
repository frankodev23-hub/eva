begin;
-- Change only the billing context. Preserve sheet RLS and company, identity,
-- balance, lifecycle, currency and credit eligibility checks.
do $patch$
declare r record; ddl text; original text; n int:=0;
begin
 for r in select p.oid,p.proname from pg_proc p join pg_namespace s on s.oid=p.pronamespace
 where (s.nspname,p.proname) in (('private','eva_client_exact_rows'),('public','eva_ops_search'),
 ('private','eva_check_route_additions'),('private','eva_billing_synced_invoice'),('public','read_eva_billing_documents'),('public','eva_validate_route_export'))
 loop
  original:=pg_get_functiondef(r.oid); ddl:=original;
  if r.proname in ('eva_client_exact_rows','eva_ops_search') then
    ddl:=replace(ddl,'(p.billing and x.location_key=any(p.locations))','p.billing');
    ddl:=replace(ddl,$a$and private.eva_archive_document_access(c,a.doc||jsonb_build_object('customerId',a.customer_id,'location',a.location),a.kind)$a$,
      $a$and not eva_sync.document_excluded(c,a.kind,a.id)$a$);
    ddl:=replace(ddl,$a$and (a.kind='credit' or lower(btrim(coalesce(nullif(a.doc->>'territory',''),a.fields->>'CAD Territory','')))<>'empleado')$a$,'');
    if strpos(ddl,'a.can_route and a.scope=''billing''')=0 or strpos(ddl,'(p.manager or p.billing) as can_route')=0
      or strpos(ddl,'private.eva_archive_document_access(c,a.doc')>0 or strpos(ddl,'<>''empleado''')>0 then
      raise exception 'Unexpected billing check in %',r.proname;
    end if;
  elsif r.proname='eva_check_route_additions' then
    ddl:=replace(ddl,'private.eva_exact_document_rows(new.company_id','private.eva_client_exact_rows(new.company_id');
  elsif r.proname='eva_billing_synced_invoice' then
    ddl:=replace(ddl,$a$and p.billing and (p.access_level in ('owner','admin') or x.location_key=any(p.locations))$a$,
      'and p.billing and private.eva_client_keys(c,x.location_key,x.sales_rep_key)');
  elsif r.proname='eva_validate_route_export' then
    ddl:=replace(ddl,$a$and private.eva_archive_document_access(target_company,a.document,a.kind)
      and (p.access_level in ('owner','admin') or
        coalesce(c.location_key,private.location_key(a.document->>'location')) = any(p.locations))$a$,
        'and p.billing and private.eva_client_document(target_company,a.document)');
  else
    ddl:=replace(ddl,$a$and private.eva_archive_document_access(target_company,b.doc,'invoice')$a$,'');
    ddl:=replace(ddl,'private.eva_archive_document_access(target_company,a.document,a.kind)',
      'private.eva_client_document(target_company,a.document)');
  end if;
  if ddl=original then raise exception 'Unexpected definition %',r.proname; end if;
  execute ddl;
  n:=n+1;
 end loop;
 if n<>6 then raise exception 'Unexpected billing overload count %',n; end if;
end $patch$;

create function private.eva_cm_po(text) returns text language sql immutable strict parallel safe set search_path='' as $$
 select nullif(regexp_replace(regexp_replace(upper(btrim($1)), '^P[.]?[[:space:]]*O[.]?[[:space:]#:-]*(?=[0-9])','','i'),'[[:space:]]','','g'),'')
$$;
revoke all on function private.eva_cm_po(text) from public;
create index eva_cm_customer_po on eva_sync.credit_memos(company_id,private.eva_cm_po(payload->>'po_check'),(payload->>'customer_id'));
alter table private.eva_cm_links add column confirmed_amount numeric, add column confirmed_date date, add column candidates integer;
create or replace function private.eva_match_pending_cm(c uuid,run uuid) returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 perform pg_advisory_xact_lock(hashtextextended('eva-credit-cm:'||c::text,0));
 with pending as materialized (
  select d.id,private.eva_cm_po(d.po) po,d.credit_date dt,d.details#>>'{submission,customerId}' cid,
    case when d.details#>>'{submission,amountCents}' ~ '^[1-9][0-9]{0,13}$' then (d.details#>>'{submission,amountCents}')::numeric/100
      when d.details#>'{submission,amountCents}' is null and count(*)=count(v.amount)
        and (not (d.details ? 'entries') or jsonb_array_length(d.details->'entries')=count(*)) then sum(abs(v.amount)) end amount
  from public.credit_drafts d
  left join lateral jsonb_array_elements(case when jsonb_typeof(d.details->'reportLines')='array' then d.details->'reportLines' end) l on true
  cross join lateral (select eva_sync.ev_numeric(case when l->>'category'='PH' then l#>>'{cells,10}' when l->>'category' in ('Mix','MIX','GNA') then l#>>'{cells,8}' end) amount) v
  where d.company_id=c and d.workflow_status='sent' and d.netsuite_document_number is null
    and not exists(select from private.eva_cm_links x where x.draft_id=d.id and x.state='confirmed')
    and nullif(btrim(d.po),'') is not null and private.eva_cm_po(d.po)=private.eva_cm_po(d.details#>>'{submission,po}')
    and d.credit_date::text=d.details#>>'{submission,date}'
    and d.details#>>'{submission,customerId}'=d.details#>>'{shops,0,internal_id}'
  group by d.id
 ), matches as materialized (
  select d.id,m.internal_id mid,m.payload->>'document_number' cm,
   exists(select from public.credit_drafts other where other.company_id=c and other.id<>d.id
     and private.eva_cm_po(other.po)=d.po and other.credit_date=d.dt and other.details#>>'{submission,customerId}'=d.cid) collision,
   d.amount>0 and d.amount=-eva_sync.ev_numeric(m.payload->>'amount')
   and coalesce(m.payload->>'status','') !~* 'void|cancel|reject|draft|pending'
   and m.payload->>'currency'='USD' and m.internal_id=m.payload->>'internal_id'
   and m.payload->>'document_number'~'^CM[0-9]+$'
   and not exists(select from public.credit_drafts other where other.company_id=c and other.id<>d.id and upper(trim(other.netsuite_document_number))=m.payload->>'document_number')
   and not exists(select from private.eva_cm_links x where x.company_id=c and (x.cm_id=m.internal_id or x.cm=m.payload->>'document_number'))
   and exists(select from eva_compact.sales_details_header h
      join eva_compact.dictionary num on (num.company_id,num.id)=(c,h.document_number)
      join eva_compact.dictionary po on (po.company_id,po.id)=(c,h.po_check)
      where h.company_id=c and h.doc=case when m.internal_id~'^[0-9]{1,18}$' then m.internal_id::bigint end
        and h.customer_id::text=d.cid and num.value=m.payload->>'document_number' and private.eva_cm_po(po.value)=d.po) ok
  from pending d join eva_sync.credit_memos m on m.company_id=c and private.eva_cm_po(m.payload->>'po_check')=d.po
    and m.payload->>'customer_id'=d.cid and private.eva_customer_history_date(m.payload->>'transaction_date')=d.dt
    and not eva_sync.document_excluded(c,'credit',m.internal_id)
 ), decisions as (
  select d.id,d.amount,d.dt,count(m.mid)::integer hits,case when count(m.mid)=0 then 'pending' when count(m.mid)>1 or bool_or(m.collision) then 'ambiguous'
    when bool_and(m.ok) then 'confirmed' else 'review' end state,min(mid) mid,min(cm) cm
  from pending d left join matches m on m.id=d.id group by d.id,d.amount,d.dt
 ), linked as (
  insert into private.eva_cm_links as old(company_id,draft_id,cm_id,cm,state,run_id,candidates,confirmed_amount,confirmed_date)
  select c,id,case when state='confirmed' then mid end,case when state='confirmed' then cm end,state,run,hits,
    case when state='confirmed' then amount end,case when state='confirmed' then dt end from decisions
  on conflict(draft_id) do update set confirmed_amount=excluded.confirmed_amount,confirmed_date=excluded.confirmed_date,
    candidates=excluded.candidates,cm_id=excluded.cm_id,cm=excluded.cm,state=excluded.state,run_id=excluded.run_id,checked_at=now()
    where old.state<>'confirmed' and (old.state,old.candidates) is distinct from (excluded.state,excluded.candidates)
  returning state
 ) select count(*) into n from linked where state='confirmed';
 return n;
end $$;
-- The corroborating export can arrive after EV - Credit Memos.
create trigger eva_retry_cm_sales after insert or update on eva_sync.publication_history
 for each row when(new.source='salesDetails') execute function private.eva_on_cm_publish();
create or replace view public.eva_linked_credits with(security_invoker=true) as
select d.id,d.company_id,d.user_id,d.po,d.credit_date,d.customer_name,d.updated_at,d.details,d.workflow_status,
 coalesce(d.netsuite_document_number,l.cm) netsuite_document_number,
 case when d.netsuite_document_number is null or d.netsuite_document_number=l.cm then l.cm_id end cm_id,l.state match_state,l.confirmed_amount,l.confirmed_date,l.candidates
from public.credit_drafts d left join private.eva_cm_links l on (l.company_id,l.draft_id)=(d.company_id,d.id);
select private.eva_match_pending_cm(co.id,(select run_id from eva_sync.publication_history p where p.company_id=co.id and source='creditMemos' order by published_at desc limit 1))
from public.companies co where co.netsuite_account='5616726';
commit;
