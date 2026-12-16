begin;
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
    and (score.policy_version<>3 or exists(select from private.eva_intelligence_policies a
      where (a.company_id,a.model,a.version)=(c,'financial',3) and a.approved_at<=now()))
    and (score.metrics->>'capture_at')::timestamptz >=$sql$);
  execute definition;

  signature:='public.eva_commercial_matrix_filtered(uuid,text,text,integer,text,jsonb)'::regprocedure;
  definition:=pg_get_functiondef(signature);
  insert into private.eva_financial_activity_rollback values(definition);
  anchor:='x.seller,x.route,x.location,';
  if strpos(definition,anchor)=0 or strpos(definition,'select id,name,commercial,score,seller,route,location,')=0
    or strpos(definition,'where (opts->>''seller''')=0 then raise exception 'Missing authorized matrix projection'; end if;
  definition:=replace(definition,anchor,anchor||$sql$
    f.metrics->>'activity_state' activity_state,
    f.metrics->>'first_purchase' first_purchase,
    f.metrics->>'last_purchase' last_purchase,$sql$);
  definition:=replace(definition,'select id,name,commercial,score,seller,route,location,',
    'select id,name,commercial,score,seller,route,location,activity_state,first_purchase,last_purchase,');
  definition:=replace(definition,'where (opts->>''seller''',$sql$
    where (opts->>'activityState' is null or activity_state=opts->>'activityState')
      and (opts->>'seller'$sql$);
  anchor:='and (f.metrics->>''capture_at'')::timestamptz>=';
  if strpos(definition,anchor)=0 then raise exception 'Missing matrix freshness guard'; end if;
  definition:=replace(definition,anchor,$sql$
    and (f.policy_version<>3 or exists(select from private.eva_intelligence_policies a
      where (a.company_id,a.model,a.version)=(c,'financial',3) and a.approved_at<=now()))
    and (f.metrics->>'capture_at')::timestamptz>=$sql$);
  execute definition;
end
$readers$;
notify pgrst,'reload schema';
commit;
