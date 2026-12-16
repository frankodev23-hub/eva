begin;
-- A recorded zero is a claim about one publication, not a permanent property.
create function private.eva_financial_pending(c uuid,k text,m jsonb)
returns boolean language sql stable set search_path='' as $$
 select case
   when m is null then false
   when exists(select from private.eva_intelligence_queue q
     where q.company_id=c and q.model='financial' and q.policy_version in (2,3)
       and q.customer_id=k and q.processed_at is null
       and q.source_run_id::text is distinct from m->>'source_run_id'
       and exists(select from eva_sync.publication_pilot op where op.company_id=c
         and op.source='openInvoices' and op.run_id=q.source_run_id)) then true
   when m->>'activity_state'='inactive' then false
   when (m->>'capture_at')::timestamptz < now()-interval '48 hours' then true
   when m->>'zero_balance_confirmed'='true' then
     not private.eva_verified_zero_exposure(c,k,(m->>'source_run_id')::uuid,(m->>'capture_at')::timestamptz)
   when m->>'open' is null and (m->>'history_documents')::int>=coalesce((m->>'minimum_documents')::int,5)
     then true
   else false end
$$;
revoke all on function private.eva_financial_pending(uuid,text,jsonb) from public,anon,authenticated,service_role;

-- Read persisted metrics through the existing authorized projections.
do $readers$
declare
  definition text;
  signature regprocedure;
  anchor text;
begin
  signature:='public.eva_score_read(uuid,text,text,integer,text)'::regprocedure;
  definition:=pg_get_functiondef(signature);
  insert into private.eva_financial_activity_rollback values(definition);
  anchor:='and (score.metrics->>''capture_at'')::timestamptz >=';
  if strpos(definition,anchor)=0 then raise exception 'Missing financial reader freshness guard'; end if;
  definition:=replace(definition,anchor,$sql$
    and not private.eva_financial_pending(c,x.internal_id,score.metrics)
    and (score.policy_version<>3 or exists(select from private.eva_intelligence_policies a
      where (a.company_id,a.model,a.version)=(c,'financial',3) and a.approved_at<=now()))
    and (score.metrics->>'capture_at')::timestamptz >=$sql$);
  anchor:='else score.metrics ||';
  if strpos(definition,anchor)=0 then raise exception 'Missing historical fallback'; end if;
  definition:=replace(definition,anchor,$sql$
        else (score.metrics-'zero_balance_confirmed') ||
          '{"pending":true}'::jsonb ||$sql$);
  anchor:='score.evaluated_at,score.policy_version,';
  if strpos(definition,anchor)=0 then raise exception 'Missing scoped history projection'; end if;
  definition:=replace(definition,anchor,anchor||$sql$
      case when customer is not null and (validity.current_capture is not true or score.metrics->>'score' is null)
        then (select jsonb_build_object('score',s.score,'evaluated_at',s.evaluated_at)
          from private.eva_intelligence_snapshots s
          where (s.company_id,s.model,s.customer_id)=(c,'financial',x.internal_id) and s.score is not null
          order by s.evaluated_at desc,s.policy_version desc,s.source_run_id desc limit 1)
      end last_evaluation,$sql$);
  execute definition;

  signature:='public.eva_financial_observations(uuid,text[])'::regprocedure;
  definition:=pg_get_functiondef(signature);
  anchor:='and current.metrics->>''zero_balance_confirmed''=''true''';
  if strpos(definition,anchor)=0 then raise exception 'Missing observed zero guard'; end if;
  insert into private.eva_financial_activity_rollback values(definition);
  execute replace(definition,anchor,anchor||$sql$
        and not private.eva_financial_pending(c,x.internal_id,current.metrics)$sql$);

  signature:='public.eva_commercial_matrix_filtered(uuid,text,text,integer,text,jsonb)'::regprocedure;
  definition:=pg_get_functiondef(signature);
  insert into private.eva_financial_activity_rollback values(definition);
  anchor:='x.seller,x.route,x.location,';
  if strpos(definition,anchor)=0 or strpos(definition,'select id,name,commercial,score,seller,route,location,')=0
    or strpos(definition,'where (opts->>''seller''')=0 then raise exception 'Missing authorized matrix projection'; end if;
  definition:=replace(definition,anchor,anchor||$sql$
    private.eva_financial_pending(c,x.internal_id,f.metrics) pending,
    f.metrics->>'activity_state' activity_state,
    f.metrics->>'first_purchase' first_purchase,
    f.metrics->>'last_purchase' last_purchase,$sql$);
  definition:=replace(definition,'select id,name,commercial,score,seller,route,location,',
    'select id,name,commercial,score,seller,route,location,pending,activity_state,first_purchase,last_purchase,');
  definition:=replace(definition,'where (opts->>''seller''',$sql$
    where (opts->>'activityState' is null or activity_state=opts->>'activityState')
      and (opts->>'seller'$sql$);
  anchor:='and (f.metrics->>''capture_at'')::timestamptz>=';
  if strpos(definition,anchor)=0 then raise exception 'Missing matrix freshness guard'; end if;
  definition:=replace(definition,anchor,$sql$
    and not private.eva_financial_pending(c,x.internal_id,f.metrics)
    and (f.policy_version<>3 or exists(select from private.eva_intelligence_policies a
      where (a.company_id,a.model,a.version)=(c,'financial',3) and a.approved_at<=now()))
    and (f.metrics->>'capture_at')::timestamptz>=$sql$);
  execute definition;
end
$readers$;
notify pgrst,'reload schema';
commit;
