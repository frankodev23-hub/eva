begin;

-- An invoice is admitted only when the posted, deposited payment applications
-- account for the full official invoice and no associated line is ambiguous.
create function private.eva_verified_invoice_settlements(c uuid, customer text, earliest date, latest date)
returns table(id text,issued date,due date,settled date)
language sql stable set search_path='' as $$
  with docs as materialized (
    select i.internal_id id,i.payload->>'document_number' number,i.payload->>'currency' currency,
      private.legacy_route_date(i.payload->>'transaction_date') issued,
      private.legacy_route_date(i.payload->>'due_date') due,
      case when i.payload->>'amount' ~ '^[0-9]{1,14}(\.[0-9]{1,2})?$' then (i.payload->>'amount')::numeric end original
    from eva_sync.invoices i
    where i.company_id=c and i.payload->>'customer_id'=customer
      and lower(btrim(i.payload->>'status'))='paid in full'
      and (i.payload->>'amount_remaining') ~ '^\+?(0+(\.0+)?|\.0+)$'
      and i.payload->>'currency' ~ '^[A-Z]{3}$'
      and not eva_sync.document_excluded(c,'invoice',i.internal_id)
  ), applications as (
    select d.id,d.issued,d.due,d.original,a.payment_id,a.line_unique_key,
      case when a.payload->>'applied_amount' ~ '^[0-9]{1,14}(\.[0-9]{1,2})?$' then (a.payload->>'applied_amount')::numeric end applied,
      private.legacy_route_date(p.payload->>'transaction_date') payment_day,
      (
        p.internal_id is not null and p.payload->>'customer_id'=customer and a.payload->>'customer_id'=customer
        and p.payload->>'currency'=d.currency and p.payload->>'status'='Deposited'
        and a.payload->>'applied_document_number'=d.number and a.payload->>'applied_transaction_type'='Invoice'
        and a.payload->>'transaction_type'='Payment' and a.applied_link_type='Payment' and a.payload->>'is_posting'='Yes'
        and a.payload->>'exchange_rate' ~ '^1(\.0+)?$' and nullif(a.line_unique_key,'') is not null
        and private.legacy_route_date(a.payload->>'payment_date')=private.legacy_route_date(p.payload->>'transaction_date')
        and not eva_sync.document_excluded(c,'payment',a.payment_id)
      ) is true admissible
    from docs d
    join eva_sync.payment_applications a on (a.company_id,a.applied_transaction_id)=(c,d.id)
    left join eva_sync.payments p on (p.company_id,p.internal_id)=(c,a.payment_id)
    where d.issued between earliest and latest and d.due>=d.issued and d.original>0
  )
  select a.id,a.issued,a.due,max(a.payment_day)
  from applications a group by a.id,a.issued,a.due,a.original
  having bool_and((a.admissible and a.applied>0 and a.payment_day between a.issued and latest) is true)
    and count(*)=count(distinct (a.payment_id,a.line_unique_key)) and sum(a.applied)=a.original
$$;
revoke all on function private.eva_verified_invoice_settlements(uuid,text,date,date) from public,anon,authenticated,service_role;

