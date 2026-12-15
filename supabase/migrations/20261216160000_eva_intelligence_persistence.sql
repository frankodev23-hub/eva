begin;
set local lock_timeout = '2s';

create table private.eva_intelligence_policies (
  company_id uuid not null references public.companies(id),
  model text not null check (model in ('commercial','financial')),
  version integer not null check (version > 0),
  approved_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  rules jsonb not null check (jsonb_typeof(rules)='object'),
  primary key (company_id,model,version)
);

create table private.eva_intelligence_snapshots (
  company_id uuid not null,
  model text not null,
  policy_version integer not null,
  customer_id text not null,
  source_run_id uuid not null,
  period_start date not null,
  period_end date not null check (period_end>period_start),
  evaluated_at timestamptz not null default clock_timestamp(),
  score smallint not null check (score between 0 and 100),
  coverage numeric(5,2) not null check (coverage between 0 and 100),
  factors jsonb not null check (jsonb_typeof(factors)='object'),
  reliability text not null,
  provisional boolean not null,
  basis jsonb not null check (jsonb_typeof(basis)='object'),
  primary key (company_id,model,customer_id,source_run_id,policy_version),
  foreign key (company_id,model,policy_version)
    references private.eva_intelligence_policies(company_id,model,version),
  check ((model='commercial' and reliability='commercial_projection') or
    (model='financial' and reliability in ('reconciled','certified') and coverage>=35)),
  check (reliability<>'reconciled' or provisional)
);
create index eva_intelligence_snapshots_latest
  on private.eva_intelligence_snapshots(company_id,model,customer_id,evaluated_at desc);

create table private.eva_intelligence_queue (
  company_id uuid not null,
  model text not null,
  policy_version integer not null,
  customer_id text not null,
  source_run_id uuid not null,
  queued_at timestamptz not null default clock_timestamp(),
  processed_at timestamptz,
  primary key (company_id,model,policy_version,customer_id,source_run_id),
  foreign key (company_id,model,policy_version)
    references private.eva_intelligence_policies(company_id,model,version)
);
create index eva_intelligence_queue_pending
  on private.eva_intelligence_queue(company_id,model,queued_at) where processed_at is null;

create table private.eva_intelligence_alerts (
  company_id uuid not null,
  policy_version integer not null,
  customer_id text not null,
  model text generated always as ('financial') stored,
  source_run_id uuid not null,
  event_type text not null check (event_type in ('deterioro','recuperación','deuda vencida','incidencia verificada')),
  recipient_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (company_id,policy_version,customer_id,source_run_id,event_type,recipient_id),
  foreign key (company_id,model,customer_id,source_run_id,policy_version)
    references private.eva_intelligence_snapshots(company_id,model,customer_id,source_run_id,policy_version)
);

alter table private.eva_intelligence_policies enable row level security;
alter table private.eva_intelligence_snapshots enable row level security;
alter table private.eva_intelligence_queue enable row level security;
alter table private.eva_intelligence_alerts enable row level security;
revoke all on private.eva_intelligence_policies,private.eva_intelligence_snapshots,
  private.eva_intelligence_queue,private.eva_intelligence_alerts from public,anon,authenticated,service_role;

-- Bounded display batch. The caller supplies customer IDs, never an entitlement or a role.
create function public.eva_commercial_read(c uuid, customers text[])
returns table(customer_id text, score smallint, policy_version integer, period_start date,
  period_end date, evaluated_at timestamptz, provisional boolean)
language plpgsql stable security definer set search_path='' set statement_timeout='5s' as $$
begin
  if auth.uid() is null or not exists (
    select from private.eva_employee_permissions(c,auth.uid()) p where p.workspace<>'driver'
  ) then
    raise exception using errcode='42501',message='Commercial evaluation outside your access.';
  end if;
  if cardinality(customers)>100 then
    raise exception using errcode='22023',message='Commercial evaluation batches allow up to 100 customers.';
  end if;
  return query
    select x.internal_id,s.score,s.policy_version,s.period_start,s.period_end,s.evaluated_at,s.provisional
    from public.customers x
    join lateral (
      select z.score,z.policy_version,z.period_start,z.period_end,z.evaluated_at,z.provisional
      from private.eva_intelligence_snapshots z
      join private.eva_intelligence_policies p
        on (p.company_id,p.model,p.version)=(z.company_id,z.model,z.policy_version)
      where (z.company_id,z.model,z.customer_id)=(c,'commercial',x.internal_id)
        and p.approved_at<=now()
      order by z.evaluated_at desc,z.policy_version desc,z.source_run_id desc
      limit 1
    ) s on true
    where x.company_id=c and x.internal_id=any(customers)
      and private.eva_employee_customer_keys(c,auth.uid(),x.location_key,x.sales_rep_key);
