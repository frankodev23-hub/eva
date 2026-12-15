begin;
create table private.eva_score_policy (
  version integer primary key,
  effective_at timestamptz not null default now(),
  settings jsonb not null
);
insert into private.eva_score_policy(version,settings) values (1,'{
 "months":12,"recent_days":90,"minimum_documents":5,"minimum_coverage":35,"maximum_capture_hours":48,
 "factors":[
   ["timeliness","Puntualidad de pagos",30,"Porcentaje de obligaciones liquidadas a tiempo con aplicaciones verificadas. Sin cobertura suficiente."],
   ["overdue","Proporción de deuda vencida",20,"100 × (1 − saldo vencido / saldo abierto). Usa vencimientos oficiales."],
   ["age","Antigüedad de facturas vencidas",15,"100 × max(0, 1 − días de atraso ponderados por saldo vencido / 120). Si hay facturas vigentes evaluables y ninguna vencida, 100."],
   ["history","Comportamiento histórico de pagos",15,"Pendiente de validar el historial completo de aplicaciones y créditos."],
   ["debt","Evolución de deuda",10,"Pendiente de snapshots comparables de deuda."],
   ["promises","Cumplimiento de promesas",5,"Pendiente de vincular promesas con liquidaciones verificadas."],
   ["incidents","Incidencias verificadas",5,"Pendiente de cobertura de incidencias confirmadas." ]
 ],
 "bands":[[90,"Excelente","excellent"],[75,"Saludable","healthy"],[60,"Estable","stable"],[40,"En observación","watch"],[20,"Riesgo alto","high"],[0,"Crítico","critical"]]
}');
create table private.eva_score_current (
  company_id uuid not null, customer_id text not null, policy_version integer not null references private.eva_score_policy,
  evaluated_at timestamptz not null, metrics jsonb not null, primary key(company_id,customer_id)
);
create table private.eva_score_history (
  company_id uuid not null, customer_id text not null, business_day date not null,
  policy_version integer not null references private.eva_score_policy, evaluated_at timestamptz not null, metrics jsonb not null,
  primary key(company_id,customer_id,business_day,policy_version)
);
create table private.eva_score_queue (
  company_id uuid not null, customer_id text not null, requested_at timestamptz not null default now(),
  primary key(company_id,customer_id)
);
create index eva_score_queue_order on private.eva_score_queue(company_id,requested_at,customer_id);
alter table private.eva_score_policy enable row level security;
alter table private.eva_score_current enable row level security;
alter table private.eva_score_history enable row level security;
alter table private.eva_score_queue enable row level security;
revoke all on private.eva_score_policy,private.eva_score_current,private.eva_score_history,private.eva_score_queue from public,anon,authenticated,service_role;

create function private.eva_score_current_metrics(open_amount numeric, late_amount numeric, age numeric, samples integer, verified boolean, fresh boolean, policy jsonb)
returns jsonb language sql immutable set search_path='' as $$
  with values_by_factor as (
    select case when samples>0 and open_amount>0 and fresh then greatest(0,least(100,100*(1-late_amount/open_amount))) end ratio,
      case when samples>0 and open_amount>0 and fresh then greatest(0,least(100,100*(1-age/120))) end aging
  ), weighted as (
    select ratio,aging,
      case when ratio is null then 0 else (select (f->>2)::numeric from jsonb_array_elements(policy->'factors') f where f->>0='overdue') end w_ratio,
      case when aging is null then 0 else (select (f->>2)::numeric from jsonb_array_elements(policy->'factors') f where f->>0='age') end w_age
    from values_by_factor
  )
  select jsonb_build_object(
    'score',case when verified and samples >= (policy->>'minimum_documents')::integer and w_ratio+w_age >= (policy->>'minimum_coverage')::numeric
      then round((ratio*w_ratio+aging*w_age)/nullif(w_ratio+w_age,0)) end,
    'confidence',case when verified then w_ratio+w_age else 0 end,
    'open',open_amount,'overdue',late_amount,'age',age,'documents',samples,'verified',verified,'fresh',fresh,
    'factors',jsonb_build_object('overdue',round(ratio,2),'age',round(aging,2)),
    'commercial',null
  ) from weighted
$$;
revoke all on function private.eva_score_current_metrics(numeric,numeric,numeric,integer,boolean,boolean,jsonb) from public;

