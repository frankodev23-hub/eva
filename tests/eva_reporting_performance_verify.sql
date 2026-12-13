\set ON_ERROR_STOP on
begin;
set local plan_cache_mode='force_generic_plan';
do $test$
declare
  company uuid;
  manager uuid;
  vendor uuid;
  fixture eva_compact.reporting_invoice_rows%rowtype;
  invoice_id constant text := '999999999999997';
  month_end date;
  result jsonb;
  filters jsonb;
begin
  if current_setting('cron.launch_active_jobs',true) is distinct from 'off' then
    raise exception 'Requires an isolated restore';
  end if;

  select m.company_id,m.user_id into strict company,manager
  from public.company_members m join public.company_roles r
    on (r.company_id,r.id)=(m.company_id,m.role_id)
  where m.active and r.access_level='owner'
    and exists(select from eva_sync.document_exclusions x where x.company_id=m.company_id)
  limit 1;
  select m.user_id into strict vendor
  from public.company_members m join public.company_roles r
    on (r.company_id,r.id)=(m.company_id,m.role_id)
  where m.active and m.company_id=company and private.role_assignment(r.name)='sales'
    and exists(select from eva_compact.reporting_invoice_rows v where v.company_id=company
      and v.sale_day between '2025-01-01' and '2026-12-09'
      and private.followup_name_key(v.invoice->>'seller')=private.followup_name_key(m.sales_rep))
  limit 1;
  perform set_config('request.jwt.claim.sub',vendor::text,true);
  select v.* into strict fixture from eva_compact.reporting_invoice_rows v
  where v.company_id=company and v.sale_day between '2025-01-01' and '2026-12-09'
    and v.invoice->>'number' is not null
    and not exists(select from eva_sync.document_exclusions x where x.company_id=company
      and x.document_type='invoice' and x.internal_id=v.document_id)
    and private.followup_name_key(v.invoice->>'seller')=
      (select private.followup_name_key(m.sales_rep) from public.company_members m
       where m.company_id=company and m.user_id=vendor and m.active)
  order by v.sale_day desc limit 1;

  month_end := (fixture.month_start+interval '1 month - 1 day')::date;
  filters := jsonb_build_object('query',fixture.invoice->>'number','minimum',123456789,'maximum',123456789);
  insert into public.eva_transaction_archive_state(company_id,completed_at,starts_on,ends_on)
    values(company,clock_timestamp(),fixture.month_start,month_end)
    on conflict (company_id) do update set completed_at=excluded.completed_at;
  insert into public.eva_transaction_archive(company_id,kind,record_id,transaction_date,document)
    values(company,'invoice',invoice_id,fixture.sale_day,
      fixture.invoice||jsonb_build_object('date',fixture.sale_day,'amount',123456789));

  foreach vendor in array array[vendor,manager] loop
    perform set_config('request.jwt.claim.sub',vendor::text,true);
    if exists(select from eva_compact.eva_report_rows(company,fixture.month_start,month_end) r
      where r.invoice->>'id'=fixture.document_id) then
      raise exception 'Compact record displaced by archive still visible';
    end if;
    result := public.eva_sales_summary(company,fixture.month_start,month_end,fixture.month_start,month_end,filters);
    if (result->>'count')::integer <> 1 or (result->>'total')::numeric <> 123456789 then
      raise exception 'Archive amount altered or counted twice';
    end if;
    result := public.eva_sales_page(company,fixture.month_start,month_end,filters,'amount-desc',0);
    if jsonb_array_length(result) <> 1 or result->0->>'id' is distinct from invoice_id then
      raise exception 'Archive precedence or filter lost in pagination';
    end if;
    if public.eva_sales_page(company,fixture.month_start,month_end,filters,'amount-desc',1) <> '[]'::jsonb then
      raise exception 'Offset lost in pagination';
    end if;
  end loop;

  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  if public.eva_sales_page(company,fixture.month_start,month_end,filters,'date-desc',0) <> '[]'::jsonb
    or (public.eva_sales_summary(company,fixture.month_start,month_end,fixture.month_start,month_end,filters)->>'available')::integer <> 0 then
    raise exception 'Archive data exposed across company boundaries';
  end if;
  raise notice 'Archive precedence, exact amounts, offset and company isolation passed';
end
$test$;

do $refresh$
declare
  company uuid;
  manager uuid;
  changed date;
  unchanged jsonb;
  before_rebuild jsonb;
  after_rebuild jsonb;
  outcome jsonb;
