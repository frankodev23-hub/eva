begin;
create table if not exists private.eva_201_release_gates(
  company_id uuid primary key references public.companies(id),
  rolling_year boolean not null default false,
  verified_history boolean not null default false,
  extra_receipts boolean not null default false,
  check (not verified_history or rolling_year)
);
alter table private.eva_201_release_gates enable row level security;
revoke all on private.eva_201_release_gates from public,anon,authenticated,service_role;
insert into private.eva_201_release_gates(company_id)
select id from public.companies where netsuite_account='5616726' and lower(btrim(name))='cad import inc'
on conflict(company_id) do nothing;

create table private.eva_financial_company_timezone(
  company_id uuid primary key references public.companies(id),
  zone text not null
);
revoke all on private.eva_financial_company_timezone from public,anon,authenticated,service_role;
insert into private.eva_financial_company_timezone
select id,'America/New_York' from public.companies where netsuite_account='5616726' and lower(btrim(name))='cad import inc';

create function private.eva_financial_period_at(c uuid, evaluated_at timestamptz)
returns table(first_day date,last_day date,zone text)
language sql stable set search_path='' as $$
  select (d.eval_day-interval '12 months')::date,d.eval_day,z.name::text
  from private.eva_financial_company_timezone t
  join pg_timezone_names z on z.name=t.zone
  cross join lateral (select (evaluated_at at time zone z.name)::date as eval_day) d
  where t.company_id=c
$$;
revoke all on function private.eva_financial_period_at(uuid,timestamptz) from public,anon,authenticated,service_role;

create table private.eva_financial_period_rollback(signature regprocedure primary key,definition text not null);
revoke all on private.eva_financial_period_rollback from public,anon,authenticated,service_role;
do $patch$
declare
  original text:=pg_get_functiondef('public.eva_score_v2_step(uuid,uuid,integer)'::regprocedure);
  anchor constant text:='reference_day:=(evidence.published_at at time zone ''America/New_York'')::date;';
  entrypoint constant text:='public.eva_score_v2_step(';
  guard constant text:=' perform public.ev_stage_authorize(c);';
  period constant text:='from_day:=(reference_day-make_interval(months=>(settings->>''months'')::int))::date;';
begin
  if strpos(original,anchor)=0 or strpos(original,period)=0 or strpos(original,guard)=0 then
    raise exception 'Expected EVA Score v2 date calculation was not found';
  end if;
  insert into private.eva_financial_period_rollback
  values('public.eva_score_v2_step(uuid,uuid,integer)'::regprocedure,original);
  execute replace(original,entrypoint,'private.eva_score_v2_before_rolling(');
  revoke all on function private.eva_score_v2_before_rolling(uuid,uuid,integer) from public,anon,authenticated,service_role;
  execute replace(replace(replace(original,guard,guard||$sql$
    if not exists(select from private.eva_201_release_gates where company_id=c and rolling_year) then
      return private.eva_score_v2_before_rolling(c,h,take);
    end if;
$sql$),anchor,$sql$
    select w.first_day,w.last_day into from_day,reference_day
    from private.eva_financial_period_at(c,now()) w;
    if not found then return 0; end if;
$sql$),period,'');
end
$patch$;
do $matrix$
declare
  signature constant regprocedure := 'public.eva_commercial_matrix_filtered(uuid,text,text,integer,text,jsonb)';
  original text := pg_get_functiondef(signature);
  raw constant text := 'f.evaluated_at financial_date,f.metrics->>''reliability'' reliability,';
  visible constant text := 'case when score is not null then financial_date end as evaluated_at,';
begin
  if strpos(original,raw)=0 or strpos(original,visible)=0 then raise exception 'Expected matrix projection was not found'; end if;
  insert into private.eva_financial_period_rollback values(signature,original);
  execute replace(replace(original,raw,raw||'f.metrics->>''period_start'' raw_period_start,f.metrics->>''period_end'' raw_period_end,'),
    visible,visible||'case when score is not null then raw_period_start end as period_start,case when score is not null then raw_period_end end as period_end,');
end
$matrix$;
notify pgrst,'reload schema';
commit;
