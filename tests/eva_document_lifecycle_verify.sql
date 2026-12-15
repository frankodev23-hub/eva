\set ON_ERROR_STOP on
begin;
set local statement_timeout='120s';
do $$
declare
  c uuid; owner_id uuid; lease uuid:=gen_random_uuid(); copy_id text:='999999999999999';
  outcome jsonb; evidence jsonb;
  old_job uuid; old_run uuid; new_job uuid; new_run uuid;
  before_rows int; after_rows int; before_cents bigint; after_cents bigint;
  before_finance int; history_lines int; before_check jsonb; after_check jsonb;
begin
  if current_setting('cron.launch_active_jobs',true) is distinct from 'off' then
    raise exception 'Requires isolated restore';
  end if;
  select company_id into strict c from eva_sync.invoices where internal_id='17885872'
    and payload->>'document_number'='INV370050' and payload->>'amount_remaining'='464.11';
  select m.user_id into strict owner_id from public.company_members m
    join public.company_roles r on (r.company_id,r.id)=(m.company_id,m.role_id)
    where m.company_id=c and m.active and r.access_level='owner' limit 1;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  insert into eva_sync.scheduler_pilot(company_id,lease_id,expires_at) values(c,lease,now()+interval '10 minutes')
    on conflict(company_id) do update set lease_id=excluded.lease_id,expires_at=excluded.expires_at;
  insert into eva_sync.document_feed values(c,'5616726',owner_id,'America/New_York',true,true);
  if has_function_privilege('anon','public.ev_ingest_document_deletions(uuid,uuid,jsonb)','EXECUTE')
    or has_table_privilege('authenticated','eva_sync.document_events','SELECT') then raise exception 'Audit permission exposure'; end if;
  begin
    perform public.ev_ingest_document_deletions(gen_random_uuid(),lease,'[]');
    raise exception 'Unauthorized company accepted';
  exception when insufficient_privilege then null; end;

  -- Reproduce the known positive and negative publication times after the backup.
  insert into eva_sync.sync_jobs(company_id,source,mode,status) values(c,'openInvoices','all','succeeded') returning id into old_job;
  insert into eva_sync.sync_jobs(company_id,source,mode,status) values(c,'openInvoices','all','succeeded') returning id into new_job;
  insert into eva_sync.sync_runs(company_id,job_id,source,status,expected_rows,received_rows,started_at,finished_at)
    values(c,old_job,'openInvoices','validated',1942,1942,'2026-12-10 19:15:17+00','2026-12-10 19:15:18+00') returning id into old_run;
  insert into eva_sync.sync_runs(company_id,job_id,source,status,expected_rows,received_rows,started_at,finished_at)
    values(c,new_job,'openInvoices','validated',1993,1993,'2026-12-10 22:58:59+00','2026-12-10 22:59+00') returning id into new_run;
  insert into eva_sync.publication_history(company_id,source,run_id,published_at,result)
    values(c,'openInvoices',old_run,'2026-12-10 19:15:18+00','{}');
  insert into eva_sync.publication_pilot(company_id,source,run_id,published_at,result)
    values(c,'openInvoices',new_run,'2026-12-10 22:59+00','{"missing_retained":1}')
    on conflict(company_id,source) do update set run_id=excluded.run_id,published_at=excluded.published_at,result=excluded.result;
  insert into eva_sync.open_balance_seen(company_id,source,internal_id,last_seen_run,modified,amount_paid,amount_remaining)
    values(c,'openInvoices','17885872',old_run,'2026-12-04 14:41:00','0','464.11')
    on conflict(company_id,source,internal_id) do update set last_seen_run=excluded.last_seen_run,modified=excluded.modified;
  evidence:='[{"deleted_local":"2026-12-10T16:31:00","precision":"minute","type":"Invoice","name":"Invoice #INV370050","context":"UI","actor":"Synthetic tester"}]';

  update eva_sync.customer_balances set payload=jsonb_set(payload,'{balance}','"0.00"')
    where company_id=c and customer_id='26037';
  before_check:=public.ev_financial_check(c,lease);
  select count(*) into before_finance from public.load_customer_financial_summary(c,'26037') f
    cross join lateral jsonb_array_elements(f.documents) d where d->>'id'='17885872';
  if before_finance<>1 then raise exception 'Expected fixture in customer accounts receivable'; end if;
  select count(*) into history_lines from eva_compact.sales_details_line where company_id=c and doc=17885872;
  if history_lines<>21 then raise exception 'Expected compact fixture'; end if;
  while not eva_compact.step_eva_compact_month(c,'2026-12-01',7) loop end loop;
  perform eva_compact.index_eva_reporting_month(c,'2026-12-01');
  select count(*),sum((invoice->>'amount')::bigint) into before_rows,before_cents
    from eva_compact.eva_report_rows(c,'2026-12-01','2026-12-10');
  if not exists(select from eva_compact.eva_report_rows(c,'2026-12-01','2026-12-10') where invoice->>'id'='17885872') then
    raise exception 'Expected invoice in dashboard rows';
  end if;

  insert into eva_sync.invoices(company_id,run_id,payload)
    select company_id,run_id,payload||jsonb_build_object('internal_id',copy_id)
    from eva_sync.invoices where company_id=c and internal_id='17885872';
  outcome:=public.ev_ingest_document_deletions(c,lease,evidence);
  if outcome->>'confirmed'<>'0' or not exists(select from eva_sync.document_events where company_id=c and decision='ambiguous')
    then raise exception 'Ambiguity did not fail closed: %',outcome; end if;
  delete from eva_sync.invoices where company_id=c and internal_id=copy_id;
  outcome:=public.ev_ingest_document_deletions(c,lease,evidence);
  if outcome->>'confirmed'<>'1' then raise exception 'Evidence not confirmed: %, %', outcome,
    (select jsonb_agg(decision) from eva_sync.document_events where company_id=c); end if;
  after_check:=public.ev_financial_check(c,lease);
  if coalesce((before_check->>'absolute')::numeric-(after_check->>'absolute')::numeric,0)<>464.11 then
    raise exception 'Reconciliation mismatch before/after: % / %',before_check->>'absolute',after_check->>'absolute';
  end if;
  outcome:=public.ev_ingest_document_deletions(c,lease,evidence);
  if outcome->>'confirmed'<>'0' or (select count(*) from eva_sync.document_events where company_id=c)<>1
    then raise exception 'Replay changed state: %',outcome; end if;
  if exists(select from public.load_customer_financial_summary(c,'26037') f
    cross join lateral jsonb_array_elements(f.documents) d where d->>'id'='17885872')
    then raise exception 'Excluded invoice still in accounts receivable'; end if;
  if exists(select from eva_compact.reporting_indexed_months where company_id=c and month_start='2026-12-01')
    then raise exception 'Affected inventory not invalidated'; end if;

  -- Rebuild from unchanged raw records, equivalent to reintroducing older evidence.
  while not eva_compact.step_eva_compact_month(c,'2026-12-01',7) loop end loop;
  perform eva_compact.index_eva_reporting_month(c,'2026-12-01');
  select count(*),sum((invoice->>'amount')::bigint) into after_rows,after_cents
    from eva_compact.eva_report_rows(c,'2026-12-01','2026-12-10');
  if before_rows-after_rows<>1 or before_cents-after_cents<>46411 or
    exists(select from eva_compact.reporting_invoice_rows where company_id=c and document_id='17885872') or
    (select count(*) from eva_compact.sales_details_line where company_id=c and doc=17885872)<>history_lines or
    not exists(select from eva_sync.invoices where company_id=c and internal_id='17885872' and payload->>'amount_remaining'='464.11')
    then raise exception 'Dashboard/export totals or originals changed unexpectedly (%, %, %, %)',before_rows,after_rows,before_cents,after_cents; end if;
  if exists(select from public.read_eva_management_invoicing(c,'2026-12-04','2026-12-04') f
    cross join lateral jsonb_array_elements(f.invoices) d where d->>'id'='17885872')
    then raise exception 'Excluded invoice in management export'; end if;
  if exists(select from eva_compact.current_sales_detail_lines where company_id=c and doc=17885872)
    or not eva_sync.product_document_excluded(c,'26037','2026-12-04','INV370050')
    or eva_sync.product_document_excluded(c,'26037','2026-12-03','INV370050')
    then raise exception 'Quantity, cost or product filtering is inconsistent'; end if;
  raise notice 'INV370050: sale rows % -> %; cents % -> %; % historical lines retained; absolute reconciliation % -> %',
    before_rows,after_rows,before_cents,after_cents,history_lines,before_check->>'absolute',after_check->>'absolute';
end $$;
rollback;