create function public.eva_score_enqueue(c uuid, after_customer text default '', take integer default 200)
returns table(last_customer text,queued integer) language sql security definer set search_path='' as $$
  with candidates as materialized (
    select internal_id from public.customers where company_id=c and internal_id>after_customer
    order by internal_id limit greatest(1,least(coalesce(take,200),500))
  ), scheduled as (
    insert into private.eva_score_queue(company_id,customer_id) select c,internal_id from candidates
    on conflict do nothing returning customer_id
  ) select (select max(internal_id) from candidates),(select count(*)::integer from scheduled)
$$;

create function public.eva_score_process(c uuid, take integer default 25)
returns integer language plpgsql security definer set search_path='' set statement_timeout='7s' as $$
declare current_policy private.eva_score_policy; capture record; pending record; computed jsonb;
  processed integer:=0; today date:=(now() at time zone 'America/New_York')::date;
  first_day date; verified boolean; fresh boolean;
begin
  select * into current_policy from private.eva_score_policy where effective_at<=now() order by effective_at desc,version desc limit 1;
  if not found then return 0;end if;
  first_day:=(today-make_interval(months=>(current_policy.settings->>'months')::integer))::date;
  select * into capture from eva_sync.publication_pilot where company_id=c and source='openInvoices';
  if not found then return 0;end if;
  verified:=capture.result->>'completeness_verified' is not distinct from 'true';
  fresh:=capture.published_at>=now()-make_interval(hours=>(current_policy.settings->>'maximum_capture_hours')::integer);
  for pending in select * from private.eva_score_queue where company_id=c
     order by requested_at,customer_id limit greatest(1,least(coalesce(take,25),50)) for update skip locked
  loop
    with docs as materialized (
      select i.internal_id,private.legacy_route_date(i.payload->>'due_date') due,
        coalesce(private.legacy_route_date(i.payload->>'transaction_date'),
          private.legacy_route_date(split_part(i.payload->>'created_at',' ',1))) issued,
        eva_sync.ev_numeric(i.payload->>'amount_remaining') balance
      from eva_sync.invoices i
      join eva_sync.open_balance_seen s using(company_id,internal_id)
      where i.company_id=c and i.payload->>'customer_id'=pending.customer_id and i.payload->>'currency'='USD'
        and s.source='openInvoices' and s.last_seen_run=capture.run_id
        and lower(btrim(regexp_replace(coalesce(i.payload->>'status',''),'^.*:',''))) in ('open','abierta','abierto','partially paid','parcialmente pagada')
        and not eva_sync.document_excluded(c,'invoice',i.internal_id)
    ), positive as (select * from docs where balance>0), totals as (
      select sum(balance) amount, coalesce(sum(balance) filter(where due<today),0) late,
        coalesce(sum(balance*(today-due)) filter(where due<today)/nullif(sum(balance) filter(where due<today),0),0) age,
        count(*) filter(where due is not null and issued between first_day and today)::integer samples,
        count(*) filter(where due is null) missing_dates,
        (select coalesce(jsonb_agg(internal_id),'[]') from (select internal_id from positive where due is not null order by due,internal_id limit 20) limited) evidence
      from positive
    )
    select private.eva_score_current_metrics(amount,late,age,samples,verified and missing_dates=0,fresh,current_policy.settings)
      || jsonb_build_object('period_start',first_day,'period_end',today,'capture_at',capture.published_at,'evidence',evidence,
        'missing_due',missing_dates,'open',case when fresh and (amount is not null or verified) then coalesce(amount,0) end,
        'overdue',case when fresh and (amount is not null or verified) and missing_dates=0 then late end,
        'age',case when fresh and late>0 and missing_dates=0 then round(age,1) end)
    into computed from totals;
    insert into private.eva_score_current values(c,pending.customer_id,current_policy.version,now(),computed)
      on conflict(company_id,customer_id) do update set policy_version=excluded.policy_version,evaluated_at=excluded.evaluated_at,metrics=excluded.metrics;
    insert into private.eva_score_history values(c,pending.customer_id,today,current_policy.version,now(),computed)
      on conflict(company_id,customer_id,business_day,policy_version) do nothing;
    delete from private.eva_score_queue where (company_id,customer_id)=(c,pending.customer_id);
    processed:=processed+1;
  end loop;
  return processed;
end $$;

