-- Isolated payment behavior, never a ledger or a confirmed snapshot.
begin;
set local lock_timeout='2s';
create table private.eva_behavior_reader_backup as
 select pg_get_functiondef('public.eva_score_read(uuid,text,text,integer,text)'::regprocedure) original;
alter table private.eva_behavior_reader_backup enable row level security;
revoke all on private.eva_behavior_reader_backup from public,anon,authenticated,service_role;
create table private.eva_behavior_cache (
 company_id uuid not null, customer_id text not null, metrics jsonb not null,
 primary key(company_id,customer_id)
);
create table private.eva_behavior_checkpoint (
 company_id uuid primary key, inputs jsonb not null, checked_at timestamptz not null, business_day date not null
);
alter table private.eva_behavior_cache enable row level security;
alter table private.eva_behavior_checkpoint enable row level security;
revoke all on private.eva_behavior_cache,private.eva_behavior_checkpoint from public,anon,authenticated,service_role;

create function private.eva_payment_policy()
returns table(version int,term text,deadline int,margin int,grace_cost int,daily_cost int,half_life int)
language sql immutable set search_path='' as $policy$

 values (4,'COD',0,6,8,3,90),(4,'NET7',7,14,8,3,90),(4,'NET15',15,20,8,3,90),
 (4,'NET21',21,29,8,3,90),(4,'NET30',30,37,8,3,90)

$policy$;
revoke all on function private.eva_payment_policy() from public,anon,authenticated,service_role;

create function private.eva_payment_inputs(c uuid) returns jsonb
language sql volatile set search_path='' as $$
 with locked as materialized (
   select p.source,p.run_id,p.published_at
   from eva_sync.publication_pilot p
   join eva_sync.sync_runs r on (r.company_id,r.source,r.id)=(p.company_id,p.source,p.run_id)
   join eva_sync.publication_history ph on (ph.company_id,ph.source,ph.run_id,ph.published_at)=
     (p.company_id,p.source,p.run_id,p.published_at)
   where p.company_id=c and p.source in ('invoices','payments','paymentApplications')
     and p.published_at between now()-interval '48 hours' and clock_timestamp()
     and r.finished_at between now()-interval '48 hours' and clock_timestamp()
     and r.status in ('validated','published') and r.expected_rows=r.received_rows
     and r.expected_rows::text=p.result->>'rows' and ph.result->>'rows'=p.result->>'rows'
     and (r.expected_rows>0 or (r.expected_rows=0 and p.source not in ('customerBalances','openInvoices')))
     and (r.stage_manifest is not null or p.source in ('openInvoices','openCreditMemos','unappliedPayments'))
   order by p.source for share of p
 )
 select jsonb_object_agg(source,run_id) from locked
 having count(*)=3 and count(distinct source)=3
   and max(published_at)-min(published_at)<=interval '10 minutes'
$$;
revoke all on function private.eva_payment_inputs(uuid) from public,anon,authenticated,service_role;

