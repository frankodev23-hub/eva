-- Only the approved activity worker uses this method. Never approves a policy.
begin;
set local lock_timeout='2s';
create table private.eva_behavior_worker_backup as
 select pg_get_functiondef('private.eva_score_activity_step(uuid,uuid,integer)'::regprocedure) original;
alter table private.eva_behavior_worker_backup enable row level security;
revoke all on private.eva_behavior_worker_backup from public,anon,authenticated,service_role;

create function private.eva_behavior_weighted(base jsonb,history_count int,sample_count int,quality numeric,older int,policy jsonb)
returns jsonb language sql immutable set search_path='' as $weight$
 with eligible as (
  select f->>0 id,(f->>2)::numeric weight,
    case when f->>0='timeliness' then case when sample_count>=greatest(3,(policy->>'minimum_documents')::int)
      and quality between 0 and 100 then quality end
    else (base#>>array['factors',f->>0])::numeric end points
  from jsonb_array_elements(policy->'factors') f where (base->>'verified')::boolean is true
 ), combined as (
  select sum(weight) coverage,sum(weight*points) weighted,jsonb_object_agg(id,points) factors
  from eligible where points is not null
 ), documents as (select (base->>'documents')::int+history_count total)
 select base||jsonb_build_object('documents',total,'history_documents',history_count,
  'older_open_documents',older,'payment_behavior_version',4,'recognized_terms',sample_count,
  'confidence',coverage,'factors',coalesce(factors,'{}'::jsonb),
  'score',case when total>=greatest(3,(policy->>'minimum_documents')::int)
  and coverage>=greatest(35,(policy->>'minimum_coverage')::numeric) then round(weighted/nullif(coverage,0)) end)
 from combined cross join documents
$weight$;
revoke all on function private.eva_behavior_weighted(jsonb,int,int,numeric,int,jsonb) from public,anon,authenticated,service_role;

do $install$
declare
 original text:=(select b.original from private.eva_behavior_worker_backup b);
 worker text;
 extra text:=$payment$
   ), normalized as materialized (
     select s.id,s.issued,s.due,s.settled paid,pending.customer_id k,
       private.eva_settlement_amount(i.payload->>'amount') original,
       regexp_replace(upper(i.payload->>'terms'),'[.[:space:]_-]','','g') term
     from settled s join eva_sync.invoices i on (i.company_id,i.internal_id)=(c,s.id)
   ), applications as (
     select n.id,private.legacy_route_date(a.payload->>'payment_date') payment_day,
       private.eva_settlement_amount(a.payload->>'applied_amount') applied
     from normalized n join eva_sync.payment_applications a on (a.company_id,a.applied_transaction_id)=(c,n.id)
   ), policy as (select * from private.eva_payment_policy())
   , portions as (
 select n.k,n.id,n.paid,n.issued,n.due,n.term,n.original,p.deadline,p.margin,
  sum(a.applied * greatest(0,100 -
     p.grace_cost*least(1::numeric,greatest(0,a.payment_day-n.issued-p.deadline)::numeric/(p.margin-p.deadline))
     -p.daily_cost*greatest(0,a.payment_day-n.issued-p.margin)))/n.original quality,
  sqrt(n.original)*power(0.5::numeric,(reference_day-n.paid)::numeric/p.half_life) weight
 from normalized n join policy p on p.term=n.term join applications a using(id)
 group by n.k,n.id,n.paid,n.issued,n.due,n.term,n.original,p.deadline,p.margin,p.half_life

   ), sample as (
    select count(*)::int recognized,round(sum(quality*weight)/sum(weight),2) quality,
      md5(string_agg(concat_ws(':',id,term,quality,weight),',' order by id)) digest from portions
   ), historical as (
$payment$;
begin
 if strpos(original,'), historical as (')=0 or strpos(original,'from totals cross join historical;')=0
   or strpos(original,'historical.count,historical.on_time,older_documents,settings)')=0
   or strpos(original,'private.eva_score_cycle_timeliness(')=0 or strpos(original,'documents_hash,historical.fingerprint')=0
 then raise exception 'Activity worker contract mismatch'; end if;
 worker:=replace(original,'), historical as (',extra);
 worker:=replace(worker,'from totals cross join historical;','from totals cross join historical cross join sample;');
 worker:=replace(worker,'private.eva_score_cycle_timeliness(','private.eva_behavior_weighted(');
 worker:=replace(worker,'historical.count,historical.on_time,older_documents,settings)',
   'historical.count,sample.recognized,sample.quality,older_documents,settings)');
 worker:=replace(worker,'documents_hash,historical.fingerprint','documents_hash,historical.fingerprint,''method4'',sample.digest');
 execute worker;
end $install$;
commit;
