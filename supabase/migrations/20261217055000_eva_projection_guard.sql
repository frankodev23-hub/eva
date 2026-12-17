-- Reuse the leased preview worker. Never substitute document totals for the ledger.
begin;
set local search_path='';
set local lock_timeout='2s';
set local statement_timeout='20s';
create table if not exists private.eva_projection_incidents(
 company_id uuid not null, customer_id text not null, component text not null,
 first_seen timestamptz not null default clock_timestamp(), last_seen timestamptz not null default clock_timestamp(),
 occurrences bigint not null default 1, receipt jsonb not null, recovered_at timestamptz,
 primary key(company_id,customer_id,component)
);
create table if not exists private.eva_projection_guard_contract(
 signature text primary key, fingerprint text not null, original text
);
revoke all on private.eva_projection_incidents,private.eva_projection_guard_contract from public,anon,authenticated,service_role;
alter table private.eva_projection_incidents enable row level security;
alter table private.eva_projection_guard_contract enable row level security;
insert into private.eva_projection_guard_contract(signature,fingerprint)
select oid::regprocedure::text,md5(replace(pg_get_functiondef(oid),chr(13),''))
from pg_proc where pronamespace='public'::regnamespace and proname in
('business_dashboard','credit_month_report','read_eva_sales_reporting','search_customers',
 'filtered_customer_catalog','eva_ops_search','eva_card_observation','ev_customer_reconciliation',
 'eva_receivables_portfolio','load_customer_financial_summary')
on conflict do nothing;

create table if not exists private.eva_projection_pending(
 company_id uuid not null,customer_id text not null,queued_at timestamptz not null default clock_timestamp(),
 primary key(company_id,customer_id)
);
alter table private.eva_projection_pending enable row level security;
revoke all on private.eva_projection_pending from public,anon,authenticated,service_role;
-- Only inputs that changed since the last checkpoint, plus unresolved discrepancies.
create or replace function private.eva_projection_guard(c uuid,since_at timestamptz,stamp jsonb,done boolean)
returns void language plpgsql security definer set search_path='' as $g$
declare ids text[];
begin
 if not done then
 with changed as materialized (
  select customer_id k from eva_sync.customer_balances where company_id=c and updated_at>=since_at
   and run_id in (select run_id from eva_sync.publication_history where company_id=c and source='customerBalances' and published_at>=since_at)
  union select payload->>'customer_id' from eva_sync.invoices where company_id=c and updated_at>=since_at
   and run_id in (select run_id from eva_sync.publication_history where company_id=c and source='invoices' and published_at>=since_at)
  union select payload->>'customer_id' from eva_sync.payments where company_id=c and updated_at>=since_at
   and run_id in (select run_id from eva_sync.publication_history where company_id=c and source='payments' and published_at>=since_at)
  union select payload->>'customer_id' from eva_sync.payment_applications where company_id=c and updated_at>=since_at
   and run_id in (select run_id from eva_sync.publication_history where company_id=c and source='paymentApplications' and published_at>=since_at)
  union select payload->>'customer_id' from eva_sync.credit_memos where company_id=c and updated_at>=since_at
   and run_id in (select run_id from eva_sync.publication_history where company_id=c and source='creditMemos' and published_at>=since_at)
  union select previous_state->>'customer_id' from eva_sync.unapplied_payment_audit where company_id=c and changed_at>=since_at
  union select new_state->>'customer_id' from eva_sync.unapplied_payment_audit where company_id=c and changed_at>=since_at
  union select customer_id from private.eva_projection_incidents where company_id=c and recovered_at is null and customer_id<>'' and last_seen<clock_timestamp()-interval '5 minutes'

 )
 insert into private.eva_projection_pending(company_id,customer_id)
 select c,k from changed where k is not null on conflict do nothing;
 end if;
 if not stamp ? 'openInvoices' then return;end if;
 select array(select customer_id from private.eva_projection_pending where company_id=c order by queued_at,customer_id limit 48) into ids;
 with changed as (select unnest(ids) k), live as materialized (
  select k,private.eva_balance_observation(c,k) card,private.eva_search_fields(c,k,x.fields) search,
   eva_sync.ev_numeric(b.payload->>'balance') official,v.metrics
  from changed join public.customers x on x.company_id=c and x.internal_id=k
  left join eva_sync.customer_balances b on b.company_id=c and b.customer_id=k
  left join private.eva_behavior_cache v on v.company_id=c and v.customer_id=k
 ), checks as materialized (
  select k,t.component,t.failed from live cross join lateral (values
   ('search/card', (search->>'Balance')::numeric is distinct from
     case when (card->>'fresh')::boolean then (card->>'value')::numeric end),
   ('dashboard/card',official is distinct from (card->>'value')::numeric),
   ('score/balance',official is distinct from (metrics->>'amount')::numeric),
   ('receivables/exposure', (metrics->>'total')::numeric is distinct from
    (select sum(private.eva_settlement_amount(o.amount_remaining))
      from eva_sync.invoices i join eva_sync.open_balance_seen o using(company_id,internal_id)
      where i.company_id=c and i.payload->>'customer_id'=k and o.source='openInvoices'
       and o.last_seen_run=(stamp->>'openInvoices')::uuid and i.payload->>'currency'='USD'
       and lower(btrim(regexp_replace(coalesce(i.payload->>'status',''), '^.*:', ''))) in ('open','abierta','abierto','partially paid','parcialmente pagada')
       and private.eva_settlement_amount(o.amount_remaining)>0
       and private.eva_settlement_amount(o.amount_remaining)=private.eva_settlement_amount(i.payload->>'amount_remaining')
       and not eva_sync.document_excluded(c,'invoice',i.internal_id)))
  ) as t(component,failed)
  union all
  select '', 'contract/'||signature, fingerprint is distinct from md5(replace(pg_get_functiondef(to_regprocedure(signature)),chr(13),''))
  from private.eva_projection_guard_contract where original is null
 ), closed as (
  update private.eva_projection_incidents a set recovered_at=clock_timestamp()
  from checks q where done and not failed and a.company_id=c and a.customer_id=q.k
  and a.component=q.component and a.recovered_at is null
 )
 insert into private.eva_projection_incidents as a(company_id,customer_id,component,receipt)
 select c,k,component,stamp from checks where failed
 on conflict(company_id,customer_id,component) do update set
 last_seen=clock_timestamp(),receipt=excluded.receipt,recovered_at=null,occurrences=a.occurrences+1
 where a.receipt is distinct from excluded.receipt or a.recovered_at is not null;
 if done then delete from private.eva_projection_pending where company_id=c and customer_id=any(ids);end if;