end $$;
revoke all on function public.eva_commercial_read(uuid,text[]) from public,anon,authenticated,service_role;
grant execute on function public.eva_commercial_read(uuid,text[]) to authenticated;

create table private.eva_commercial_runs (
  company_id uuid not null references public.companies(id),
  cutoff date not null,
  source_run_id uuid not null default gen_random_uuid(),
  projection_rows integer not null check (projection_rows>0),
  projection_digest text not null check (projection_digest ~ '^[0-9a-f]{32}$'),
  evaluated integer not null default 0,
  approved_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (company_id,cutoff),
  unique (company_id,source_run_id)
);
alter table private.eva_commercial_runs enable row level security;
revoke all on private.eva_commercial_runs from public,anon,authenticated,service_role;

create function private.eva_commercial_admin(c uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and exists (
    select from private.eva_employee_permissions(c,auth.uid()) p
    join public.companies co on co.id=c
    where p.access_level in ('owner','admin') and p.workspace='management'
      and co.netsuite_account='5616726'
  )
$$;
revoke all on function private.eva_commercial_admin(uuid) from public,anon,authenticated,service_role;

create function public.eva_commercial_activate(c uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not private.eva_commercial_admin(c) then
    raise exception using errcode='42501',message='Commercial policy approval outside your access.';
  end if;
  insert into private.eva_intelligence_policies(company_id,model,version,approved_at,rules)
  values(c,'commercial',1,now(),
    '{"basis":"USD","window_days":365,"frequency_target":24,"target_share_bps":200,"weights":{"volume":25,"frequency":15,"continuity":15,"tenure":10,"growth":10,"share":10,"trend":5,"recency":10}}')
  on conflict(company_id,model,version) do nothing;
  return exists(select from private.eva_intelligence_policies p where (p.company_id,p.model,p.version)=(c,'commercial',1)
    and p.approved_at is not null);
end $$;

create function public.eva_commercial_evaluate(c uuid, cutoff_day date, expected_rows integer, expected_digest text)
returns jsonb language plpgsql security definer set search_path='' set statement_timeout='15s' set lock_timeout='2s' as $$
declare r private.eva_commercial_runs%rowtype;
declare result jsonb;
begin
  if not private.eva_commercial_admin(c) then
    raise exception using errcode='42501',message='Commercial evaluation outside your access.';
  end if;
  if cutoff_day is null or cutoff_day>timezone('America/New_York',now())::date
    or cutoff_day<>date_trunc('month',cutoff_day)::date
    or coalesce(expected_rows,0)<=0 or coalesce(expected_digest,'') !~ '^[0-9a-f]{32}$' then
    raise exception using errcode='22023',message='A reviewed closed projection is required.';
  end if;
  if not exists(select from private.eva_intelligence_policies p where (p.company_id,p.model,p.version)=(c,'commercial',1)
    and p.approved_at<=clock_timestamp()) then
    raise exception using errcode='55000',message='Commercial policy is pending approval.';
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended(c::text||':commercial',0)) then
    raise exception using errcode='55P03',message='A commercial evaluation is already running.';
  end if;
  select * into r from private.eva_commercial_runs x where (x.company_id,x.cutoff)=(c,cutoff_day);
  if found then
    if (r.projection_rows,r.projection_digest) is distinct from (expected_rows,expected_digest) then
      raise exception using errcode='22023',message='This period already has a different recorded projection.';
    end if;
    return jsonb_build_object('run_id',r.source_run_id,'evaluated',r.evaluated);
  end if;

  with docs as materialized (
    select i.document_id::text doc,h.customer_id::text customer,i.sale_day,(i.invoice->>'amount')::numeric amount,
      d.value currency
    from eva_compact.reporting_invoice_rows i
    left join eva_compact.sales_details_header h on h.company_id=i.company_id
      and h.doc=case when i.document_id ~ '^[1-9][0-9]{0,17}$' then i.document_id::bigint end
    left join eva_compact.dictionary d on (d.company_id,d.id)=(h.company_id,h.currency)
    where i.company_id=c and i.sale_day>=cutoff_day-455 and i.sale_day<cutoff_day
  ), evidence as (
    select count(*) n,count(distinct doc) unique_docs,
      count(*) filter(where customer is null or currency is distinct from 'USD'
        or amount is null or amount<>round(amount,2)) invalid,
      md5(string_agg(jsonb_build_array(doc,customer,sale_day,amount,currency)::text,E'\n' order by doc)) digest
    from docs
  ), monthly as (
    select count(*) missing from generate_series(date_trunc('month',cutoff_day-455)::date,
      cutoff_day-interval '1 month','1 month') m
    where not exists(select from eva_compact.sales_reporting_months g
      where g.company_id=c and g.month_start=m::date and g.block_count>0)
  ), run as (
    insert into private.eva_commercial_runs(company_id,cutoff,projection_rows,projection_digest,approved_by)
    select c,cutoff_day,expected_rows,expected_digest,auth.uid()
    from evidence cross join monthly where n=expected_rows and n=unique_docs and invalid=0 and digest=expected_digest and missing=0
    returning source_run_id
  ), sales as (
    select customer,sum(amount) filter(where sale_day>=cutoff_day-365) annual,
      count(*) filter(where sale_day>=cutoff_day-365) invoices,
      count(distinct date_trunc('month',sale_day)) filter(where sale_day>=cutoff_day-365) months,
      sum(amount) filter(where sale_day>=cutoff_day-90) recent,
      sum(amount) filter(where sale_day>=cutoff_day-180 and sale_day<cutoff_day-90) preceding,
      sum(amount) filter(where sale_day<cutoff_day-365) prior_year,max(sale_day) last_sale
    from docs group by customer
  ), cohort as (
    select percentile_disc(0.9) within group(order by annual) p90,sum(annual) total
    from sales where annual>0
  ), factors as (
    select x.internal_id,
      trunc(least(100,100*a.annual/k.p90),2) volume,
      least(100,100.0*a.invoices/24) frequency,100.0*a.months/12 continuity,
      least(100,100.0*(cutoff_day-left(x.fields->>'Date Created',10)::date)/730) tenure,
      trunc(least(100,50*coalesce(a.recent,0)/a.prior_year),2) growth,
      trunc(least(100,100*a.annual/(k.total*0.02)),2) share,
      trunc(least(100,50*coalesce(a.recent,0)/a.preceding),2) trend,
      greatest(0,100-100.0*(cutoff_day-a.last_sale)/180) recency
    from public.customers x join sales a on a.customer=x.internal_id cross join cohort k
    where x.company_id=c and a.annual>0 and a.prior_year>0 and a.preceding>0 and coalesce(a.recent,0)>=0
      and cutoff_day-left(x.fields->>'Date Created',10)::date>=365
  ), persisted as (
    insert into private.eva_intelligence_snapshots(company_id,model,policy_version,customer_id,source_run_id,
      period_start,period_end,score,coverage,factors,reliability,provisional,basis)
    select c,'commercial',1,f.internal_id,run.source_run_id,cutoff_day-365,cutoff_day,
      round((25*volume+15*frequency+15*continuity+10*tenure+10*growth+10*share+5*trend+10*recency)/100),
      100,to_jsonb(f)-'internal_id','commercial_projection',false,jsonb_build_object('currency','USD')
    from factors f cross join run
    returning 1
  )
  select jsonb_build_object('run_id',run.source_run_id,'evaluated',(select count(*) from persisted)) into result from run;
  if result is null then
    raise exception using errcode='22023',message='Projection coverage, identifiers, currency or fingerprint did not match the reviewed source.';
  end if;
  update private.eva_commercial_runs x set evaluated=(result->>'evaluated')::integer where (x.company_id,x.cutoff)=(c,cutoff_day);
  return result;
end $$;

create function public.eva_commercial_history(c uuid, customer text)
returns table(score smallint, policy_version integer, period_start date, period_end date, evaluated_at timestamptz)
language sql stable security definer set search_path='' set statement_timeout='5s' as $$
  select z.score,z.policy_version,z.period_start,z.period_end,z.evaluated_at
  from public.eva_commercial_read(c,array[customer]) scoped
  join private.eva_intelligence_snapshots z on (z.company_id,z.model,z.customer_id)=(c,'commercial',scoped.customer_id)
  join private.eva_intelligence_policies p on (p.company_id,p.model,p.version)=(z.company_id,z.model,z.policy_version)
  where p.approved_at<=now()
  order by z.period_end desc,z.policy_version desc,z.evaluated_at desc
  limit 365
$$;
revoke all on function public.eva_commercial_activate(uuid),public.eva_commercial_evaluate(uuid,date,integer,text),
  public.eva_commercial_history(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.eva_commercial_activate(uuid),public.eva_commercial_evaluate(uuid,date,integer,text),
  public.eva_commercial_history(uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;