create function private.eva_score_attach_timeliness(
  base jsonb, history_count integer, on_time integer, old_debt_count integer, policy jsonb
)
returns jsonb language sql immutable set search_path='' as $$
  with eligible as (
    select id,weight,points
    from (select f->>0 id,(f->>2)::numeric weight,case when f->>0='timeliness' then
      case when history_count>=greatest(5,(policy->>'minimum_documents')::int) then round(100*on_time::numeric/nullif(history_count,0),2) end
      else (base#>>array['factors',f->>0])::numeric end points
      from jsonb_array_elements(policy->'factors') f) x
    where points is not null and (base->>'verified')::boolean is true
  ), combined as (
    select coalesce(sum(weight),0) coverage,sum(points*weight) weighted,jsonb_object_agg(id,points) factors from eligible
  ), documents as (
    select coalesce((base->>'documents')::int,0)+history_count total
  )
  select base||jsonb_build_object(
    'documents',total,'history_documents',history_count,'older_open_documents',old_debt_count,
    'confidence',coverage,'factors',coalesce(factors,'{}'::jsonb),
    'score',case when total>=greatest(5,(policy->>'minimum_documents')::int)
       and coverage>=greatest(35,(policy->>'minimum_coverage')::numeric) then round(weighted/nullif(coverage,0)) end
  ) from combined cross join documents
$$;
revoke all on function private.eva_score_attach_timeliness(jsonb,integer,integer,integer,jsonb)
  from public,anon,authenticated,service_role;

create table private.eva_verified_settlements_rollback(signature regprocedure primary key,definition text not null);
revoke all on private.eva_verified_settlements_rollback from public,anon,authenticated,service_role;
do $patch$
declare
  original text:=pg_get_functiondef('public.eva_score_v2_step(uuid,uuid,integer)'::regprocedure);
  updated text;
  guard constant text:=' perform public.ev_stage_authorize(c);';
  queue_anchor constant text:='union select v.customer_id from private.eva_score_current v';
  totals_anchor constant text:='   ), totals as (';
  boundary_anchor constant text:='   into computed from totals;';
  previous_anchor constant text:='and previous.basis->>''documents''=computed->>''documents''';
begin
  if strpos(original,queue_anchor)=0 or strpos(original,totals_anchor)=0 or strpos(original,boundary_anchor)=0
    or strpos(original,previous_anchor)=0 or strpos(original,guard)=0 then raise exception 'Expected EVA Score v2 evidence pipeline was not found'; end if;
  insert into private.eva_verified_settlements_rollback values('public.eva_score_v2_step(uuid,uuid,integer)'::regprocedure,original);
  execute replace(original,'public.eva_score_v2_step(','private.eva_score_v2_before_history(');
  revoke all on function private.eva_score_v2_before_history(uuid,uuid,integer) from public,anon,authenticated,service_role;
  updated:=replace(original,guard,guard||$sql$
    if not exists(select from private.eva_201_release_gates where company_id=c and rolling_year and verified_history) then
      return private.eva_score_v2_before_history(c,h,take);
    end if;
$sql$);
  updated:=replace(updated,queue_anchor,$sql$
    union select i.payload->>'customer_id' from eva_sync.invoices i
      where i.company_id=c and lower(btrim(i.payload->>'status'))='paid in full'
        and private.legacy_route_date(i.payload->>'transaction_date') between from_day and reference_day
    union select v.customer_id from private.eva_score_current v
$sql$);
  updated:=replace(updated,totals_anchor,$sql$
   ), settled as materialized (
     select x.* from private.eva_verified_invoice_settlements(c,pending.customer_id,from_day,reference_day) x
     where not exists(select from documents o where o.id=x.id)
   ), historical as (
     select count(*)::int count, count(*) filter(where settled<=due)::int on_time,
       md5(string_agg(concat_ws(':',id,due,issued,settled),',' order by id)) fingerprint
     from settled
   ), totals as (
$sql$);
  updated:=replace(updated,boundary_anchor,$sql$
   into computed from totals;
   -- Reuse the same deduplicated calculation for the score, factors and export.
$sql$);
  updated:=replace(updated,
    'select private.eva_score_current_metrics(open_amount,late_amount,age,samples,missing_due=0,true,settings)',
    'select private.eva_score_attach_timeliness(private.eva_score_current_metrics(open_amount,late_amount,age,samples,missing_due=0,true,settings),
      historical.count,historical.on_time,older_documents,settings)');
  updated:=replace(updated,'count(*) filter(where due is not null and issued between from_day and reference_day)::int samples,',
    'count(*) filter(where due>=issued and issued between from_day and reference_day)::int samples,
       count(*) filter(where issued<from_day)::int older_documents,');
  updated:=replace(updated,'''documents_hash'',documents_hash','''documents_hash'',md5(concat_ws('':'',documents_hash,historical.fingerprint))');
  updated:=replace(updated,'into computed from totals;','into computed from totals cross join historical;');
  updated:=replace(updated,previous_anchor,previous_anchor||$sql$
           and previous.basis->>'history_documents' is not distinct from computed->>'history_documents'
$sql$);
  if strpos(updated,'private.eva_score_attach_timeliness')=0 or strpos(updated,'older_documents,settings')=0
    or strpos(updated,'::int older_documents')=0 then raise exception 'Unable to bind historical evidence'; end if;
  execute updated;
end
$patch$;

do $page$
declare
  signature constant regprocedure := 'public.eva_customer_invoice_evidence_page(uuid,text,date,date,integer,text,jsonb)';
  original text := pg_get_functiondef(signature);
  anchor constant text := '  ), linked as materialized (';
  data_anchor constant text := '''observedAppliedPayments'',t.cents';
  join_anchor constant text := '  order by d.position';
  updated text;
begin
  if strpos(original,anchor)=0 or strpos(original,data_anchor)=0 or strpos(original,join_anchor)=0 then
    raise exception 'Expected authorized invoice projection was not found';
  end if;
  insert into private.eva_verified_settlements_rollback values(signature,original);
  updated:=replace(original,anchor,$sql$
  ), settlements as materialized (
    select evidence.id,evidence.due,evidence.settled
    from private.eva_financial_period_at(c,now()) period
    cross join lateral private.eva_verified_invoice_settlements(c,k,period.first_day,period.last_day) evidence
    join permitted d on d.id=evidence.id
    where exists(select from private.eva_201_release_gates where company_id=c and verified_history)
      and exists(select from private.eva_exact_document_rows(c,d.document->>'number','general') granted
      where (granted.id,granted.kind)=(d.id,'invoice') and granted.show_financial_detail)
  ), linked as materialized (
$sql$);
  execute replace(replace(updated,data_anchor,data_anchor||$sql$,
    'verifiedSettlementDay',h.settled,'verifiedDaysLate',case when h.settled is not null then greatest(0,h.settled-h.due) end
$sql$),join_anchor,'  left join settlements h on h.id=d.id'||chr(10)||join_anchor);
end
$page$;
notify pgrst,'reload schema';
commit;
