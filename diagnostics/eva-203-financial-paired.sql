-- CAD, 16 Dec 2026. H = recorded, A = v2 vs H, B = draft vs A, HB = draft vs H.
-- One statement, one MVCC snapshot. Both policies use the same receipt and verified applications.
-- An empty population invalidates the comparison. Do not substitute another capture or date.
begin read only; set local enable_nestloop=off; set local datestyle='ISO, MDY';
with cad_company as materialized (
 select id from public.companies
 where netsuite_account='5616726' and lower(btrim(name))='cad import inc'
), receipt as materialized (
 select a.evidence from public.companies c join private.eva_open_cert_attempts a on a.company_id=c.id join eva_sync.publication_history p on (p.company_id,p.source,p.run_id,p.published_at)=(c.id,'openInvoices',a.run_id,a.published_at) where c.netsuite_account='5616726' and lower(btrim(c.name))='cad import inc' and a.finished_at is not null
 and c.id=(select id from cad_company) and a.run_id='9cc0945b-57d3-46b0-a860-f8848843029a'
 and a.published_at='2026-12-16 06:55:25.541683+00'
 and a.published_at between now()-interval '48 hours' and now()
 and exists(select from private.eva_201_release_gates g where g.company_id=c.id and g.rolling_year and g.verified_history)
 and exists(select from private.eva_intelligence_policies ip where ip.company_id=c.id and ip.model='financial' and ip.version=2
 and ip.rules->>'allow_reconciled_provisional'='true' and ip.rules->>'maximum_capture_hours'='48'
 and ip.rules->>'minimum_documents'='5' and ip.rules->>'minimum_coverage'='35'
 and ip.rules#>>'{factors,0,0}'='timeliness' and ip.rules#>>'{factors,1,0}'='overdue' and ip.rules#>>'{factors,2,0}'='age'
 and ip.rules#>>'{factors,0,2}'='30' and ip.rules#>>'{factors,1,2}'='20' and ip.rules#>>'{factors,2,2}'='15')
 and exists(select from private.eva_financial_company_timezone tz where tz.company_id=c.id and (now() at time zone tz.zone)::date=date '2026-12-16')
 and jsonb_typeof(a.evidence#>'{1,documents}')='array'
 and a.finished_at is not null and a.reasons=array['independent_attestation_pending']
 and p.result->>'missing_retained'='1' and jsonb_array_length(a.protected_documents)=1
 and a.protected_documents#>>'{0,internal_id}'='17885872'
 and exists(select from eva_sync.document_exclusions x join eva_sync.document_events e using(event_key)
 where (x.company_id,x.document_type,x.internal_id)=(c.id,'invoice','17885872')
 and (e.company_id,e.document_type,e.internal_id)=(c.id,'invoice','17885872')
 and e.origin='netsuite_saved_search_2890' and e.decision='confirmed'
 and e.effective_at<=a.published_at and e.last_review_at<=a.published_at)
), opened as materialized (
 select item->>0 id,item->>7 k,(case when btrim(item->>8) ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})$' and pg_input_is_valid(btrim(item->>8),'date') then btrim(item->>8)::date end) due,
 (case when btrim(item->>9) ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})$' and pg_input_is_valid(btrim(item->>9),'date') then btrim(item->>9)::date end) issued,(item->>5)::numeric/100 balance
 from receipt,jsonb_array_elements(evidence#>'{1,documents}') item
 where not exists(select from eva_sync.document_exclusions ex where ex.company_id=(select id from cad_company) and ex.document_type='invoice' and ex.internal_id=item->>0)
), inv as materialized (
 select i.internal_id id,i.payload->>'customer_id' k,i.payload->>'document_number' number,
 i.payload->>'currency' currency,(case when btrim(i.payload->>'transaction_date') ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})$' and pg_input_is_valid(btrim(i.payload->>'transaction_date'),'date') then btrim(i.payload->>'transaction_date')::date end) issued,
 (case when btrim(i.payload->>'due_date') ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})$' and pg_input_is_valid(btrim(i.payload->>'due_date'),'date') then btrim(i.payload->>'due_date')::date end) due,(case when
    btrim((i.payload->>'amount')) ~ '^[+-]?([0-9]+(\.[0-9]{1,2})?|[0-9]{1,3}(,[0-9]{3})+(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    and replace(btrim((i.payload->>'amount')),',','') ~ '^[+-]?([0-9]{1,14}(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    then replace(btrim((i.payload->>'amount')),',','')::numeric end) original,
 lower(btrim(i.payload->>'status'))='paid in full' and (i.payload->>'amount_remaining') ~ '^\+?(0+(\.0+)?|\.0+)$' paid
 from eva_sync.invoices i where i.company_id=(select id from cad_company) and lower(btrim(i.payload->>'status')) in ('paid in full','open')
 and not exists(select from eva_sync.document_exclusions ex where ex.company_id=(select id from cad_company) and ex.document_type='invoice' and ex.internal_id=i.internal_id)
), days as (
 select k,issued from inv where original>0 union select k,issued from opened
), timeline as (
 select k,issued,lag(issued) over(partition by k order by issued) prev from days where issued<=date '2026-12-16'
), cycles as (
 select k,min(issued) first_day,max(issued) last_day,max(issued) filter(where issued>=date_trunc('month',prev::timestamp)+interval '4 months') resumed
 from timeline group by k
), activity as materialized (
 select k,greatest(coalesce(resumed,first_day),date '2025-12-16') start_day,
 case when date '2026-12-16'>=date_trunc('month',last_day::timestamp)+interval '4 months' then 'inactive'
 when resumed is not null then 'reactivated' when first_day>=date '2026-09-16' then 'new' else 'active' end state from cycles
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
    where d.issued between date '2025-12-16' and date '2026-12-16' and d.due>=d.issued and d.original>0
  )
  , settled as (select a.id,a.issued,a.due,max(a.payment_day) paid
  from applications a group by a.id,a.issued,a.due,a.original
  having bool_and((a.admissible and a.applied>0 and a.payment_day between a.issued and date '2026-12-16') is true)
    and count(*)=count(distinct (a.payment_id,a.line_unique_key)) and sum(a.applied)=a.original

), balances as materialized (
 select b.customer_id k,op.run_id='9cc0945b-57d3-46b0-a860-f8848843029a' and op.published_at='2026-12-16 06:55:25.541683+00' aligned,
 bp.published_at between now()-interval '48 hours' and now() and br.finished_at between now()-interval '48 hours' and now() fresh,
 (b.run_id=bp.run_id or st.payload=b.payload) linked,
 (b.payload->>'balance')::numeric amount,
 (br.status in ('validated','published')
      and br.received_rows=br.expected_rows and br.expected_rows::text=bp.result->>'rows'
      and br.expected_rows>0 and br.stage_manifest is not null
      and (b.run_id=bp.run_id or st.payload=b.payload)
      and (case when
    btrim((b.payload->>'balance')) ~ '^[+-]?([0-9]+(\.[0-9]{1,2})?|[0-9]{1,3}(,[0-9]{3})+(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    and replace(btrim((b.payload->>'balance')),',','') ~ '^[+-]?([0-9]{1,14}(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    then replace(btrim((b.payload->>'balance')),',','')::numeric end)=0
      and (case when
    btrim((b.payload->>'current_balance')) ~ '^[+-]?([0-9]+(\.[0-9]{1,2})?|[0-9]{1,3}(,[0-9]{3})+(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    and replace(btrim((b.payload->>'current_balance')),',','') ~ '^[+-]?([0-9]{1,14}(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    then replace(btrim((b.payload->>'current_balance')),',','')::numeric end)=0
      and (case when
    btrim((b.payload->>'overdue_balance')) ~ '^[+-]?([0-9]+(\.[0-9]{1,2})?|[0-9]{1,3}(,[0-9]{3})+(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    and replace(btrim((b.payload->>'overdue_balance')),',','') ~ '^[+-]?([0-9]{1,14}(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    then replace(btrim((b.payload->>'overdue_balance')),',','')::numeric end)=0) zero_ok
 from eva_sync.publication_pilot op
    join eva_sync.publication_pilot bp on (bp.company_id,bp.source)=(op.company_id,'customerBalances')
    join eva_sync.sync_runs br on (br.company_id,br.source,br.id)=(bp.company_id,bp.source,bp.run_id)
    join eva_sync.customer_balances b on (b.company_id,b.customer_id)=(bp.company_id,b.customer_id)
    left join eva_sync.staging_rows st on (st.company_id,st.run_id,st.row_key)=(bp.company_id,bp.run_id,jsonb_build_array(b.customer_id))
 where op.company_id=(select id from cad_company) and op.source='openInvoices'
), policies(version,minimum) as (values (2,5),(3,3)
), hist as (
 select d.k,version,count(*) h,count(*) filter(where s.paid<=s.due) punctual from settled s join docs d using(id) cross join policies
 where (version=2 or s.issued>=d.start_day) and not exists(select from opened o where o.id=s.id and o.k=d.k) group by d.k,version
), exposure as (
 select k,version,count(*) filter(where due>=issued and (version=3 or issued between date '2025-12-16' and date '2026-12-16')) valid, sum(balance) open_amount,coalesce(sum(balance) filter(where due<date '2026-12-16'),0) late_amount,
       coalesce(sum(balance*(date '2026-12-16'-due)) filter(where due<date '2026-12-16')/
         nullif(sum(balance) filter(where due<date '2026-12-16'),0),0) age,
       count(*) filter(where due>=issued and issued between case when version=2 then date '2025-12-16' else start_day end and date '2026-12-16')::int samples,
       count(*) filter(where issued<start_day)::int older_documents,
       count(*) filter(where due is null or (issued is not null and due<issued)) as missing_due
 from opened left join activity using(k) cross join policies group by k,version
), basis as (
 select customers.k,version,minimum,z.aligned,z.linked,z.fresh,z.amount,z.zero_ok,open_amount,missing_due,(v.metrics->>'confidence')::int old_confidence,coalesce((v.metrics->>'zero_balance_confirmed')::boolean,false) prior_zero,coalesce(state,'insufficient') state,(v.metrics->>'score')::int old_score,
 coalesce(h,0) h,coalesce(samples,0)+coalesce(h,0) n,
 case when h>=minimum then round(100*punctual::numeric/h,2) end timely,
 case when valid>0 and open_amount>0 and missing_due=0 then round(greatest(0,least(100,100*(1-late_amount/open_amount))),2)
 when open_amount is null and h>=minimum and z.aligned and z.fresh and z.zero_ok then 100 end ratio,
 case when valid>0 and open_amount>0 and missing_due=0 then round(greatest(0,least(100,100*(1-age/120))),2)
 when open_amount is null and h>=minimum and z.aligned and z.fresh and z.zero_ok then 100 end aging,
 coalesce(missing_due,0)=0 and (version=2 or coalesce(state,'insufficient') not in ('inactive','insufficient')) ok
 from (select internal_id k from public.customers where company_id=(select id from cad_company)) customers
 left join activity using(k) cross join policies left join hist using(k,version) left join exposure using(k,version)
 left join balances z using(k) left join private.eva_score_current v on v.company_id=(select id from cad_company) and v.customer_id=customers.k
 where exists(select from receipt)
), weighted as (
 select *,case when ok then (ratio is not null)::int*20+(aging is not null)::int*15+(timely is not null)::int*30 else 0 end confidence from basis
), proposed as (
 select *,case when confidence>=35 and n>=minimum then round((20*coalesce(ratio,0)+15*coalesce(aging,0)+30*coalesce(timely,0))/confidence) end score from weighted
), pairs as materialized (
 select b.*,a.score a_score,a.confidence a_confidence,a.n a_n,
 case when b.state='inactive' then 'inactive'
 when b.state='reactivated' and b.n<3 then 'restart'
 when b.open_amount is null and (b.aligned and b.fresh and b.zero_ok) is not true then 'exposure'
 when b.missing_due>0 then 'dates'
 when b.n<3 then 'sample'
 when b.confidence<35 then 'coverage' end reason
 from proposed a join proposed b using(k) where a.version=2 and b.version=3
), comparisons as (
 select stage,before,after,conf from pairs cross join lateral
 (values ('H',old_score,old_score,old_confidence),('A',old_score,a_score,a_confidence),
 ('B',a_score,score,confidence),('HB',old_score,score,confidence)) t(stage,before,after,conf)
), summary as (
 select stage,count(*) total,count(after) evaluated,count(*) filter(where before=after) same,
 count(*) filter(where before<after) up,count(*) filter(where before>after) down,
 count(*) filter(where before is null and after is not null) gained,
 count(*) filter(where before is not null and after is null) lost,
 count(*) filter(where after<60) low,count(*) filter(where after between 60 and 79) mid,count(*) filter(where after>=80) high,
 count(*) filter(where after is not null and conf=35) c35,count(*) filter(where after is not null and conf=65) c65
 from comparisons group by stage
)
select now() evaluated_at,
 (select count(*) from pairs where old_score is null and score is null and state<>'inactive') unscored_noninactive,
 (select count(*) from pairs where old_score is null and score is null and state='inactive') unscored_inactive,
 (select count(*) from pairs where old_score is not null and score is null and a_score is not null and a_n<5) outside_window,
 (select jsonb_agg(t) from (select state,reason,sign(amount) balance_sign,count(*) n from pairs where prior_zero and old_score is not null group by 1,2,3)t) overlap,
 (select jsonb_agg(t) from (select version,count(*) filter(where score is null and state<>'inactive' and open_amount is null and h>=minimum and (aligned and fresh and zero_ok) is not true) needs_proof from proposed group by 1)t) awaiting,
 (select jsonb_object_agg(source,jsonb_build_array(run_id,published_at)) from eva_sync.publication_pilot where company_id=(select id from cad_company) and source in ('invoices','payments','paymentApplications','openInvoices','customerBalances')) publications,
 (select jsonb_agg(s order by stage) from summary s) comparison,
 (select jsonb_agg(t) from (select state,count(*) total,count(old_score) prior,count(a_score) a,count(score) b,
 count(*) filter(where score is null and old_score is not null and reason='exposure') pending from pairs group by state)t) activity,
 (select jsonb_agg(t) from (select reason,prior_zero,count(*) total,count(a_score) a, count(*) filter(where a_n>=3) annual from pairs where old_score is not null and score is null group by 1,2)t) losses,
 (select jsonb_agg(t) from (select aligned,fresh,linked,zero_ok,sign(amount) sign,count(*) n from pairs where prior_zero and old_score is not null group by 1,2,3,4,5)t) balances,
 (select jsonb_agg(t) from (select version,confidence,count(*) total from proposed group by 1,2)t) confidence;
rollback;