create function private.eva_behavior_batch(company uuid, affected text[], with_exposure boolean default true) returns table(customer_id text,metrics jsonb)
language sql stable set search_path='' set datestyle='ISO, MDY' set enable_nestloop=off as $batch$
with cad_company as materialized (select company id),
policy as (select * from private.eva_payment_policy()),
cutoff as (select (now() at time zone 'America/New_York')::date today),
latest as materialized (
 select o.internal_id,o.amount_remaining from eva_sync.open_balance_seen o join eva_sync.publication_pilot op
 on (op.company_id,op.source,op.run_id)=(o.company_id,o.source,o.last_seen_run)
 where with_exposure and o.source='openInvoices' and o.company_id=(select id from cad_company)
), balances as (
 select b.customer_id k,(b.run_id=bp.run_id or st.payload=b.payload) linked,
 (b.payload->>'balance')::numeric amount,(b.payload->>'current_balance')::numeric current_amount,
 (b.payload->>'overdue_balance')::numeric late
 from eva_sync.publication_pilot bp join eva_sync.customer_balances b using(company_id)
 left join eva_sync.staging_rows st on st.run_id=(select run_id from eva_sync.publication_pilot where company_id=(select id from cad_company) and source='customerBalances') and (st.company_id,st.run_id,st.row_key)=(bp.company_id,bp.run_id,jsonb_build_array(b.customer_id))
 where with_exposure and bp.company_id=(select id from cad_company) and bp.source='customerBalances'
),
inv as materialized (
 select i.internal_id id,i.payload->>'terms' terms,i.payload->>'status' status,i.payload->>'amount_remaining' rem,i.payload->>'customer_id' k,i.payload->>'document_number' number,
 i.payload->>'currency' currency,(case when btrim(i.payload->>'transaction_date') ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})$' and pg_input_is_valid(btrim(i.payload->>'transaction_date'),'date') then btrim(i.payload->>'transaction_date')::date end) issued,
 (case when btrim(i.payload->>'due_date') ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})$' and pg_input_is_valid(btrim(i.payload->>'due_date'),'date') then btrim(i.payload->>'due_date')::date end) due,(case when
    btrim((i.payload->>'amount')) ~ '^[+-]?([0-9]+(\.[0-9]{1,2})?|[0-9]{1,3}(,[0-9]{3})+(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    and replace(btrim((i.payload->>'amount')),',','') ~ '^[+-]?([0-9]{1,14}(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    then replace(btrim((i.payload->>'amount')),',','')::numeric end) original,
 lower(btrim(i.payload->>'status'))='paid in full' and (i.payload->>'amount_remaining') ~ '^\+?(0+(\.0+)?|\.0+)$' paid
 from eva_sync.invoices i where (affected is null or i.payload->>'customer_id'=any(affected)) and i.company_id=(select id from cad_company) and lower(btrim(i.payload->>'status')) in ('paid in full','open')
 and not exists(select from eva_sync.document_exclusions ex where ex.company_id=(select id from cad_company) and ex.document_type='invoice' and ex.internal_id=i.internal_id)
), days as (
 select k,issued from inv where original>0
), timeline as (
 select k,issued,lag(issued) over(partition by k order by issued) prev from days where issued<=(now() at time zone 'America/New_York')::date
), cycles as (
 select k,min(issued) first_day,max(issued) last_day,max(issued) filter(where issued>=date_trunc('month',prev::timestamp)+interval '4 months') resumed
 from timeline group by k
), activity as materialized (
 select k,greatest(coalesce(resumed,first_day),((now() at time zone 'America/New_York')::date-interval '12 months')::date) start_day,
 case when (now() at time zone 'America/New_York')::date>=date_trunc('month',last_day::timestamp)+interval '4 months' then 'inactive'
 when resumed is not null then 'reactivated' when first_day>=((now() at time zone 'America/New_York')::date-interval '3 months')::date then 'new' else 'active' end state from cycles
), docs as materialized (
 select i.*,start_day from inv i join activity using(k) where paid and currency ~ '^[A-Z]{3}$'
), applications as (
    select d.id,d.issued,d.due,d.original,a.payment_id,a.line_unique_key,
      (case when
    btrim((a.payload->>'applied_amount')) ~ '^[+-]?([0-9]+(\.[0-9]{1,2})?|[0-9]{1,3}(,[0-9]{3})+(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    and replace(btrim((a.payload->>'applied_amount')),',','') ~ '^[+-]?([0-9]{1,14}(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    then replace(btrim((a.payload->>'applied_amount')),',','')::numeric end) applied,
      (case when btrim(p.payload->>'transaction_date') ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})$' and pg_input_is_valid(btrim(p.payload->>'transaction_date'),'date') then btrim(p.payload->>'transaction_date')::date end) payment_day,
      (
        p.internal_id is not null and p.payload->>'customer_id'=d.k and a.payload->>'customer_id'=d.k
        and p.payload->>'currency'=d.currency and p.payload->>'status'='Deposited'
        and a.payload->>'applied_document_number'=d.number and a.payload->>'applied_transaction_type'='Invoice'
        and a.payload->>'transaction_type'='Payment' and a.applied_link_type='Payment' and a.payload->>'is_posting'='Yes'
        and a.payload->>'exchange_rate' ~ '^1(\.0+)?$' and nullif(a.line_unique_key,'') is not null
        and (case when btrim(a.payload->>'payment_date') ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})$' and pg_input_is_valid(btrim(a.payload->>'payment_date'),'date') then btrim(a.payload->>'payment_date')::date end)=(case when btrim(p.payload->>'transaction_date') ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})$' and pg_input_is_valid(btrim(p.payload->>'transaction_date'),'date') then btrim(p.payload->>'transaction_date')::date end)
        and not exists(select from eva_sync.document_exclusions ex where ex.company_id=(select id from cad_company) and ex.document_type='payment' and ex.internal_id=a.payment_id)
      ) is true admissible
    from docs d
    join eva_sync.payment_applications a on (a.company_id,a.applied_transaction_id)=((select id from cad_company),d.id)
    left join eva_sync.payments p on (p.company_id,p.internal_id)=((select id from cad_company),a.payment_id)
    where d.issued between ((now() at time zone 'America/New_York')::date-interval '12 months')::date and (now() at time zone 'America/New_York')::date and d.due>=d.issued and d.original>0
  )
  , settled as (select a.id,a.issued,a.due,max(a.payment_day) paid
  from applications a group by a.id,a.issued,a.due,a.original
  having bool_and((a.admissible and a.applied>0 and a.payment_day between a.issued and (now() at time zone 'America/New_York')::date) is true)
    and count(*)=count(distinct (a.payment_id,a.line_unique_key)) and sum(a.applied)=a.original


), normalized as materialized (
 select d.k,d.id,d.issued,d.due,d.original,s.paid,regexp_replace(upper(d.terms),'[.[:space:]_-]','','g') term
 from settled s join docs d using(id) where d.issued>=d.start_day
), portions as (
 select n.k,n.id,n.paid,n.issued,n.due,n.term,n.original,p.deadline,p.margin,
  sum(a.applied * greatest(0,100 -
     p.grace_cost*least(1::numeric,greatest(0,a.payment_day-n.issued-p.deadline)::numeric/(p.margin-p.deadline))
     -p.daily_cost*greatest(0,a.payment_day-n.issued-p.margin)))/n.original quality,
  sqrt(n.original)*power(0.5::numeric,((now() at time zone 'America/New_York')::date-n.paid)::numeric/p.half_life) weight
 from normalized n join policy p on p.term=n.term join applications a using(id)
 group by n.k,n.id,n.paid,n.issued,n.due,n.term,n.original,p.deadline,p.margin,p.half_life
), behavior as (
 select k,count(*) sample,round(avg(paid-issued),1) mean_days,
 round(100.0*count(*) filter(where paid-issued<=deadline)/count(*),1) punctual,
 round(100.0*count(*) filter(where paid-issued>deadline and paid-issued<=margin)/count(*),1) within_margin,
 round(100.0*count(*) filter(where paid-issued>margin)/count(*),1) outside_margin,
 round(sum(quality*weight)/sum(weight),2) proportional
 from portions group by k
), history as (
 select k,count(*) h,round(100.0*count(*) filter(where paid<=due)/count(*),2) binary_points
 from normalized group by k
), exposure as (
 select i.k,count(*) filter(where o.internal_id is not null) opened,
 count(*) filter(where o.internal_id is not null and i.issued>=a.start_day) recent,
 count(*) filter(where o.internal_id is not null and i.due<today) expired,
 sum(i.rem::numeric) filter(where o.internal_id is not null) total,
 coalesce(sum(i.rem::numeric) filter(where o.internal_id is not null and i.due<today),0) overdue,
 coalesce(sum(i.rem::numeric*(today-i.due)) filter(where o.internal_id is not null and i.due<today)
 /nullif(sum(i.rem::numeric) filter(where o.internal_id is not null and i.due<today),0),0) age,
 bool_and((o.internal_id is not null and lower(i.status)='open' and i.due>=i.issued and i.issued<=today
 and i.original>=i.rem::numeric and i.rem::numeric>0 and i.currency='USD' and o.amount_remaining=i.rem) is true) consistent
 from inv i left join activity a using(k) cross join cutoff
 left join latest o on o.internal_id=i.id
 where with_exposure and (lower(i.status)='open' or o.internal_id is not null or not i.paid) group by i.k
), summary as (
 select x.internal_id k,p.term,p.deadline,p.margin,a.state,coalesce(h.h,0) h,h.binary_points,
 b.sample,b.proportional,b.mean_days,b.punctual,b.within_margin,b.outside_margin,
 e.opened,e.expired,e.total,e.overdue,e.age,bal.amount,
 coalesce(h.h,0)+coalesce(e.recent,0) documents,
 case when a.state is null then 'no_activity' when a.state='inactive' then 'inactive'
 when coalesce(h.h,0)+coalesce(e.recent,0)<3 then 'insufficient'
 when bal.linked is not true then 'balance_pending'
 when e.opened is null and bal.amount=0 then 'zero_pending'
 when e.consistent is not true or (e.total=bal.amount and e.overdue=bal.late and e.total-e.overdue=bal.current_amount) is not true then 'conflict'
 else 'provisional' end reason,
 round(100*(1-e.overdue/nullif(e.total,0)),2)*20+round(greatest(0,100*(1-e.age/120)),2)*15 base
 from public.customers x left join activity a on a.k=x.internal_id
 left join history h on h.k=x.internal_id left join behavior b on b.k=x.internal_id
 left join exposure e on e.k=x.internal_id left join balances bal on bal.k=x.internal_id
 left join policy p on p.term=regexp_replace(upper(x.fields->>'Terms'),'[.[:space:]_-]','','g')
 where x.company_id=(select id from cad_company) and (affected is null or x.internal_id=any(affected))
), scored as (
 select *,case when reason='provisional' then case when sample>=3 then 65 else 35 end end coverage,
 case when reason='provisional' then case when sample>=3 then round((base+30*proportional)/65) else round(base/35) end end proposed,
 case when reason='provisional' and documents>=5 then case when h>=5 then round((base+30*binary_points)/65) else round(base/35) end end previous
 from summary
)

