-- P0: do not mutate customer master data or accounting records.
begin;
set local lock_timeout='2s';
set local statement_timeout='20s';

-- Only called inside already-authorized projections. A repeated identical row
-- belongs to the new cut if its staging payload matches the normalized row.
create or replace function private.eva_balance_observation(c uuid,k text)
returns jsonb language sql stable set search_path='' as $obs$
 with b as (
 select i.updated_at changed,i.run_id stored,p.run_id cut,p.published_at published,
   r.started_at observed,r.finished_at completed,
   (i.run_id=p.run_id or st.payload=i.payload) linked,
   private.eva_settlement_amount(i.payload->>'balance') amount,
   private.eva_settlement_amount(i.payload->>'overdue_balance') overdue,
   nullif(i.payload->>'currency','') currency
 from eva_sync.customer_balances i
 left join eva_sync.publication_pilot p on p.company_id=i.company_id and p.source='customerBalances'
 left join eva_sync.sync_runs r on r.company_id=p.company_id and r.id=p.run_id and r.source=p.source
 left join eva_sync.staging_rows st on (st.company_id,st.run_id,st.row_key)=(i.company_id,p.run_id,jsonb_build_array(i.customer_id))
 where i.company_id=c and i.customer_id=k and i.payload->>'customer_id'=k
 ), checked as (
 select b.*,coalesce(linked and completed between observed and published and
    published between now()-interval '30 minutes' and now() and amount is not null
    and not exists(select from eva_sync.payments a where a.company_id=c and a.payload->>'customer_id'=k and a.updated_at>published)
    and not exists(select from eva_sync.payment_applications a where a.company_id=c and a.payload->>'customer_id'=k and a.updated_at>published)
    and not exists(select from eva_sync.credit_memos a where a.company_id=c and a.payload->>'customer_id'=k and a.updated_at>published)
    and not exists(select from eva_sync.invoices a where a.company_id=c and a.payload->>'customer_id'=k and a.updated_at>published)
    and not exists(select from eva_sync.unapplied_payments a where a.company_id=c and a.customer_id=k and a.updated_at>published)
    and (currency is null or currency='USD')
    and not exists(select from eva_sync.sync_runs later where later.company_id=c
      and later.source='customerBalances' and later.status in ('validated','published') and later.started_at>observed),false) fresh
 from b)
 select jsonb_build_object('value',amount,'updated',changed,'observed',case when linked then observed else changed end,
   'publication',case when linked then cut else stored end,'published',case when linked then published end,
   'overdue',overdue,'currency',currency,'fresh',fresh,'source','customerBalances')
 from checked
$obs$;
revoke all on function private.eva_balance_observation(uuid,text) from public,anon,authenticated,service_role;

create or replace function private.eva_search_fields(c uuid,k text,f jsonb)
returns jsonb language sql stable set search_path='' as $fields$
 select case when exists(select from public.companies where id=c and netsuite_account='5616726')
 then (f-'Balance') || jsonb_build_object('Balance',case when (v->>'fresh')::boolean then v->'value' end,
   'evaBalanceObserved',v->'published','evaBalanceRun',v->'publication',
   'evaBalanceHistorical',case when (v->>'fresh')::boolean is not true then v->'value' end)
 else f end from (select private.eva_balance_observation(c,k) v offset 0) q
$fields$;
revoke all on function private.eva_search_fields(uuid,text,jsonb) from public,anon,authenticated,service_role;

-- A small company-scoped change token. No customer identifiers or balances.
create or replace function public.eva_financial_revision(c uuid)
returns jsonb language sql stable security definer set search_path='' as $revision$
 select jsonb_object_agg(p.source,p.published_at) || jsonb_build_object('score',
    (select checked_at from private.eva_behavior_checkpoint where company_id=c)) from eva_sync.publication_pilot p
 where p.company_id=c and (select private.company_access(c)) is not null
 and p.source in ('customerBalances','invoices','creditMemos','payments','paymentApplications',
                  'openInvoices','openCreditMemos','unappliedPayments')
$revision$;
revoke all on function public.eva_financial_revision(uuid) from public,anon;
grant execute on function public.eva_financial_revision(uuid) to authenticated;

