-- Operational shadow only. Does not certify balances or create snapshots.
begin read only; set local statement_timeout='12s'; set local enable_nestloop=off; set local datestyle='ISO, MDY';
with cad_company as materialized (
 select id from public.companies where netsuite_account='5616726' and lower(btrim(name))='cad import inc'
),
policy(version,term,deadline,margin,grace_cost,daily_cost,half_life) as (
 values (4,'COD',0,6,8,3,90),(4,'NET7',7,14,8,3,90),(4,'NET15',15,20,8,3,90),
 (4,'NET21',21,29,8,3,90),(4,'NET30',30,37,8,3,90)
),
cutoff as (select (now() at time zone 'America/New_York')::date today),
latest as materialized (
 select o.internal_id,o.amount_remaining from eva_sync.open_balance_seen o join eva_sync.publication_pilot op
 on (op.company_id,op.source,op.run_id)=(o.company_id,o.source,o.last_seen_run)
 where o.source='openInvoices' and o.company_id=(select id from cad_company)
), balances as (
 select b.customer_id k,(b.run_id=bp.run_id or st.payload=b.payload) linked,
 (b.payload->>'balance')::numeric amount,(b.payload->>'current_balance')::numeric current_amount,
 (b.payload->>'overdue_balance')::numeric late
 from eva_sync.publication_pilot bp join eva_sync.customer_balances b using(company_id)
 left join eva_sync.staging_rows st on st.run_id=(select run_id from eva_sync.publication_pilot where company_id=(select id from cad_company) and source='customerBalances') and (st.company_id,st.run_id,st.row_key)=(bp.company_id,bp.run_id,jsonb_build_array(b.customer_id))
 where bp.company_id=(select id from cad_company) and bp.source='customerBalances'
),
inv as materialized (
 select i.internal_id id,i.payload->>'terms' terms,i.payload->>'status' status,i.payload->>'amount_remaining' rem,i.payload->>'customer_id' k,i.payload->>'document_number' number,
 i.payload->>'currency' currency,(case when btrim(i.payload->>'transaction_date') ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})$' and pg_input_is_valid(btrim(i.payload->>'transaction_date'),'date') then btrim(i.payload->>'transaction_date')::date end) issued,
 (case when btrim(i.payload->>'due_date') ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})$' and pg_input_is_valid(btrim(i.payload->>'due_date'),'date') then btrim(i.payload->>'due_date')::date end) due,(case when
    btrim((i.payload->>'amount')) ~ '^[+-]?([0-9]+(\.[0-9]{1,2})?|[0-9]{1,3}(,[0-9]{3})+(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    and replace(btrim((i.payload->>'amount')),',','') ~ '^[+-]?([0-9]{1,14}(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    then replace(btrim((i.payload->>'amount')),',','')::numeric end) original,
 lower(btrim(i.payload->>'status'))='paid in full' and (i.payload->>'amount_remaining') ~ '^\+?(0+(\.0+)?|\.0+)$' paid
 from eva_sync.invoices i where i.company_id=(select id from cad_company) and lower(btrim(i.payload->>'status')) in ('paid in full','open')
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
 where lower(i.status)='open' or o.internal_id is not null or not i.paid group by i.k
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
 where x.company_id=(select id from cad_company)
), scored as (
 select *,case when reason='provisional' then case when sample>=3 then 65 else 35 end end coverage,
 case when reason='provisional' then case when sample>=3 then round((base+30*proportional)/65) else round(base/35) end end proposed,
 case when reason='provisional' and documents>=5 then case when h>=5 then round((base+30*binary_points)/65) else round(base/35) end end previous
 from summary
)
, prior_history as (
 select d.k,count(*) n,round(100.0*count(*) filter(where s.paid<=s.due)/count(*),2) binary
 from settled s join docs d using(id) group by d.k
), prior_open as (
 select i.k,count(*) n from inv i join latest o on o.internal_id=i.id cross join cutoff
 where i.issued between (today-interval '12 months')::date and today group by i.k
), paired as (
 select s.*,case when e.consistent and bal.linked and e.total=bal.amount and e.overdue=bal.late and e.total-e.overdue=bal.current_amount
 and coalesce(ph.n,0)+po.n>=5 then case when ph.n>=5 then round((s.base+ph.binary*30)/65) else round(s.base/35) end end old_v2,
 case when s.reason='provisional' then case when s.h>=3 then round((s.base+30*s.binary_points)/65) else round(s.base/35) end end binary_v3
 from scored s left join exposure e using(k) left join balances bal using(k)
 left join prior_history ph using(k) left join prior_open po using(k)
), catalog as (
 select s.*,z.fin,z.com from paired s left join (
 select customer_id k,bool_or(model='financial') fin,bool_or(model='commercial') com
 from private.eva_intelligence_snapshots where company_id=(select id from cad_company) and score is not null group by 1) z using(k)
)
, old_zero as (select v.customer_id k,v.company_id from private.eva_intelligence_snapshots v where company_id=(select id from cad_company) and basis->>'zero_balance_confirmed'='true' and model='financial' and policy_version=2 and score is not null and source_run_id='9cc0945b-57d3-46b0-a860-f8848843029a'), cohort as (select k,company_id,(s.payload->>'balance')::numeric bal from old_zero z join eva_sync.staging_rows s using(company_id) where s.run_id='0631859f-0636-4167-a36e-e8e58e93da89' and s.row_key=jsonb_build_array(k) and (s.payload->>'balance')::numeric=0 and (s.payload->>'current_balance')::numeric=0 and (s.payload->>'overdue_balance')::numeric=0
), flags as materialized (
 select a.k,coalesce(a.com,false) commercial,coalesce(a.fin,false) history,
 coalesce(a.sample>=3,false) behavior, a.proposed is not null integral, a.reason, a.state,
 coalesce(a.h>=3,false) settled3,co.k is not null cohort, a.amount, a.opened,a.total,
 coalesce(f.metrics->>'score' is not null and (f.metrics->>'capture_at')::timestamptz>=now()-interval '48 hours'
 and f.metrics->>'zero_balance_confirmed' is distinct from 'true' and f.metrics->>'reliability'='reconciled'
 and f.metrics->>'open' is not null,false) provisional, qu.customer_id is not null queued
 from catalog a left join cohort co using(k)
 left join private.eva_score_current f on (f.company_id,f.customer_id)=((select id from cad_company),a.k)
 left join (select distinct customer_id from private.eva_intelligence_queue where company_id=(select id from cad_company) and processed_at is null and model='financial') qu on qu.customer_id=a.k
), matrix as (
 select commercial,history,behavior,integral,provisional,count(*) n from flags group by 1,2,3,4,5
), groups as (
 select reason,count(*) n,count(*) filter(where settled3) settled,count(*) filter(where behavior) behavior,
 count(*) filter(where provisional) provisional,count(*) filter(where history) history,count(*) filter(where commercial) commercial,
 count(*) filter(where queued) queued,count(*) filter(where cohort) cohort
 from flags group by reason
), zero_cases as (
 select case when amount=0 then 'zero' when amount>0 then 'positive' when amount<0 then 'negative' else 'missing' end sign,
 count(*) n,count(*) filter(where behavior) behavior,count(*) filter(where total=amount and opened>0) open_match,
 count(*) filter(where opened>0) any_open,count(*) filter(where integral) integral,
 count(*) filter(where settled3 and not behavior) unknown_terms,count(*) filter(where reason='inactive') inactive
 from flags where cohort group by 1
)
select now() evaluated_at,
 (select string_agg(
  substr('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',
    1+commercial::int+history::int*2+behavior::int*4+integral::int*8+provisional::int*16+settled3::int*32,1) ||
  substr('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',
    array_position(array['no_activity','inactive','insufficient','zero_pending','conflict','balance_pending','provisional'],reason)+
    8*queued::int+16*cohort::int+32*coalesce((amount>0)::int,0),1),
   '' order by md5(k||statement_timestamp()::text)) from flags) anonymous,
 (select jsonb_object_agg(source,published_at) from eva_sync.publication_pilot where company_id=(select id from cad_company) and source in ('invoices','payments','paymentApplications','openInvoices','customerBalances','creditMemos','unappliedPayments','openCreditMemos')) publications,
 count(*) customers,count(distinct k) distinct_customers,
 count(*) filter(where commercial or history or behavior or integral or provisional) any_score,
 count(*) filter(where not (commercial or history or behavior or integral or provisional)) no_score,
 count(*) filter(where history and not provisional) history_only,
 count(*) filter(where history and behavior and not provisional) behavior_restored,
 count(*) filter(where not history and behavior) behavior_new,
 count(*) filter(where provisional and not integral) existing_outside,
 count(*) filter(where integral and not provisional) new_outside,
 count(*) filter(where behavior and not integral) payment_only,
 count(*) filter(where reason='no_activity' and not (commercial or history or behavior or integral or provisional)) inactive_empty,
 count(*) filter(where settled3 and not behavior) unrecognized,
 (select jsonb_agg(to_jsonb(m) order by n desc) from matrix m) matrix,
 (select jsonb_agg(to_jsonb(g) order by n desc) from groups g) reasons,
 (select jsonb_agg(to_jsonb(z)) from zero_cases z) cohort,
 round(extract(epoch from clock_timestamp()-statement_timestamp())*1000) elapsed_ms
from flags;
rollback;