end $g$;
revoke all on function private.eva_projection_guard(uuid,timestamptz,jsonb,boolean) from public,anon,authenticated,service_role;

-- Open-document changes may have no updated customer or payment row.
-- Enqueue only a changed financial observation, not every receipt timestamp.
create or replace function private.eva_projection_changed()
returns trigger language plpgsql security definer set search_path='' as $body$
begin
 insert into private.eva_projection_pending(company_id,customer_id)
 values(new.company_id,new.customer_id) on conflict do nothing;
 return new;
end $body$;
revoke all on function private.eva_projection_changed() from public,anon,authenticated,service_role;
do $trigger$
begin
 if not exists(select from pg_trigger where tgrelid='private.eva_behavior_cache'::regclass and tgname='eva_projection_changed') then
  create trigger eva_projection_changed after update on private.eva_behavior_cache
  for each row when (new.metrics->>'reason' is distinct from 'rotation'
   and old.metrics->>'reason' is distinct from 'rotation'
   and (new.metrics->'amount' is distinct from old.metrics->'amount'
    or new.metrics->'total' is distinct from old.metrics->'total'))
  execute function private.eva_projection_changed();
 end if;
end $trigger$;

do $install$
declare
 f regprocedure:='public.eva_score_preview_refresh(uuid,uuid)'::regprocedure;
 d text:=replace(pg_get_functiondef(f),chr(13),'');
begin
 if exists(select from private.eva_projection_guard_contract where signature=f::text and fingerprint=md5(d)) then return; end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=f)<>'db2e6c385d87e42f8eb88e0bdda15e99' then raise exception 'Worker drift'; end if;
 insert into private.eva_projection_guard_contract values(f::text,md5(d),d);
 d:=replace(d,$a$if prior.business_day=today and (not complete or prior.inputs ? 'openInvoices') then
   if prior.inputs=stamp then return 0; end if;$a$,$b$if prior.checked_at is not null then
   perform private.eva_projection_guard(c,prior.checked_at,stamp,false);
 end if;
 if prior.business_day=today and (not complete or prior.inputs ? 'openInvoices') then
   if prior.inputs=stamp and not (complete and exists(select from private.eva_projection_incidents
     where company_id=c and recovered_at is null and component in ('score/balance','receivables/exposure')
     and last_seen<clock_timestamp()-interval '5 minutes')) then
     if complete then perform private.eva_projection_guard(c,prior.checked_at,stamp,true);end if;
     return 0;
   end if;$b$);
 d:=replace(d,$a$or v.metrics->>'reason' in ('conflict','balance_pending')$a$,
 $b$or v.metrics->>'reason' in ('conflict','balance_pending')
      or (complete and (v.metrics->>'reason'='rotation' or v.metrics->>'amount' is null and b.payload->>'balance' is not null
        or private.eva_settlement_amount(v.metrics->>'amount') is distinct from private.eva_settlement_amount(b.payload->>'balance')
        or exists(select from private.eva_projection_incidents z where z.company_id=c and z.customer_id=x.internal_id
          and z.recovered_at is null and z.component in ('score/balance','receivables/exposure'))))$b$);
 d:=replace(d,' get diagnostics n=row_count;', $b$ get diagnostics n=row_count;
 if complete and prior.checked_at is not null then
   perform private.eva_projection_guard(c,prior.checked_at,stamp,true);
 end if;$b$);
 if strpos(d,'stamp,false);')=0 or strpos(d,'stamp,true);')=0 or strpos(d,'z.recovered_at')=0 then raise exception 'Missing patch';end if;
 execute d;
 update private.eva_projection_guard_contract set fingerprint=md5(replace(pg_get_functiondef(f),chr(13),'')) where signature=f::text;
end $install$;
commit;