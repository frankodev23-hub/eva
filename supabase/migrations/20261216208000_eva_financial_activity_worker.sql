begin;
set local lock_timeout='2s';

insert into private.eva_score_policy(version,effective_at,settings)
select 3,'infinity',settings||'{"minimum_documents":3}'::jsonb
from private.eva_score_policy where version=2;

insert into private.eva_intelligence_policies(company_id,model,version,rules)
select company_id,model,3,rules||'{"minimum_documents":3}'::jsonb
from private.eva_intelligence_policies where model='financial' and version=2;

-- The helper retains the established formula. The worker independently
-- restricts both its document count and its settlement sample to the cycle.
create table private.eva_financial_activity_rollback(definition text not null);
alter table private.eva_financial_activity_rollback enable row level security;
revoke all on private.eva_financial_activity_rollback from public,anon,authenticated,service_role;

create table private.eva_financial_activity_previous(
  company_id uuid not null, customer_id text not null, policy_version integer,
  evaluated_at timestamptz, metrics jsonb, primary key(company_id,customer_id)
);
alter table private.eva_financial_activity_previous enable row level security;
revoke all on private.eva_financial_activity_previous from public,anon,authenticated,service_role;

do $migration$
declare
  activation_guard constant text := ' perform public.ev_stage_authorize(c);';
  worker text:=pg_get_functiondef('public.eva_score_v2_step(uuid,uuid,integer)'::regprocedure);
  factors text:=pg_get_functiondef('private.eva_score_attach_timeliness(jsonb,integer,integer,integer,jsonb)'::regprocedure);
  zero_base text:=pg_get_functiondef('private.eva_score_zero_base(jsonb,integer,boolean)'::regprocedure);
  anchor text;
  guarded_v2 text;
