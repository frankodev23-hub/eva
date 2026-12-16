import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
const read=name=>readFile(new URL("../"+name,import.meta.url),"utf8");

test("v2 scores only approved recent run-bound evidence, preserves Commercial and deduplicates alerts",async()=>{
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
        language sql as $$select * from public.customers where company_id=$1 and auth.uid()='${owner}'$$;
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
    await db.exec(await read("diagnostics/eva-verified-settlement-evidence-revert.sql"));

  } finally {await db.close();}
});