begin
  select a.company_id,m.user_id into strict company,manager
  from public.eva_transaction_archive a
  join public.company_members m on m.company_id=a.company_id and m.active
  join public.company_roles r on (r.company_id,r.id)=(m.company_id,m.role_id)
  where a.record_id='999999999999997' and r.access_level='owner' limit 1;
  perform set_config('request.jwt.claim.sub',manager::text,true);

  insert into eva_sync.scheduler_pilot(company_id,lease_id,expires_at)
    values(company,gen_random_uuid(),clock_timestamp()+interval '1 minute')
    on conflict(company_id) do update set expires_at=excluded.expires_at;
  if eva_compact.prepare_next_eva_report()->>'status' is distinct from 'busy' then
    raise exception 'A reporting rebuild ignored the active import lease';
  end if;
  update eva_sync.scheduler_pilot set expires_at=clock_timestamp()-interval '1 second'
  where company_id=company;

  select date_trunc('month',b.date_to::timestamp)::date into strict changed
  from eva_compact.import_blocks b where b.company_id=company and b.source='salesDetails'
    and b.date_from>=date_trunc('month',b.date_to::timestamp)
    and b.date_to=date_trunc('month',b.date_to::timestamp)+interval '1 month - 1 day'
    and (select range_agg(daterange(x.date_from,x.date_to,'[]'))
        from eva_compact.import_blocks x where x.company_id=company and x.source='salesDetails'
          and x.date_from<=b.date_to and x.date_to>=date_trunc('month',b.date_to::timestamp))
        @> daterange(date_trunc('month',b.date_to::timestamp)::date,b.date_to,'[]')
  order by b.date_to desc limit 1;
  select jsonb_agg(to_jsonb(i) order by i.month_start) into unchanged
  from eva_compact.reporting_indexed_months i where i.company_id=company and i.month_start<>changed;
  update eva_compact.import_blocks b set committed_at=clock_timestamp()
  where b.company_id=company and b.source='salesDetails' and b.date_from>=changed
    and b.date_to=changed+interval '1 month - 1 day';

  before_rebuild := public.eva_sales_summary(company,changed,
    (changed+interval '1 month - 1 day')::date,changed,(changed+interval '1 month - 1 day')::date,'{}');
  if not (before_rebuild->'pending' ? changed::text) then
    raise exception 'Changed month presented as fresh';
  end if;
  for attempt in 1..40 loop
    outcome := eva_compact.prepare_next_eva_report();
    if outcome->>'month' is distinct from changed::text or outcome->>'status' not in ('progress','completed') then
      raise exception 'Selective rebuild failed: %',outcome;
    end if;
    exit when outcome->>'status'='completed';
  end loop;
  if outcome->>'status' is distinct from 'completed' then
    raise exception 'Selective rebuild did not complete';
  end if;
  after_rebuild := public.eva_sales_summary(company,changed,
    (changed+interval '1 month - 1 day')::date,changed,(changed+interval '1 month - 1 day')::date,'{}');
  if after_rebuild->'pending' ? changed::text
     or before_rebuild->'total' is distinct from after_rebuild->'total'
     or before_rebuild->'count' is distinct from after_rebuild->'count' then
    raise exception 'Rebuild altered the totals or failed to clear the invalidation';
  end if;
  if unchanged is distinct from (select jsonb_agg(to_jsonb(i) order by i.month_start)
      from eva_compact.reporting_indexed_months i where i.company_id=company and i.month_start<>changed) then
    raise exception 'Unrelated periods were rebuilt';
  end if;
  raise notice 'Active import lease, invalidation and exact selective rebuild passed';
end
$refresh$;

do $checkout$
declare
  first_company uuid;
  first_actor uuid;
  other_company uuid := gen_random_uuid();
  other_actor uuid := gen_random_uuid();
  other_role uuid := gen_random_uuid();
  result jsonb;
  iteration integer;
begin
  select c.company_id,m.user_id into strict first_company,first_actor
  from eva_sync.document_exclusions c
  join public.company_members m on m.company_id=c.company_id and m.active
  join public.company_roles r on (r.company_id,r.id)=(m.company_id,m.role_id)
  where r.access_level='owner' limit 1;
  insert into auth.users(id,email) values(other_actor,other_actor::text||'@example.invalid');
  insert into public.companies(id,name) values(other_company,'Isolated report checkout');
  insert into public.company_roles(id,company_id,name,access_level)
    values(other_role,other_company,'Owner','owner');
  insert into public.company_members(company_id,user_id,email,role_id)
    values(other_company,other_actor,other_actor::text||'@example.invalid',other_role);
  insert into eva_compact.reporting_invoice_rows(company_id,month_start,sale_day,document_id,invoice)
    values(other_company,'2025-02-01','2025-02-02','checkout-document',
      '{"id":"checkout-document","number":"TEST-CHECKOUT","customer":"Synthetic","amount":2719}');
  for iteration in 1..12 loop
    perform set_config('request.jwt.claim.sub',other_actor::text,true);
    result:=public.eva_sales_page(other_company,'2025-02-01','2025-02-28','{}','date-desc',0);
    if jsonb_array_length(result)<>1 or result->0->>'id'<>'checkout-document' then
      raise exception 'Second company did not receive its own invoice';
    end if;
    if public.eva_sales_page(first_company,'2025-01-01','2026-12-09','{}','date-desc',0)<>'[]'::jsonb then
      raise exception 'A reused session exposed the first company';
    end if;
    perform set_config('request.jwt.claim.sub',first_actor::text,true);
    if public.eva_sales_page(other_company,'2025-02-01','2025-02-28','{}','date-desc',0)<>'[]'::jsonb then
      raise exception 'A reused session exposed the second company';
    end if;
    if current_setting('plan_cache_mode')<>'force_generic_plan' then
      raise exception 'Scoped plan configuration leaked to its caller';
    end if;
  end loop;
  raise notice 'Reused backend preserved positive and negative company access and restored the caller plan setting';
end
$checkout$;
rollback;