begin
  if strpos(factors,'greatest(5,')=0 then raise exception 'Expected existing document thresholds'; end if;
  if strpos(zero_base,'verified_history>=5')=0 then raise exception 'Expected zero exposure evidence threshold'; end if;
  execute replace(replace(zero_base,'private.eva_score_zero_base(','private.eva_score_cycle_zero_base('),
    'verified_history>=5','verified_history>=3');
  execute replace(replace(factors,'private.eva_score_attach_timeliness(','private.eva_score_cycle_timeliness('),'greatest(5,','greatest(3,');

  -- Keep the original v2 definition as the rollback and default execution path.
  foreach anchor in array array[
    'public.eva_score_v2_step(', 'minimum_doc:=greatest(5,', ' for pending in select',
    '   with documents as materialized (', 'historical.count,historical.on_time,older_documents,settings)',
    'private.eva_score_attach_timeliness(', 'from totals cross join historical;',
    'if found and previous.source_run_id', 'pending.customer_id,evidence.run_id,from_day,reference_day',
    '''period_start'',from_day', 'issued between from_day and reference_day',
    'pending.customer_id,from_day,reference_day', 'issued<from_day',
    'evidence_revision'',''zero-decimal-v1'
  ] loop
    if strpos(worker,anchor)=0 then raise exception 'Missing v2 activity pipeline anchor: %',anchor; end if;
  end loop;

  if strpos(worker,activation_guard)=0 then raise exception 'Missing score authorization guard'; end if;
  insert into private.eva_financial_activity_rollback values(worker);
  -- Do not consume queue entries while an ordinary publication has overtaken
  -- the receipt. A later matched receipt will enqueue its own evaluation.
  anchor:='reliability:=case when evidence.certified_at';
  if strpos(worker,anchor)=0 then raise exception 'Missing receipt boundary'; end if;
  worker:=replace(worker,anchor,$sql$
 if not exists(select from eva_sync.publication_pilot op
   where (op.company_id,op.source,op.run_id,op.published_at)=
     (c,'openInvoices',evidence.run_id,evidence.published_at)) then return 0; end if;
 $sql$||anchor);
  -- Keep the same publication guard on the v2 dispatch path.
  guarded_v2:=worker;
  worker:=replace(worker,'public.eva_score_v2_step(','private.eva_score_activity_step(');
  worker:=replace(worker,'count_processed int:=0;', 'activity record; cycle_start date; count_processed int:=0;');
  worker:=replace(worker,'minimum_doc:=greatest(5,','minimum_doc:=greatest(3,');
  worker:=replace(worker,'financial'',2','financial'',3');
  worker:=replace(worker,'version=2','version=3');
  worker:=replace(worker,'reference_day,2,now()','reference_day,3,now()');
  worker:=replace(worker,'pending.customer_id,2,now()','pending.customer_id,3,now()');
  worker:=replace(worker,'pending.customer_id,2)','pending.customer_id,3)');
  worker:=replace(worker,'and v.policy_version=3','and v.policy_version in (2,3)');
  worker:=replace(worker,'   with documents as materialized (',$sql$
    select cycle.* into activity
    from private.eva_financial_activity(array(
      select private.legacy_route_date(i.payload->>'transaction_date')
      from eva_sync.invoices i
      where i.company_id=c and i.payload->>'customer_id'=pending.customer_id
        and private.eva_settlement_amount(i.payload->>'amount')>0
        and lower(btrim(i.payload->>'status')) in ('open','paid in full')
        and not eva_sync.document_excluded(c,'invoice',i.internal_id)
      union
      select private.legacy_route_date(item->>9)
      from jsonb_array_elements(evidence.evidence#>'{1,documents}') item
      where item->>7=pending.customer_id and not eva_sync.document_excluded(c,'invoice',item->>0)
    ),reference_day) cycle;
    cycle_start:=activity.effective_start;
   with documents as materialized ($sql$);
  worker:=replace(worker,'private.eva_score_attach_timeliness(','private.eva_score_cycle_timeliness(');
  worker:=replace(worker,'due>=issued and issued between from_day and reference_day','due>=issued and issued between cycle_start and reference_day');
  worker:=replace(worker,'pending.customer_id,from_day,reference_day','pending.customer_id,cycle_start,reference_day');
  worker:=replace(worker,'issued<from_day','issued<cycle_start');
  worker:=replace(worker,'private.eva_score_zero_base(', 'private.eva_score_cycle_zero_base(');
  worker:=replace(worker,'historical.count>=5','historical.count>=3');
  worker:=replace(worker,'count(*) filter(where due is null', 'count(*) filter(where due>=issued)::int exposure_documents, count(*) filter(where due is null');
  worker:=replace(worker,'private.eva_score_current_metrics(open_amount,late_amount,age,samples,missing_due=0,true,settings)',
    'private.eva_score_current_metrics(open_amount,late_amount,age,exposure_documents,missing_due=0,true,settings)||jsonb_build_object(''documents'',samples)');

  worker:=replace(worker,'''period_start'',from_day','''period_start'',cycle_start');
  worker:=replace(worker,'pending.customer_id,evidence.run_id,from_day,reference_day','pending.customer_id,evidence.run_id,cycle_start,reference_day');
  worker:=replace(worker,'evidence_revision'',''zero-decimal-v1','evidence_revision'',''activity-cycle-v1');
  worker:=replace(worker,'into computed from totals cross join historical;',
    $sql$into computed from totals cross join historical;
   computed:=computed||jsonb_build_object('activity_state',activity.state,'first_purchase',activity.first_purchase,
      'last_purchase',activity.last_purchase,'inactive_on',activity.inactive_on,'minimum_documents',minimum_doc);
   if activity.state in ('inactive','insufficient') then
     computed:=computed||'{"score":null,"confidence":0,"factors":{}}'::jsonb;
   end if;$sql$);
  -- The policy transition itself must never generate deterioration or recovery events.
  worker:=replace(worker,'if found and previous.source_run_id','if false and found and previous.source_run_id');
  anchor:='   insert into private.eva_score_current as current values';
  if strpos(worker,anchor)=0 then raise exception 'Expected financial current-score write'; end if;
  worker:=replace(worker,anchor,$sql$
   insert into private.eva_financial_activity_previous
   select c,pending.customer_id,prior.policy_version,prior.evaluated_at,prior.metrics
   from (select 1) present
   left join private.eva_score_current prior on (prior.company_id,prior.customer_id)=(c,pending.customer_id)
   where prior.policy_version is distinct from 3
   on conflict do nothing;
$sql$||anchor);
  execute worker;
  execute replace(guarded_v2,activation_guard,activation_guard||$sql$
 if exists(select from private.eva_intelligence_policies p
   where (p.company_id,p.model,p.version)=(c,'financial',3) and p.approved_at<=now())
   and exists(select from private.eva_201_release_gates g
     where g.company_id=c and g.rolling_year and g.verified_history) then
   return private.eva_score_activity_step(c,h,take);
 end if;
$sql$);
end
$migration$;

revoke all on function private.eva_score_cycle_zero_base(jsonb,integer,boolean)
  from public,anon,authenticated,service_role;
revoke all on function private.eva_score_cycle_timeliness(jsonb,integer,integer,integer,jsonb)
  from public,anon,authenticated,service_role;
revoke all on function private.eva_score_activity_step(uuid,uuid,integer)
  from public,anon,authenticated,service_role;
commit;
