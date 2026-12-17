-- Operational shadow only. Does not certify balances or create snapshots.
begin read only; set local statement_timeout='18s'; set local enable_nestloop=off; set local datestyle='ISO, MDY';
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
), invoices_scored as materialized (
 select n.k,n.id,n.term,n.paid,n.issued,n.original,p.deadline,p.margin,
  n.paid-n.issued elapsed, n.paid-n.issued>p.margin late, count(distinct a.payment_day)>1 split,
  sum(a.applied*greatest(0,100-p.grace_cost*least(1::numeric,greatest(0,a.payment_day-n.issued-p.deadline)::numeric/(p.margin-p.deadline))
   -cost*greatest(0,a.payment_day-n.issued-p.margin)))/n.original quality,cost
 from normalized n join policy p using(term) join applications a using(id) cross join generate_series(1,3) cost
 group by n.k,n.id,n.term,n.paid,n.issued,n.original,p.deadline,p.margin,cost
), weighted as (
 select i.*,half,sqrt(original)*power(0.5::numeric,(today-paid)::numeric/half) w,
 max(paid) over(partition by k) last_payment
 from invoices_scored i cross join cutoff cross join unnest(array[90,180,365]) half
), scores as materialized (
 select k,cost,half,count(*) n,count(*) filter(where late) misses,
  bool_and(term='COD') cod,bool_or(split) partials,
  round(avg(elapsed),1) days,round(sum(quality*w)/sum(w),2) score,
  case when count(*) filter(where paid<last_payment)>=3 then
    round(sum(quality*w) filter(where paid<last_payment)/sum(w) filter(where paid<last_payment),2) end train,
  bool_or(late) filter(where paid=last_payment) target
 from weighted group by k,cost,half having count(*)>=3
), labels as (
 select * from scores cross join lateral (values ('all',true),('cod',cod),('split',partials),
 ('cod_split',cod and partials),('recurrent',misses>=2 and misses*2>=n),('regular',misses*10<=n)) categories(segment,include) where include
), ranked as (
 select *,rank() over(partition by segment,cost,half order by train)+
  (count(*) over(partition by segment,cost,half,train)-1)/2.0 r
 from labels where train is not null
), auc as (
 select segment,cost,half,round((sum(r) filter(where not target)-
  count(*) filter(where not target)*(count(*) filter(where not target)+1)/2.0)/
  nullif(count(*) filter(where target)*count(*) filter(where not target),0),4) auc
 from ranked group by segment,cost,half
), stats as (
 select segment,cost,half,count(*) n,round(avg(score),2) mean,
 percentile_disc(0.5) within group(order by score) median,
 count(*) filter(where score<40) b0,count(*) filter(where score>=40 and score<50) b1,
 count(*) filter(where score>=50 and score<60) b2,count(*) filter(where score>=60 and score<70) b3,
 count(*) filter(where score>=70 and score<80) b4,count(*) filter(where score>=80 and score<90) b5,
 count(*) filter(where score>=90 and score<100) b6,count(*) filter(where score=100) b7,
 count(train) training,round(avg(train) filter(where not target)-avg(train) filter(where target),2) separation
 from labels group by segment,cost,half
), cases as (
 select k,n,misses,days,cod,partials,array_agg(score order by cost,half) results
 from scores group by k,n,misses,days,cod,partials
), examples as (
 select *,row_number() over(partition by cod,partials,misses*2>=n order by n desc,k) rn from cases
)
select now() as evaluated_at,
 (select jsonb_agg(jsonb_build_array(segment,cost,half,n,mean,median,b0,b1,b2,b3,b4,b5,b6,b7,training,separation,auc.auc) order by segment,cost,half) from stats join auc using(segment,cost,half)) distribution,
 (select jsonb_agg(to_jsonb(e)-'k'-'rn' order by cod,partials,misses) from examples e where rn=1) examples, round(extract(epoch from clock_timestamp()-statement_timestamp())*1000) ms from (select count(*) from scores) measured;
rollback;