select k,to_jsonb(scored)-'k'-'base'-'previous'-'binary_points'||jsonb_build_object('method',4,'payment_score',case when sample>=3 then proportional end)
from scored
$batch$;

create function public.eva_score_preview_refresh(c uuid,h uuid) returns integer
language plpgsql security definer set search_path='' as $refresh$
declare
 prior private.eva_behavior_checkpoint%rowtype;
 stamp jsonb;
 complete boolean:=true;
 affected text[];
 today date:=(now() at time zone 'America/New_York')::date;
 n integer;
begin
 perform public.ev_stage_authorize(c);
 if private.eva_open_cert_lease(c,h) is not true or not pg_try_advisory_xact_lock(hashtextextended(c::text||':score-v2',0))
 then return 0; end if;
 if not exists(select from private.eva_201_release_gates where company_id=c and rolling_year and verified_history)
 or not exists(select from private.eva_intelligence_policies where company_id=c and model='financial' and version=3
  and rules#>>'{factors,0,0}'='timeliness' and rules#>>'{factors,1,0}'='overdue' and rules#>>'{factors,2,0}'='age'
  and rules#>>'{factors,0,2}'='30' and rules#>>'{factors,1,2}'='20' and rules#>>'{factors,2,2}'='15'
  and rules->>'minimum_documents'='3' and rules->>'minimum_coverage'='35') then return 0; end if;
 stamp:=private.eva_financial_inputs(c);
 if stamp is null or exists(
  select from eva_sync.open_balance_seen o left join eva_sync.invoices i using(company_id,internal_id)
  where o.company_id=c and o.source='openInvoices' and o.last_seen_run=(stamp->>'openInvoices')::uuid
    and (i.payload->>'customer_id' is null or lower(btrim(i.payload->>'status')) not in ('open','paid in full')
      or exists(select from eva_sync.document_exclusions ex where ex.company_id=c and ex.document_type='invoice' and ex.internal_id=o.internal_id))
 ) or (select count(*) from eva_sync.open_balance_seen where company_id=c and source='openInvoices'
  and last_seen_run=(stamp->>'openInvoices')::uuid) is distinct from (select (result->>'rows')::integer
  from eva_sync.publication_pilot where company_id=c and source='openInvoices') then
   -- A closed invoice has its own evidence. Never wait for the exposure rotation to read it.
   complete:=false;
   stamp:=private.eva_payment_inputs(c);
   if stamp is null then return 0; end if;
 end if;
 select * into prior from private.eva_behavior_checkpoint where company_id=c for update;
 if prior.business_day=today and (not complete or prior.inputs ? 'openInvoices') then
   if prior.inputs=stamp then return 0; end if;
   -- Includes every currently open account and accounts that just closed.
   -- Revisit payments by invoice as well as customer if a posting was corrected.
   with changed as (
    select payload->>'customer_id' k from eva_sync.invoices where company_id=c and updated_at>=prior.checked_at
    union select payload->>'customer_id' from eva_sync.payments where company_id=c and updated_at>=prior.checked_at
    union select payload->>'customer_id' from eva_sync.credit_memos where company_id=c and updated_at>=prior.checked_at
    union select i.payload->>'customer_id' from eva_sync.payment_applications a
     join eva_sync.invoices i on (i.company_id,i.internal_id)=(a.company_id,a.applied_transaction_id)
     left join eva_sync.payments p on (p.company_id,p.internal_id)=(a.company_id,a.payment_id)
     where a.company_id=c and (a.updated_at>=prior.checked_at or p.updated_at>=prior.checked_at)
    union select customer_id from eva_sync.document_exclusions where company_id=c
    union select i.payload->>'customer_id' from eva_sync.open_balance_seen o
     join eva_sync.invoices i using(company_id,internal_id)
     where o.company_id=c and o.source='openInvoices' and o.last_seen_run=(stamp->>'openInvoices')::uuid
    union select x.internal_id from public.customers x
     left join private.eva_behavior_cache v on (v.company_id,v.customer_id)=(c,x.internal_id)
     left join eva_sync.customer_balances b on (b.company_id,b.customer_id)=(c,x.internal_id)
     where x.company_id=c and (v.customer_id is null or v.metrics->>'opened' is not null
      or v.metrics->>'reason' in ('conflict','balance_pending') or b.updated_at>=prior.checked_at
      or v.metrics->>'term' is distinct from regexp_replace(upper(x.fields->>'Terms'),'[.[:space:]_-]','','g'))
   ) select array(select k from changed where k is not null) into affected;
 end if;
 insert into private.eva_behavior_cache as v(company_id,customer_id,metrics)
 select c,b.customer_id,case when complete then b.metrics else
   (b.metrics - array['amount','opened','expired','total','overdue','age','documents','reason','coverage','proposed'])
   ||'{"reason":"rotation"}'::jsonb end
 from private.eva_behavior_batch(c,affected,complete) b
 on conflict(company_id,customer_id) do update set metrics=excluded.metrics where v.metrics is distinct from excluded.metrics;
 get diagnostics n=row_count;
 if private.eva_open_cert_lease(c,h) is not true or stamp is distinct from (case when complete then private.eva_financial_inputs(c) else private.eva_payment_inputs(c) end)
 then raise exception 'Financial rotation changed'; end if;
 insert into private.eva_behavior_checkpoint values(c,stamp,now(),today)
 on conflict(company_id) do update set inputs=excluded.inputs,checked_at=excluded.checked_at,business_day=excluded.business_day;
 return n;