-- Positive amounts need matching open evidence. Never infer a payment from
-- absence alone, and never turn this display check into a route permission.
create or replace function private.eva_open_matches(c uuid,k text,id text,cents numeric)
returns boolean language sql stable set search_path='' as $match$
 select exists(select from eva_sync.publication_pilot p join eva_sync.open_balance_seen s
 on (s.company_id,s.source,s.last_seen_run)=(p.company_id,p.source,p.run_id)
 where p.company_id=c and p.source=case k when 'invoice' then 'openInvoices' else 'openCreditMemos' end
 and s.internal_id=id and abs(private.eva_settlement_amount(s.amount_remaining))*100=abs(cents)
 and p.published_at between now()-interval '30 minutes' and now())
$match$;
revoke all on function private.eva_open_matches(uuid,text,text,numeric) from public,anon,authenticated,service_role;

create table if not exists private.eva_consistency_rollback(signature text primary key, prior text not null, installed text);
revoke all on private.eva_consistency_rollback from public,anon,authenticated,service_role;
alter table private.eva_consistency_rollback enable row level security;
do $patch$
declare r record; f regprocedure; d text; old text;
begin
 for r in select * from (values
 ('search_customers',$a$select c.internal_id, c.fields$a$,$b$select c.internal_id, private.eva_search_fields(target_company,c.internal_id,c.fields)$b$),
 ('filtered_customer_catalog',$a$else s.fields end$a$,$b$else private.eva_search_fields(target_company,s.internal_id,s.fields) end$b$),
 ('eva_card_observation',$a$(select jsonb_build_object('value',private.eva_settlement_amount(b.payload->>'balance'),'updated',b.updated_at)
   from eva_sync.customer_balances b where b.company_id=c and b.customer_id=k and b.payload->>'customer_id'=k)$a$,$b$private.eva_balance_observation(c,k)$b$),
 ('ev_customer_reconciliation',$a$official numeric; calculated numeric; kinds integer;
begin
 if not coalesce(private.eva_client_access(target_company,target_customer),false) then return null; end if;
 select eva_sync.ev_numeric(payload->>'balance') into official from eva_sync.customer_balances where company_id=target_company and customer_id=target_customer;
 select count(distinct s.kind),coalesce(sum((d.value->>'cents')::numeric),0)/100 into kinds,calculated from public.load_customer_financial_summary(target_company,target_customer) s left join lateral jsonb_array_elements(s.documents) d on true;
 if kinds<>3 then calculated:=null; end if;
 return jsonb_build_object('official',official,'calculated',calculated,'difference',official-calculated);
$a$,$b$obs jsonb; calculated numeric; kinds integer; payments numeric; invoices numeric; credits numeric;
begin
 if not coalesce(private.eva_client_access(target_company,target_customer),false) then return null; end if;
 obs:=private.eva_balance_observation(target_company,target_customer);
 select count(*),sum(subtotal),max(subtotal) filter(where kind='invoices'),
   -max(subtotal) filter(where kind='credits'),-max(subtotal) filter(where kind='unappliedPayments')
 into kinds,calculated,invoices,credits,payments from (
   select s.kind,case when s.documents='[]'::jsonb then 0
     when count(*)=count(d.value->>'cents') and not bool_or(coalesce((d.value->>'pending_verification')::boolean,false))
     then sum((d.value->>'cents')::numeric)/100 end subtotal
   from public.load_customer_financial_summary(target_company,target_customer) s
   left join lateral jsonb_array_elements(s.documents) d on true group by s.kind,s.documents
 ) totals;
 if kinds<>3 or invoices is null or credits is null or payments is null then calculated:=null; end if;
 return jsonb_build_object('company',target_company,'customer',target_customer,'observation',obs,
    'official',case when (obs->>'fresh')::boolean then obs->'value' end,
    'calculated',calculated,'difference',(obs->>'value')::numeric-calculated,
    'open',invoices,'credits',credits,'unapplied',payments,
    'status',case when (obs->>'fresh')::boolean is not true then 'historical'
      when calculated is null then 'incomplete' when (obs->>'value')::numeric=calculated then 'agrees' else 'pending' end);
$b$),
 ('eva_ops_search',$a$from paged a$a$,$b$from paged a cross join lateral (
    select case when a.doc->>'balance' ~ '^-?[0-9]{1,15}$' and (a.doc->>'balance')::numeric<>0
      then not private.eva_open_matches(c,a.kind,a.id,(a.doc->>'balance')::numeric)
      else false end pending offset 0) evidence$b$),
 ('eva_ops_search',$a$'balance',a.doc->'balance','status',a.doc->>'status',$a$,$b$'balance',case when evidence.pending then null else a.doc->'balance' end,
      'status',case when evidence.pending then null else a.doc->>'status' end,'balancePending',evidence.pending,$b$),
 ('eva_receivables_portfolio',$a$s.last_seen_run=capture.run_id$a$,$b$s.last_seen_run=capture.run_id
      and capture.published_at between now()-interval '30 minutes' and now()
      and private.eva_settlement_amount(s.amount_remaining)=private.eva_settlement_amount(i.payload->>'amount_remaining')$b$),
 ('load_customer_financial_summary',$a$ return query select s.kind,case when s.kind='invoices' then eva_sync.filter_document_array(target_company,'invoice',s.documents) else s.documents end,s.queried_at from public.load_customer_financial_summary_pre2886(target_company,target_customer) s;$a$,$b$ if exists(select from public.companies co where co.id=target_company and co.netsuite_account='5616726') then
   -- No legacy snapshot fallback when a paid document disappears from an open cut.
   return query
   with cuts as materialized (
     select p.source,p.published_at,p.run_id,case p.source when 'openInvoices' then 'invoices' else 'credits' end typ
     from eva_sync.publication_pilot p join eva_sync.sync_runs r on (r.company_id,r.source,r.id)=(p.company_id,p.source,p.run_id)
     where p.company_id=target_company and p.source in ('openInvoices','openCreditMemos')
       and p.published_at between now()-interval '30 minutes' and now()
       and r.status in ('validated','published') and r.expected_rows=r.received_rows
       and r.expected_rows=(p.result->>'rows')::bigint
   ), docs as (
     select 'openInvoices' src,i.internal_id,i.payload,1 sign from eva_sync.invoices i
       where i.company_id=target_company and i.payload->>'customer_id'=target_customer
     union all
     select 'openCreditMemos',i.internal_id,i.payload,-1 from eva_sync.credit_memos i
       where i.company_id=target_company and i.payload->>'customer_id'=target_customer
   ), observed as (
     select d.*,p.published_at,p.typ,private.eva_settlement_amount(s.amount_remaining) remaining,
       private.eva_settlement_amount(d.payload->>'amount_remaining') normalized
     from docs d join cuts p on p.source=d.src join eva_sync.open_balance_seen s
       on (s.company_id,s.source,s.internal_id,s.last_seen_run)=(target_company,p.source,d.internal_id,p.run_id)
     where d.sign=-1 or not eva_sync.document_excluded(target_company,'invoice',d.internal_id)
   )
   select p.typ,coalesce(jsonb_agg(jsonb_build_object('number',a.payload->>'document_number',
     'id',a.internal_id,'memo',nullif(a.payload->>'memo',''),'cents',round(abs(a.remaining)*100)::bigint*a.sign)
     order by a.internal_id) filter(where a.internal_id is not null),'[]'::jsonb),p.published_at
   from cuts p left join observed a on a.src=p.source group by p.typ,p.published_at
   having bool_and(a.internal_id is null or coalesce(a.payload->>'currency'='USD' and abs(a.remaining)=abs(a.normalized)
      and a.remaining<>0 and lower(a.payload->>'status') not in ('paid in full','fully applied','voided'),false));
 else
   return query select s.kind,case when s.kind='invoices' then eva_sync.filter_document_array(target_company,'invoice',s.documents) else s.documents end,s.queried_at from public.load_customer_financial_summary_pre2886(target_company,target_customer) s;
 end if;$b$)
 ) as v(reader,needle,replacement) loop
   select oid::regprocedure into strict f from pg_proc where pronamespace='public'::regnamespace and proname=r.reader and provolatile='s' and prosecdef;
   d:=replace(pg_get_functiondef(f),chr(13),'');
   select installed into old from private.eva_consistency_rollback where signature=f::text;
   if found and old is distinct from md5(d) then raise exception 'Drift %',f;end if;
   if strpos(d,r.replacement)>0 and old is not null then continue;end if;
   if strpos(d,r.needle)=0 then raise exception 'Unexpected contract %',f;end if;
   insert into private.eva_consistency_rollback(signature,prior) values(f::text,d) on conflict do nothing;
   execute replace(d,r.needle,r.replacement);
   update private.eva_consistency_rollback set installed=md5(replace(pg_get_functiondef(f),chr(13),'')) where signature=f::text;
 end loop;
end $patch$;
notify pgrst,'reload schema';
commit;