create function public.eva_score_read(c uuid, customer text default null, state text default 'active', page integer default 0, search text default '')
returns jsonb language plpgsql stable security definer set search_path='' set statement_timeout='5s' as $$
declare response jsonb;
begin
  if not exists(select from private.eva_employee_permissions(c,auth.uid()) p where p.workspace<>'driver')
    then raise exception using errcode='42501',message='Evaluación fuera de tu acceso.';end if;
  with customers_in_scope as materialized (
    select x.internal_id,x.fields,
      regexp_replace(lower(btrim(coalesce(x.fields->>'CAD Territory',''))),'\s*-\s*','-','g') in ('inactiva','inactivo-fd') inactive
    from public.customers x where x.company_id=c and (customer is null or x.internal_id=customer)
      and private.eva_employee_customer_keys(c,auth.uid(),x.location_key,x.sales_rep_key)
  ), authorized as materialized (
    select x.internal_id,x.inactive,coalesce(x.fields->>'Company Name',x.fields->>'Name',x.internal_id) name,
      x.fields->>'Customer Location' location,x.fields->>'Sales Rep' seller,x.fields->>'CAD Territory' route,x.fields->>'Terms' terms,
      score.evaluated_at,score.policy_version,
      case when validity.current_capture then score.metrics
        else score.metrics || '{"score":null,"confidence":0,"fresh":false,"open":null,"overdue":null,"age":null,"factors":{}}'::jsonb end metrics,
      case when validity.current_capture then (score.metrics->>'score')::integer end points
    from customers_in_scope x left join private.eva_score_current score on (score.company_id,score.customer_id)=(c,x.internal_id)
    left join private.eva_score_policy recorded on recorded.version=score.policy_version
    cross join lateral (select (score.metrics->>'capture_at')::timestamptz >=
      now()-make_interval(hours=>(recorded.settings->>'maximum_capture_hours')::integer) current_capture) validity
    where customer is not null or ((state='all' or (state='inactive')=x.inactive)
      and strpos(lower(concat_ws(' ', x.fields->>'Company Name',x.fields->>'Name',x.fields->>'Sales Rep',x.fields->>'CAD Territory',
        x.fields->>'Customer Location',x.fields->>'Terms',x.internal_id)),lower(left(coalesce(search,''),120)))>0)
  ), visible as (
    select * from authorized order by points asc nulls last,name,internal_id limit 25 offset (greatest(0,least(coalesce(page,0),10000))*25)
  )
  select jsonb_build_object('policy',(select to_jsonb(p) from private.eva_score_policy p where p.effective_at<=now() order by p.effective_at desc,p.version desc limit 1),
    'total',(select count(*) from customers_in_scope),'matched',(select count(*) from authorized),
    'evaluated',(select count(points) from authorized),'average',(select round(avg(points),1) from authorized),
    'bands',(select jsonb_agg(to_jsonb(b) order by b.band desc) from (
      select coalesce(case when a.points is not null then (select max((f->>0)::integer) from jsonb_array_elements(p.settings->'bands') f where (f->>0)::integer<=a.points) end,-1) band,
        count(*) count,sum((a.metrics->>'open')::numeric) exposure
      from authorized a left join private.eva_score_policy p on p.version=a.policy_version group by 1
    ) b),
    'rows',coalesce((select jsonb_agg(to_jsonb(v)||jsonb_build_object(
      'evaluated_policy',(select to_jsonb(p) from private.eva_score_policy p where p.version=v.policy_version))
      order by v.points asc nulls last,v.name,v.internal_id) from visible v),'[]'),
    'history',case when customer is not null then (select coalesce(jsonb_agg(to_jsonb(h) order by h.business_day),'[]') from (
      select z.business_day,z.policy_version,(z.metrics->>'score')::integer score from private.eva_score_history z
      where z.company_id=c and z.customer_id=customer and exists(select from customers_in_scope)
      order by z.business_day desc,z.policy_version desc limit 365
    ) h) end) into response;
  return response;
end $$;
revoke all on function public.eva_score_read(uuid,text,text,integer,text),
 public.eva_score_enqueue(uuid,text,integer),public.eva_score_process(uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.eva_score_read(uuid,text,text,integer,text) to authenticated;
grant execute on function public.eva_score_enqueue(uuid,text,integer),public.eva_score_process(uuid,integer) to service_role;
notify pgrst,'reload schema';
commit;
