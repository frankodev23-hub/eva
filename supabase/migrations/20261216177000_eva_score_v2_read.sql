begin;
create table private.eva_score_v2_reader_backup(definition text not null);
alter table private.eva_score_v2_reader_backup enable row level security;
revoke all on private.eva_score_v2_reader_backup from public,anon,authenticated,service_role;
insert into private.eva_score_v2_reader_backup
select pg_get_functiondef('public.eva_score_read(uuid,text,text,integer,text)'::regprocedure);
create or replace function public.eva_score_read(c uuid, customer text default null, state text default 'active', page integer default 0, search text default '')
returns jsonb language plpgsql stable security definer set search_path='' set statement_timeout='5s' as $$
declare response jsonb;
begin
  with policy_v2 as materialized (
    select version,approved_at effective_at,rules settings from private.eva_intelligence_policies
    where company_id=c and model='financial' and version=2 and approved_at<=now()
  ), customers_in_scope as materialized (
    select x.internal_id,x.fields,
      regexp_replace(lower(btrim(coalesce(x.fields->>'CAD Territory',''))),'\s*-\s*','-','g') in ('inactiva','inactivo-fd') inactive
    from private.eva_intelligence_customers(c,customer) x
  ), authorized as materialized (
    select x.internal_id,x.inactive,coalesce(x.fields->>'Company Name',x.fields->>'Name',x.internal_id) name,
      x.fields->>'Customer Location' location,x.fields->>'Sales Rep' seller,x.fields->>'CAD Territory' route,x.fields->>'Terms' terms,
      score.evaluated_at,score.policy_version,
      case when validity.current_capture then score.metrics
        else score.metrics || '{"score":null,"confidence":0,"fresh":false,"open":null,"overdue":null,"age":null,"factors":{}}'::jsonb end metrics,
      case when validity.current_capture then (score.metrics->>'score')::integer end points
    from customers_in_scope x left join private.eva_score_current score on (score.company_id,score.customer_id)=(c,x.internal_id)
    left join private.eva_score_policy recorded on recorded.version=score.policy_version
    cross join lateral (select (score.policy_version<>2 or exists(select from policy_v2)) and (score.metrics->>'capture_at')::timestamptz >=
      now()-make_interval(hours=>(recorded.settings->>'maximum_capture_hours')::integer) current_capture) validity
    where customer is not null or ((state='all' or (state='inactive')=x.inactive)
      and strpos(lower(concat_ws(' ', x.fields->>'Company Name',x.fields->>'Name',x.fields->>'Sales Rep',x.fields->>'CAD Territory',
        x.fields->>'Customer Location',x.fields->>'Terms',x.internal_id)),lower(left(coalesce(search,''),120)))>0)
  ), visible as (
    select * from authorized order by points asc nulls last,name,internal_id limit 25 offset (greatest(0,least(coalesce(page,0),10000))*25)
  )
  select jsonb_build_object('policy',coalesce((select to_jsonb(v) from policy_v2 v),
      (select to_jsonb(p) from private.eva_score_policy p where p.effective_at<=now() order by p.effective_at desc,p.version desc limit 1)),
    'total',(select count(*) from customers_in_scope),'matched',(select count(*) from authorized),
    'evaluated',(select count(points) from authorized),'average',(select round(avg(points),1) from authorized),
    'bands',(select jsonb_agg(to_jsonb(b) order by b.band desc) from (
      select coalesce(case when a.points is not null then (select max((f->>0)::integer) from jsonb_array_elements(p.settings->'bands') f where (f->>0)::integer<=a.points) end,-1) band,
        count(*) count,sum((a.metrics->>'open')::numeric) exposure
      from authorized a left join private.eva_score_policy p on p.version=a.policy_version group by 1
    ) b),
    'rows',coalesce((select jsonb_agg(to_jsonb(v)||jsonb_build_object(
      'evaluated_policy',case when v.policy_version=2 then (select to_jsonb(p) from policy_v2 p)
        else (select to_jsonb(p) from private.eva_score_policy p where p.version=v.policy_version) end)
      order by v.points asc nulls last,v.name,v.internal_id) from visible v),'[]'),
    'history',case when customer is not null then (select coalesce(jsonb_agg(to_jsonb(h) order by h.business_day),'[]') from (
      select z.business_day,z.policy_version,(z.metrics->>'score')::integer score from private.eva_score_history z
      where z.company_id=c and z.customer_id=customer and exists(select from customers_in_scope)
      order by z.business_day desc,z.policy_version desc limit 365
    ) h) end) into response;
  return response;
end $$;
insert into private.eva_score_v2_reader_backup
select pg_get_functiondef('public.eva_commercial_matrix(uuid,text,text,integer,text)'::regprocedure);

create or replace function public.eva_commercial_matrix(c uuid, state text, search text, page integer, risk_filter text)
returns jsonb language sql stable security definer set search_path='' set statement_timeout='5s' as $$
  with filtered as materialized (
    select x.internal_id,coalesce(x.fields->>'Company Name',x.fields->>'Name',x.internal_id) name
    from private.eva_intelligence_customers(c,null) x
    where (state='all' or (state='inactive')=
      (regexp_replace(lower(btrim(coalesce(x.fields->>'CAD Territory',''))),'\s*-\s*','-','g') in ('inactiva','inactivo-fd')))
      and strpos(lower(concat_ws(' ',x.fields->>'Company Name',x.fields->>'Name',x.fields->>'Sales Rep',
        x.fields->>'CAD Territory',x.fields->>'Customer Location',x.fields->>'Terms',x.internal_id)),
        lower(left(coalesce(search,''),120)))>0
  ), scored as (
    select x.internal_id id,x.name,commercial.score commercial,
      case when (f.metrics->>'verified')::boolean and (f.metrics->>'fresh')::boolean
        and (f.policy_version<>2 or exists(select from private.eva_intelligence_policies v
          where (v.company_id,v.model,v.version)=(c,'financial',2) and v.approved_at<=now()))
        and (f.metrics->>'capture_at')::timestamptz>=now()-make_interval(hours=>(p.settings->>'maximum_capture_hours')::integer)
      then (f.metrics->>'score')::integer end score
    from filtered x
    join lateral (
      select z.score from private.eva_intelligence_snapshots z
      join private.eva_intelligence_policies cp on (cp.company_id,cp.model,cp.version)=(z.company_id,z.model,z.policy_version)
      where (z.company_id,z.model,z.customer_id)=(c,'commercial',x.internal_id) and cp.approved_at<=now()
      order by z.evaluated_at desc,z.policy_version desc,z.source_run_id desc limit 1
    ) commercial on true
    left join private.eva_score_current f on (f.company_id,f.customer_id)=(c,x.internal_id)
    left join private.eva_score_policy p on p.version=f.policy_version
  ), matched as materialized (
    select id,name,commercial,score from scored
    where risk_filter is null or risk_filter='Todos' or risk_filter=case
      when score is null or score not between 0 and 100 then 'Pendiente de evaluación financiera'
      when commercial>=75 and score>=75 then 'Estratégico saludable'
      when commercial>=75 and score<60 then 'Estratégico en riesgo'
      else 'Seguimiento' end
  ), visible as (
    select * from matched order by name,id limit 100 offset (greatest(0,least(coalesce(page,0),10000))*100)
  )
  select jsonb_build_object('matched',(select count(*) from matched),
    'rows',coalesce((select jsonb_agg(to_jsonb(v) order by v.name,v.id) from visible v),'[]'::jsonb));
$$;

notify pgrst,'reload schema';
commit;