end $refresh$;
revoke all on function private.eva_behavior_batch(uuid,text[],boolean),public.eva_score_preview_refresh(uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.eva_score_preview_refresh(uuid,uuid) to authenticated;

-- Project only inside the existing scoped reader. No public access to the cache.
create function private.eva_behavior_detail(c uuid,k text) returns jsonb
language sql stable set search_path='' as $detail$
 select v.metrics||jsonb_build_object('checked_at',s.checked_at,'aligned',g.ok,'payments_current',g.payments_current)
 || case when g.ok then '{}'::jsonb else '{"proposed":null,"coverage":null,"reason":"rotation"}'::jsonb end
 from private.eva_behavior_cache v join private.eva_behavior_checkpoint s using(company_id)
 cross join lateral (
   select count(*)=8 ok, count(*) filter(where p.source in ('payments','paymentApplications','invoices'))=3 payments_current
   from eva_sync.publication_pilot p where p.company_id=c and s.inputs->>p.source=p.run_id::text
    and p.published_at between now()-interval '48 hours' and now()
    and s.business_day=(now() at time zone 'America/New_York')::date
    and s.checked_at between now()-interval '48 hours' and now()
 ) g
 where v.company_id=c and v.customer_id=k
$detail$;
revoke all on function private.eva_behavior_detail(uuid,text) from public,anon,authenticated,service_role;
do $reader$
declare d text:=pg_get_functiondef('public.eva_score_read(uuid,text,text,integer,text)'::regprocedure);
begin
 if strpos(d,'from private.eva_intelligence_customers(c,customer)')=0 or strpos(d,'score.evaluated_at,score.policy_version,')=0
 then raise exception 'Scope or projection contract changed'; end if;
 execute replace(d,'score.evaluated_at,score.policy_version,',
 'score.evaluated_at,score.policy_version, case when customer is not null then private.eva_behavior_detail(c,x.internal_id) end behavior,');
end $reader$;
commit;
