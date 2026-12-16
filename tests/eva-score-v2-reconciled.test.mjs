import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
import {coordinatedRecovery} from "./financial-coordination-fixture.mjs";
const read=name=>readFile(new URL("../"+name,import.meta.url),"utf8");

test("v2 scores only approved recent run-bound evidence, preserves Commercial and deduplicates alerts",async t=>{
  const db=new PGlite();
  const c="32a84624-e9e4-45da-af42-e9446f8f45a9";
  const h="00000000-0000-4000-8000-000000000011";
  const r="00000000-0000-4000-8000-000000000012";
  const owner="00000000-0000-4000-8000-000000000013";
  const driver="00000000-0000-4000-8000-000000000014";
  const settings={months:12,maximum_capture_hours:48,minimum_documents:5,minimum_coverage:35,
    factors:[["overdue","Overdue",20],["age","Aging",15]]};
  try{
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema private; create schema eva_sync; create schema auth;
      create function auth.uid() returns uuid language sql as $$ select current_setting('test.actor',true)::uuid $$;
      create table public.companies(id uuid);
      create table public.customers(company_id uuid,internal_id text,fields jsonb,location_key text,sales_rep_key text);
      create table public.company_members(company_id uuid,user_id uuid,active bool);
      create function public.eva_open_cert_score_step(uuid,uuid) returns integer language sql as $$select 0$$;
      create function public.ev_stage_authorize(uuid) returns void language sql as $$select null::void$$;
      create function private.eva_open_cert_lease(uuid,uuid) returns boolean language sql as $$select $2='${h}'$$;
      create function private.legacy_route_date(text) returns date language sql as $$ select nullif($1,'')::date $$;
      create function eva_sync.document_excluded(uuid,text,text) returns boolean language sql as $$select false$$;
      create function private.eva_employee_permissions(uuid,uuid)
        returns table(workspace text,access_level text,locations text[],collections boolean,sales_rep_key text)
        language sql as $$select case when $2='${owner}' then 'management' else 'driver' end,
          case when $2='${owner}' then 'owner' else 'employee' end,array['NJ'],false,'rep'$$;
      create function private.eva_intelligence_customers(uuid,text) returns setof public.customers
        language sql as $$select * from public.customers where company_id=$1 and ($2 is null or internal_id=$2) and auth.uid()='${owner}'$$;
      create table eva_sync.publication_history(company_id uuid,source text,run_id uuid,published_at timestamptz,result jsonb);
      create table private.eva_open_cert_attempts(company_id uuid,run_id uuid,published_at timestamptz,finished_at timestamptz,
        evidence jsonb,reasons text[],certified_at timestamptz,attestation jsonb);
      create table private.eva_score_policy(version int primary key,effective_at timestamptz,settings jsonb);
      create table private.eva_intelligence_policies(company_id uuid,model text,version int,rules jsonb,approved_at timestamptz);
      create table private.eva_intelligence_queue(company_id uuid,model text,policy_version int,customer_id text,source_run_id uuid,
        processed_at timestamptz,primary key(company_id,model,policy_version,customer_id,source_run_id));
      create table private.eva_intelligence_snapshots(company_id uuid,model text,policy_version int,customer_id text,source_run_id uuid,
        period_start date,period_end date,score smallint,coverage numeric,factors jsonb,reliability text,provisional bool,basis jsonb,
        evaluated_at timestamptz default now(),primary key(company_id,model,policy_version,customer_id,source_run_id));
      create table private.eva_score_history(company_id uuid,customer_id text,business_day date,policy_version int,evaluated_at timestamptz,
        metrics jsonb,primary key(company_id,customer_id,business_day,policy_version));
      create table private.eva_score_current(company_id uuid,customer_id text,policy_version int,evaluated_at timestamptz,metrics jsonb,
        primary key(company_id,customer_id));
      create table private.eva_intelligence_alerts(company_id uuid,policy_version int,customer_id text,source_run_id uuid,event_type text,
        recipient_id uuid,created_at timestamptz default now(), primary key(company_id,policy_version,customer_id,source_run_id,event_type,recipient_id));
      insert into public.companies values('${c}');
      insert into public.customers values('${c}','10','{"Name":"A"}','NJ','rep'),('${c}','20','{"Name":"B"}','NJ','rep');
      insert into public.company_members values('${c}','${owner}',true),('${c}','${driver}',true);
    `);
    const v1=await read("supabase/migrations/20261216140000_eva_financial_score.sql");
    const from=v1.indexOf("create function private.eva_score_current_metrics");
    await db.exec(v1.slice(from,v1.indexOf("revoke all",from)));
    await db.query("insert into private.eva_score_policy values(1,now(),$1)",[JSON.stringify(settings)]);
    await db.exec(await read("supabase/migrations/20261216176000_eva_score_v2_reconciled.sql"));
    const time=(await db.query(`select now() at time zone 'America/New_York' as clock,
      ((now() at time zone 'America/New_York')::date-65)::text due,
      ((now() at time zone 'America/New_York')::date-100)::text issued`)).rows[0];
    const document=(id,customer)=>[id,"3","USD","10000","2000","8000","last-update",customer,time.due,time.issued];
    const manifests=[{}, {documents:[...Array.from({length:5},(_,i)=>document(String(i+1),"10")),document("6","20")]}, {}, {}];
    await db.query("insert into private.eva_open_cert_attempts values($1,$2,now(),now(),$3,array['independent_attestation_pending'],null,null)",
      [c,r,JSON.stringify(manifests)]);
    const run=()=>db.query("select public.eva_score_v2_step($1,$2) n",[c,h]).then(result=>result.rows[0].n);
    assert.equal(await run(),0);
    await db.exec("update private.eva_intelligence_policies set approved_at=now()");
    assert.equal(await run(),0);
    await db.query(`insert into eva_sync.publication_history select company_id,'openInvoices',run_id,published_at,
      '{"missing_retained":3,"completeness_verified":false}' from private.eva_open_cert_attempts`);
    assert.equal(await run(),0);
    assert.equal((await db.query("select count(*) as n from private.eva_score_current")).rows[0].n,0);
    await db.exec("update eva_sync.publication_history set result=jsonb_set(result,'{missing_retained}','0')");
    await db.query(`insert into private.eva_intelligence_snapshots
      select $1::uuid,'financial',2,'10','00000000-0000-4000-8000-000000000099'::uuid,
       ((now() at time zone 'America/New_York')::date-1-interval '12 months')::date,
       (now() at time zone 'America/New_York')::date-1,90,35,'{}'::jsonb,'reconciled',true,'{"documents":5}'::jsonb,now()-interval '1 day'
      union all select $1::uuid,'commercial',1,'10','00000000-0000-4000-8000-000000000098'::uuid,
        current_date-365,current_date,57,100,'{}'::jsonb,'commercial_projection',false,'{}'::jsonb,now()`,[c]);
    assert.equal(await run(),2);
    assert.equal(await run(),0);
    const rows=(await db.query("select customer_id,metrics from private.eva_score_current order by customer_id")).rows;
    assert.equal(rows[0].metrics.confidence,35);
    assert.ok(rows[0].metrics.score<50);
    assert.equal(rows[0].metrics.provisional,true);
    assert.equal(rows[1].metrics.score,null);
    assert.deepEqual((await db.query("select recipient_id,event_type from private.eva_intelligence_alerts")).rows,[{recipient_id:owner,event_type:"deterioro"}]);
    assert.equal((await db.query("select score from private.eva_intelligence_snapshots where model='commercial'")).rows[0].score,57);
    assert.equal((await db.query("select result from eva_sync.publication_history")).rows[0].result.completeness_verified,false);
    await db.exec(`
      create function private.eva_customer_history_date(text) returns date language sql as 'select private.legacy_route_date($1)';
      create table private.eva_201_release_gates(company_id uuid primary key, rolling_year boolean, verified_history boolean);
      insert into private.eva_201_release_gates values('${c}',true,true);
      create table eva_sync.invoices(company_id uuid,internal_id text,payload jsonb);
      create table eva_sync.payment_applications(company_id uuid,payment_id text,applied_transaction_id text,line_unique_key text,applied_link_type text,payload jsonb);
      create table eva_sync.payments(company_id uuid,internal_id text,payload jsonb);
      create function private.eva_financial_period_at(uuid,timestamptz) returns table(first_day date,last_day date,zone text)
      language sql as $$select (($2 at time zone 'America/New_York')::date-interval '12 months')::date,
         ($2 at time zone 'America/New_York')::date,'America/New_York'$$;
      create function private.eva_exact_document_rows(uuid,text,text) returns table(id text,kind text,show_financial_detail boolean)
      language sql as $$select substr($2,4),'invoice',true where $1='${c}' and auth.uid()='${owner}'$$;
      create function public.eva_customer_document_page(c uuid,k text,kind text,first_day date,last_day date,page integer,filter text)
      returns table(id text,document jsonb) language sql as $$
        with source as (
          select i.internal_id id,jsonb_build_object('number',i.payload->>'document_number','amount',10000,'balance',0,'currency','USD')
            doc,(i.payload->>'transaction_date')::date issued from eva_sync.invoices i
          where i.company_id=c and i.payload->>'customer_id'=k and auth.uid()='${owner}'
        )
        select s.id,s.doc from source s where true
  order by s.issued desc nulls last,s.id
        limit 26
      $$;
      update private.eva_intelligence_policies set rules=jsonb_set(rules,'{factors}',rules->'factors'||'[[ "timeliness","Timeliness",30 ]]'::jsonb);
      insert into eva_sync.invoices
      select '${c}',g::text,jsonb_build_object('document_number','INV'||g,'customer_id','20','currency','USD',
        'status','Paid In Full','due_date',current_date-20,'transaction_date',current_date-40,
        'amount','100.00','amount_remaining','.00') from generate_series(101,106) g;
      insert into eva_sync.payments
      select '${c}',(g+1000)::text,jsonb_build_object('customer_id','20','currency','USD','status','Deposited',
        'transaction_date',current_date-case when g<=103 then 22 else 19 end) from generate_series(101,106) g;
      insert into eva_sync.payment_applications
      select '${c}',(g+1000)::text,g::text,g::text,'Payment',jsonb_build_object(
        'customer_id','20','applied_document_number','INV'||g,'applied_transaction_type','Invoice','transaction_type','Payment',
        'is_posting','Yes','exchange_rate','1.00','applied_amount',case when g=106 then '50.00' else '100.00' end,
        'payment_date',current_date-case when g<=103 then 22 else 19 end) from generate_series(101,106) g;
    `);
    await db.exec(await read("supabase/migrations/20261216197000_eva_invoice_application_evidence.sql"));
    await db.exec(await read("supabase/migrations/20261216202000_eva_verified_settlement_evidence.sql"));
    const nextRun="00000000-0000-4000-8000-000000000022";
    const oldDocument=document("7","20");
    oldDocument[9]="2024-01-01";
    const nextManifests=[{}, {documents:[...manifests[1].documents,oldDocument]}, {}, {}];
    await db.query("insert into private.eva_open_cert_attempts values($1,$2,now(),now(),$3,array['independent_attestation_pending'],null,null)",
      [c,nextRun,JSON.stringify(nextManifests)]);
    await db.query(`insert into eva_sync.publication_history select company_id,'openInvoices',run_id,published_at,
      '{"missing_retained":0,"completeness_verified":false}' from private.eva_open_cert_attempts where run_id=$1`,[nextRun]);
    assert.equal(await run(),2);
    const enriched=(await db.query("select metrics from private.eva_score_current where customer_id='20'")).rows[0].metrics;
    assert.equal(enriched.documents,6);
    assert.equal(enriched.history_documents,5);
    assert.equal(enriched.older_open_documents,1);
    assert.equal(enriched.open,160);
    assert.equal(enriched.factors.timeliness,60);
    assert.equal(enriched.confidence,65);
    assert.equal((await db.query("select count(*)::integer n from private.eva_intelligence_snapshots where model='commercial'")).rows[0].n,1);
    await db.query("select set_config('test.actor',$1,false)",[owner]);
    const evidence=(await db.query("select * from public.eva_customer_invoice_evidence_page($1,'20',null,null,0,'all')",[c])).rows;
    assert.equal(evidence.find(x=>x.id==="101").document.verifiedDaysLate,0);
    assert.equal(evidence.find(x=>x.id==="105").document.verifiedDaysLate,1);
    assert.equal(evidence.find(x=>x.id==="106").document.verifiedSettlementDay,null);
    assert.equal(evidence.find(x=>x.id==="106").document.observedAppliedPayments,5000);
    const historyOnly=(await db.query(`select private.eva_score_attach_timeliness(
      '{"documents":0,"verified":true,"open":null,"factors":{}}',21,3,0,rules) as metrics
      from private.eva_intelligence_policies where model='financial' and version=2`)).rows[0].metrics;
    assert.equal(historyOnly.documents,21);
    assert.equal(historyOnly.confidence,30);
    assert.equal(historyOnly.score,null);
    assert.equal(historyOnly.open,null);
    const unmatched=(await db.query(`select private.eva_score_attach_timeliness(
      '{"documents":0,"verified":true,"open":0,"factors":{}}',0,0,0,rules) as metrics
      from private.eva_intelligence_policies where model='financial' and version=2`)).rows[0].metrics;
    assert.equal(unmatched.open,0);
    assert.equal(unmatched.score,null);
    assert.equal(unmatched.confidence,0);
    await db.query(`update eva_sync.invoices set payload=payload||'{"terms":"C.O.D."}'
      where company_id=$1 and internal_id in ('104','105','106')`,[c]);
    await db.query(`update eva_sync.payments set payload=payload||jsonb_build_object('transaction_date',current_date-13)
      where company_id=$1 and internal_id='1104'`,[c]);
    await db.query(`update eva_sync.payment_applications set payload=payload||jsonb_build_object('payment_date',current_date-13)
      where company_id=$1 and payment_id='1104'`,[c]);
    await db.query(`insert into eva_sync.payment_applications
      select company_id,'credit-106',applied_transaction_id,'adjustment','Credit Memo',
      payload||'{"transaction_type":"Credit Memo","applied_amount":"50.00","is_posting":"No"}'
      from eva_sync.payment_applications where company_id=$1 and applied_transaction_id='106'`,[c]);
    const codEvidence=(await db.query("select * from public.eva_customer_invoice_evidence_page($1,'20',null,null,0,'all')",[c])).rows;
    assert.equal(codEvidence.find(x=>x.id==="104").document.verifiedDaysLate,7);
    assert.equal(codEvidence.find(x=>x.id==="105").document.verifiedDaysLate,1);
    assert.equal(codEvidence.find(x=>x.id==="106").document.verifiedSettlementDay,null);


    await db.query(`update eva_sync.invoices set payload=payload||'{"amount":".50"}'
      where company_id=$1 and internal_id='105'`,[c]);
    await db.query(`update eva_sync.payment_applications set payload=payload||'{"applied_amount":".50"}'
      where company_id=$1 and applied_transaction_id='105'`,[c]);
    const settlements=async()=> (await db.query(`select id from private.eva_verified_invoice_settlements(
      $1,'20',current_date-365,current_date) order by id`,[c])).rows.map(row=>row.id);
    assert.ok(!(await settlements()).includes("105"));
    await db.exec(await read("supabase/migrations/20261216204000_eva_settlement_decimal_evidence.sql"));
    await db.exec(await read("diagnostics/eva-settlement-decimal-evidence-verify.sql"));
    assert.ok((await settlements()).includes("105"));
    assert.ok(!(await settlements()).includes("106"));

    await db.exec(`
      create table eva_sync.publication_pilot(company_id uuid,source text,run_id uuid,published_at timestamptz,result jsonb);
      create table eva_sync.sync_runs(company_id uuid,source text,id uuid,finished_at timestamptz,status text,
        received_rows int,expected_rows int,stage_manifest text);
      create table eva_sync.customer_balances(company_id uuid,customer_id text,run_id uuid,payload jsonb);
      create table eva_sync.staging_rows(company_id uuid,run_id uuid,row_key jsonb,payload jsonb);
      create function public.eva_financial_observations(c uuid,customers text[]) returns jsonb language sql as $$
        with allowed as (select internal_id from public.customers where company_id=c and internal_id=any($2)),
        capture as (select run_id,published_at,current_date reference_day,'reconciled'::text reliability
          from eva_sync.publication_pilot where company_id=c and source='openInvoices'),
        by_customer as (select ''::text customer where false)
        select coalesce(jsonb_object_agg(customer,jsonb_build_object(
          'open',30)), '{}'::jsonb) from by_customer
      $$;
    `);
    await db.exec(await read("supabase/migrations/20261216205000_eva_verified_zero_exposure.sql"));
    await db.exec(await read("diagnostics/eva-verified-zero-exposure-verify.sql"));
    const zeroRun="00000000-0000-4000-8000-000000000033";
    const balanceRun="00000000-0000-4000-8000-000000000034";
    const otherRun="00000000-0000-4000-8000-000000000035";
    const zeroBalance={balance:".00",current_balance:"0.00",overdue_balance:"0"};
    await db.query(`insert into private.eva_open_cert_attempts values($1,$2,now(),now(),$3,array['independent_attestation_pending'],null,null)`,
      [c,zeroRun,JSON.stringify([{}, {documents:manifests[1].documents.filter(x=>x[7]==="10")}, {}, {}])]);
    await db.query(`insert into eva_sync.publication_history select company_id,'openInvoices',run_id,published_at,
      '{"missing_retained":0}' from private.eva_open_cert_attempts where run_id=$1`,[zeroRun]);
    await db.query(`insert into eva_sync.publication_pilot select * from eva_sync.publication_history where run_id=$1`,[zeroRun]);
    await db.query(`insert into eva_sync.publication_pilot values($1,'customerBalances',$2,now(),'{"rows":1}')`,[c,balanceRun]);
    await db.query(`insert into eva_sync.sync_runs values($1,'customerBalances',$2,now(),'validated',1,1,'digest')`,[c,balanceRun]);
    await db.query(`insert into eva_sync.customer_balances values($1,'20',$2,$3)`,[c,otherRun,JSON.stringify(zeroBalance)]);
    const zeroProof=()=>db.query(`select private.eva_verified_zero_exposure($1,'20',run_id,published_at) ok
      from eva_sync.publication_pilot where source='openInvoices'`,[c]).then(result=>result.rows[0].ok);
    assert.equal(await zeroProof(),false);
    await db.query(`insert into eva_sync.staging_rows values($1,$2,'["20"]',$3)`,[c,balanceRun,JSON.stringify(zeroBalance)]);
    assert.equal(await zeroProof(),true);
    await db.query(`update eva_sync.customer_balances set payload=payload-'current_balance'`);
    assert.equal(await zeroProof(),false);
    await db.query(`update eva_sync.customer_balances set payload=$1`,[JSON.stringify(zeroBalance)]);
    assert.equal(await run(),2);
    assert.equal(await run(),0);
    const zero=(await db.query("select metrics from private.eva_score_current where customer_id='20'")).rows[0].metrics;
    assert.equal(zero.zero_balance_confirmed,true);
    assert.equal(zero.open,0);
    assert.equal(zero.overdue,0);
    assert.equal(zero.confidence,65);
    assert.equal(zero.score,82);
    assert.equal((await db.query(`select public.eva_financial_observations($1,array['20','outside']) facts`,[c])).rows[0].facts["20"].open,0);
    assert.equal((await db.query(`select count(*)::int n from private.eva_intelligence_alerts where source_run_id=$1`,[zeroRun])).rows[0].n,0);
    assert.equal((await db.query(`select count(*)::int n from private.eva_intelligence_snapshots where customer_id='20' and source_run_id=$1`,[nextRun])).rows[0].n,1);
    await db.exec(await read("supabase/migrations/20261216207000_eva_financial_activity_calendar.sql"));
    await db.exec(await read("supabase/migrations/20261216208000_eva_financial_activity_worker.sql"));
    const activityStep=()=>db.query("select private.eva_score_activity_step($1,$2) n",[c,h]).then(result=>result.rows[0].n);
    assert.equal(await activityStep(),0);
    await db.exec("update private.eva_intelligence_policies set approved_at=now() where version=3");
    // Compare both real workers over the same five settlements, zero proof and date.
    await db.exec("begin");
    assert.equal(await run(),2);
    const paired=(await db.query("select metrics from private.eva_score_current where customer_id='20'")).rows[0].metrics;
    for(const field of ["source_run_id","capture_at","period_end","documents_hash","history_documents",
      "open","zero_balance_confirmed","score","confidence","factors"]) assert.deepEqual(paired[field],zero[field],field);
    await db.exec("rollback");
    await db.exec("delete from eva_sync.payment_applications where applied_transaction_id in ('104','105')");
    assert.equal(await run(),2);
    assert.equal(await activityStep(),0);
    const activity=(await db.query("select policy_version,metrics from private.eva_score_current where customer_id='20'")).rows[0];
    assert.equal(activity.policy_version,3);
    assert.equal(activity.metrics.minimum_documents,3);
    assert.equal(activity.metrics.history_documents,3);
    assert.equal(activity.metrics.confidence,65);
    assert.equal(activity.metrics.activity_state,"new");
    assert.equal((await db.query("select count(*)::int n from private.eva_score_history where customer_id='20' and policy_version=2")).rows[0].n,1);
    const readers=await read("supabase/migrations/20261216177000_eva_score_v2_read.sql");
    await db.exec(readers.slice(readers.indexOf("create or replace function public.eva_score_read"),
      readers.lastIndexOf("insert into private.eva_score_v2_reader_backup")));
    await db.exec(readers.slice(readers.indexOf("create or replace function public.eva_commercial_matrix"),
      readers.indexOf("notify pgrst")));
    await db.exec(await read("supabase/migrations/20261216199000_eva_matrix_combined_filters.sql"));
    await db.exec(await read("supabase/migrations/20261216209000_eva_financial_activity_read.sql"));
    await db.query("select set_config('test.actor',$1,false)",[owner]);
    const readCurrent=()=>db.query("select public.eva_score_read($1,'20','all',0,'') data",[c]).then(x=>x.rows[0].data);
    assert.equal((await readCurrent()).rows[0].points,activity.metrics.score);
    assert.equal((await readCurrent()).rows[0].metrics.activity_state,"new");
    assert.ok((await readCurrent()).history.some(entry=>entry.policy_version===2));
    await db.query(`insert into private.eva_intelligence_policies(company_id,model,version,rules,approved_at)
      values($1,'commercial',1,'{}',now())`,[c]);
    await db.query(`insert into private.eva_intelligence_snapshots select $1::uuid,'commercial',1,'20',$2::uuid,
      current_date-365,current_date,57,100,'{}'::jsonb,'commercial_projection',false,'{}'::jsonb,now()`,[c,zeroRun]);
    const matrix=state=>db.query(`select public.eva_commercial_matrix_filtered($1,'all','',0,'Todos',
      jsonb_build_object('activityState',$2::text)) data`,[c,state]).then(x=>x.rows[0].data);
    assert.deepEqual((await matrix("new")).rows.map(x=>[x.id,x.score,x.activity_state]),[["20",activity.metrics.score,"new"]]);
    assert.equal((await matrix("inactive")).matched,0);
    // Same customer and receipt, then partial balances and an ordinary open publication.
    const historical=async()=>{
      const row=(await readCurrent()).rows[0];
      assert.equal(row.points,null);
      assert.equal(row.metrics.pending,true);
      assert.equal(row.metrics.zero_balance_confirmed,undefined);
      assert.equal(row.metrics.open,null);
      assert.equal(row.last_evaluation.score,activity.metrics.score);
      assert.ok(row.last_evaluation.evaluated_at);
      const point=(await matrix("new")).rows[0];
      assert.equal(point.score,null);
      assert.equal(point.pending,true);
      const facts=(await db.query("select public.eva_financial_observations($1,array['20']) facts",[c])).rows[0].facts;
      assert.notEqual(facts["20"]?.zero_balance_confirmed,true);
    };
    await db.exec("update eva_sync.customer_balances set payload=payload-'current_balance'");
    await historical();
    await db.query("update eva_sync.customer_balances set payload=$1",[JSON.stringify(zeroBalance)]);
    await db.exec("update eva_sync.sync_runs set finished_at=now()-interval '49 hours'");
    await historical();
    await db.exec("update eva_sync.sync_runs set finished_at=now()");
    assert.equal((await readCurrent()).rows[0].points,activity.metrics.score);
    await db.query("update eva_sync.publication_pilot set run_id=$1 where source='openInvoices'",[otherRun]);
    await db.exec("update private.eva_intelligence_queue set processed_at=null where policy_version=3");
    assert.equal(await run(),0);
    await historical();
    assert.equal((await db.query("select count(*)::int n from private.eva_intelligence_alerts where policy_version=3")).rows[0].n,0);
    assert.equal((await db.query("select count(*)::int n from private.eva_intelligence_queue where policy_version=3 and processed_at is null")).rows[0].n,2);
    await db.query("update eva_sync.publication_pilot set run_id=$1 where source='openInvoices'",[zeroRun]);
    assert.equal((await readCurrent()).rows[0].points,activity.metrics.score);
    await db.query("select set_config('test.actor',$1,false)",[driver]);
    assert.deepEqual((await readCurrent()).rows,[]);
    assert.equal((await matrix("new")).matched,0);
    await t.test("complete rotation, interrupted queue, incremental recovery, signed balances and calendar rollover",
      ()=>coordinatedRecovery(db,read,c,h,zeroRun,balanceRun));
    await db.exec(await read("diagnostics/eva-financial-activity-worker-revert.sql"));
    assert.equal((await db.query("select policy_version from private.eva_score_current where customer_id='20'")).rows[0].policy_version,2);
    assert.equal((await db.query("select count(*)::int n from private.eva_score_history where customer_id='20' and policy_version=3")).rows[0].n,1);
    await db.exec(await read("diagnostics/eva-verified-zero-exposure-revert.sql"));
    await db.exec(await read("diagnostics/eva-settlement-decimal-evidence-revert.sql"));
    assert.ok(!(await settlements()).includes("105"));
    await db.exec(await read("diagnostics/eva-verified-settlement-evidence-revert.sql"));

  } finally {await db.close();}
});
