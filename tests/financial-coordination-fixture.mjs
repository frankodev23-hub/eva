import assert from "node:assert/strict";

// Called only on the isolated PGlite worker fixture. No credentials or network.
export async function coordinatedRecovery(db,read,c,h,zeroRun,balanceRun){
 const one=async(sql,args=[])=> (await db.query(sql,args)).rows[0];
 const sql=async q=>db.exec(q);
 await sql(`
 create table private.eva_open_cert_schedule(company_id uuid primary key,last_attempt timestamptz,forced boolean default false);
 alter table private.eva_open_cert_attempts add id uuid default gen_random_uuid(),add holder uuid,add started_at timestamptz default now();
 create table eva_sync.scheduler_pilot(company_id uuid,lease_id uuid,expires_at timestamptz);
 insert into eva_sync.scheduler_pilot values('${c}','${h}',now()+interval '1 hour');
 alter table private.eva_intelligence_queue add queued_at timestamptz default clock_timestamp();
 alter table eva_sync.invoices add run_id uuid;
 alter table eva_sync.payments add run_id uuid;
 alter table eva_sync.payment_applications add run_id uuid;
 create table eva_sync.credit_memos(like eva_sync.invoices);
 create table eva_sync.document_events(event_key text,company_id uuid,last_review_at timestamptz);
 create table eva_sync.document_exclusions(event_key text,company_id uuid,customer_id text);
 create index on eva_sync.invoices(company_id,(payload->>'customer_id'));
 create index on eva_sync.payments(company_id,internal_id);
 create index on eva_sync.payment_applications(company_id,applied_transaction_id);
 create index on eva_sync.customer_balances(company_id,customer_id);
 insert into eva_sync.publication_pilot select '${c}',source,gen_random_uuid(),now(),'{"rows":1}'
 from unnest(array['payments','paymentApplications','invoices','creditMemos','unappliedPayments','openCreditMemos']) source;
 update eva_sync.publication_pilot set result=result||'{"rows":1}';
 update eva_sync.publication_history set result=result||'{"rows":1}' where run_id='${zeroRun}';
 insert into eva_sync.publication_history select * from eva_sync.publication_pilot where source<>'openInvoices';
 insert into eva_sync.sync_runs select company_id,source,run_id,now(),'validated',1,1,'hash'
 from eva_sync.publication_pilot where source<>'customerBalances';

 -- Only the external capture is simulated. Use production claim and workers.
 create function public.eva_open_cert_publish(c uuid,h uuid,attempt uuid,rows jsonb) returns jsonb language plpgsql as $$
 declare r uuid:=gen_random_uuid();ts timestamptz:=clock_timestamp();
 begin
  update eva_sync.publication_pilot set run_id=r,published_at=ts where company_id=c and source='openInvoices';
  insert into eva_sync.publication_history select * from eva_sync.publication_pilot where run_id=r;
  insert into eva_sync.sync_runs values(c,'openInvoices',r,ts,'validated',1,1,null);
  update private.eva_open_cert_attempts set run_id=r,published_at=ts where id=attempt;
  return '{"rows":1,"missing_retained":0}';
 end $$;
 create function public.eva_open_cert_publish_documentary(c uuid,h uuid,attempt uuid,rows jsonb,manifests jsonb)
 returns jsonb language plpgsql as $$
 declare publication jsonb;
 begin
  publication:=public.eva_open_cert_publish(c,h,attempt,rows);
  update private.eva_open_cert_attempts set finished_at=clock_timestamp(),evidence=manifests,
    reasons=array['independent_attestation_pending'] where id=attempt;
  return publication;
 end $$;
 `);
 await sql(await read("supabase/migrations/20261216185000_eva_expire_abandoned_documentary_attempts.sql"));
 await sql(await read("supabase/migrations/20261216212000_eva_financial_coordination.sql"));
 const claim=async()=> (await one("select public.eva_open_cert_claim($1,$2) id",[c,h])).id;
 const publish=id=>one("select public.eva_open_cert_publish_documentary($1,$2,$3,'[]',evidence) from private.eva_open_cert_attempts where run_id=$4",[c,h,id,zeroRun]);
 const step=async(take=35)=>(await one("select public.eva_score_v2_step($1,$2,$3) n",[c,h,take])).n;
 await sql("update eva_sync.sync_runs set received_rows=0 where source='payments'");
 assert.equal(await claim(),null);
 await sql("update eva_sync.sync_runs set received_rows=1 where source='payments'");
 const id=await claim();
 assert.ok(id);
 assert.equal(await claim(),null);
 await sql("begin;update eva_sync.publication_pilot set run_id=gen_random_uuid() where source='payments'");
 await assert.rejects(publish(id),/input publications changed/);
 await sql("rollback");
 const start=performance.now();
 await publish(id);
 const published=performance.now();
 assert.equal(await step(1),1);
 assert.equal(await step(),1);
 assert.equal(await step(),0);
 const snapshot=async()=> (await one("select metrics from private.eva_score_current where customer_id='20'")).metrics;
 assert.equal((await snapshot()).zero_balance_confirmed,true);
 const next=async()=>{
   await sql("update private.eva_open_cert_schedule set last_attempt=now()-interval '61 minutes'");
   const token=await claim();assert.ok(token);await publish(token);
 };
 await next();
 assert.equal(await step(),1); // only the previous zero, unchanged open documents are skipped
 assert.equal(await step(),0);
 // A changed credit must reach the queue even without a new open invoice.
 await sql(`update eva_sync.publication_pilot set published_at=clock_timestamp(),run_id=gen_random_uuid(),
   result='{"rows":1,"modified_rows":1}' where source='creditMemos';
   insert into eva_sync.publication_history select * from eva_sync.publication_pilot where source='creditMemos';
   insert into eva_sync.sync_runs select company_id,source,run_id,published_at,'validated',1,1,'hash'
     from eva_sync.publication_pilot where source='creditMemos';
   insert into eva_sync.credit_memos select company_id,'99','{"customer_id":"10"}',run_id
     from eva_sync.publication_pilot where source='creditMemos'`);
 assert.equal(await step(),0); // old receipt cannot mix the new source
 await next();
 assert.equal(await step(1),1);
 const waiting=await one(`select private.eva_financial_pending(f.company_id,f.customer_id,f.metrics) pending
   from private.eva_score_current f join private.eva_intelligence_queue q using(company_id,customer_id)
   where q.processed_at is null and q.policy_version=3`);
 assert.equal(waiting.pending,true);
 assert.equal(await step(),1);
 assert.equal(await step(),0);
 for(const amount of ["30.00","-0.30"]){
   await db.query("update eva_sync.customer_balances set run_id=$1,payload=jsonb_set(payload,'{balance}',to_jsonb($2::text)) where customer_id='20'",[balanceRun,amount]);
   await next();
   assert.equal(await step(),1);
   assert.equal((await snapshot()).score,null);
   assert.equal((await snapshot()).zero_balance_confirmed,undefined);
 }
 await sql(`update eva_sync.customer_balances set payload=jsonb_set(payload,'{balance}','"0"');
   update eva_sync.invoices set payload=jsonb_set(payload,'{transaction_date}',to_jsonb((current_date-160)::text))
   where payload->>'customer_id'='20';
   update private.eva_open_cert_schedule set seeded_day=current_date-1`);
 await next();
 assert.equal(await step(),2);
 assert.equal((await snapshot()).activity_state,'inactive');
 assert.equal((await snapshot()).score,null);
 assert.ok((await one("select count(*)::int n from private.eva_intelligence_snapshots where customer_id='20' and score is not null")).n>0);
 console.log({fixturePublicationMs:published-start});
 await zeroCohort(db,c,balanceRun,claim,publish,step);
 await sql(`alter table eva_sync.document_exclusions add document_type text,add internal_id text;
   create table eva_sync.open_balance_seen(company_id uuid,source text,last_seen_run uuid,internal_id text,amount_remaining text);`);
 await sql(await read("supabase/migrations/20261216214000_eva_score_payment_behavior.sql"));
 await sql(await read("supabase/migrations/20261216215000_eva_score_settled_behavior.sql"));
 await sql(`update eva_sync.invoices set payload=payload||'{"terms":"Net 7"}' where payload->>'customer_id'='Z100';
   update private.eva_open_cert_schedule set seeded_day=current_date-1;`);
 await next();
 for(let i=0;i<25;i++)if(await step()<35)break;
 const adjusted=(await one("select metrics from private.eva_score_current where customer_id='Z100'")).metrics;
 assert.equal(adjusted.payment_behavior_version,4);
 assert.equal(adjusted.factors.timeliness,89);
 assert.equal(adjusted.score,95);
 assert.equal((await one("select metrics from private.eva_score_current where customer_id='Z101'")).metrics.factors.timeliness,undefined);
 await sql(await read("supabase/migrations/20261216216000_eva_score_queue_resume.sql"));
 await sql(`insert into public.customers select '${c}', 'Q'||n,'{}',null,null from generate_series(1,902)n;
   update private.eva_intelligence_policies set approved_at=null where version=3 and model='financial';
   insert into private.eva_intelligence_queue(company_id,model,policy_version,customer_id,source_run_id,queued_at)
   select '${c}','financial',2,'Q'||n,'${zeroRun}',now()-interval '1 hour' from generate_series(1,902)n;`);
 const cohort=()=>one(`select count(*)::int n,count(distinct customer_id)::int customers,
   count(processed_at)::int done,count(original_source_run_id)::int tracked,
   count(*) filter(where queued_at<=now()-interval '59 minutes')::int preserved
   from private.eva_intelligence_queue where model='financial' and policy_version=2 and customer_id like 'Q%'`);
 await next();
 const started=performance.now();
 assert.equal(await step(35),35);
 assert.deepEqual(await cohort(),{n:902,customers:902,done:35,tracked:902,preserved:902});
 await sql("begin;update eva_sync.publication_pilot set run_id=gen_random_uuid() where source='payments'");
 assert.equal(await step(),0);
 await sql("rollback");
 await next();
 for(let i=0;i<60;i++)if(await step()<35)break;
 const recovered=await cohort();
 assert.equal(recovered.done,902);
 assert.equal(recovered.n,902);
 assert.equal(recovered.tracked,902);
 assert.equal(recovered.preserved,902);
 assert.equal(await step(),0);
 assert.equal((await one("select count(*)::int n from private.eva_intelligence_snapshots where customer_id like 'Q%'")).n,0);
 console.log('Isolated 902 pending customers ms',performance.now()-started);
 await sql(await read("diagnostics/eva-financial-coordination-revert.sql"));
}

// Synthetic load test. This checks recovery capacity, not customer outcomes.
async function zeroCohort(db,c,balanceRun,claim,publish,step){
 await db.exec(`
 insert into public.customers select '${c}', 'Z'||n,'{}',null,null from generate_series(1,708)n;
 insert into eva_sync.customer_balances select '${c}','Z'||n,'${balanceRun}',
    '{"balance":"0","current_balance":"0","overdue_balance":"0"}' from generate_series(1,708)n;
 update eva_sync.sync_runs set expected_rows=709,received_rows=709 where source='customerBalances';
 update eva_sync.publication_pilot set result='{"rows":709}' where source='customerBalances';
 update eva_sync.publication_history set result='{"rows":709}' where source='customerBalances';
 create temporary table purchases as select 'Z'||n k,(10000+10*n+j)::text id,
   current_date-(case when n<=39 or (n<=65 and j<=3) then 190 else 40 end+j) issued
   from generate_series(1,708)n cross join generate_series(1,5)j;
 insert into eva_sync.invoices(company_id,internal_id,payload)
 select '${c}',id,jsonb_build_object('document_number','INV'||id,'customer_id',k,'currency','USD',
  'status','Paid In Full','due_date',issued+20,'transaction_date',issued,'amount','100.00','amount_remaining','.00') from purchases;
 insert into eva_sync.payments(company_id,internal_id,payload)
 select '${c}',id,jsonb_build_object('customer_id',k,'currency','USD','status','Deposited','transaction_date',issued+15) from purchases;
 insert into eva_sync.payment_applications(company_id,payment_id,applied_transaction_id,line_unique_key,applied_link_type,payload)
 select '${c}',id,id,id,'Payment',jsonb_build_object('customer_id',k,'applied_document_number','INV'||id,
   'applied_transaction_type','Invoice','transaction_type','Payment','is_posting','Yes','exchange_rate','1.00',
   'applied_amount','100.00','payment_date',issued+15) from purchases;
 analyze eva_sync.invoices; analyze eva_sync.payments; analyze eva_sync.payment_applications; analyze eva_sync.customer_balances;
 update private.eva_open_cert_schedule set last_attempt=now()-interval '61 minutes';
 update private.eva_intelligence_policies set approved_at=null where version=3 and model='financial';`);
 const start=performance.now();
 const token=await claim();
 const detection=performance.now();
 assert.ok(token);
 await publish(token);
 const finish=performance.now();
 const stats={detectMs:detection-start,publicationMs:finish-detection};
 for(const version of [2,3]){
   if(version===3)await db.exec("update private.eva_intelligence_policies set approved_at=now() where version=3 and model='financial'");
   const t=performance.now();
   let calls=0,total=0,n,firstBatchMs;
   do{
     n=await step();
     firstBatchMs??=performance.now()-t;
     total+=n;calls++;assert.ok(calls<25);
   }while(n===35);
   const elapsed=performance.now()-t;
   const {rows:[metrics]}=await db.query(`
    select count(*)::int n,count(metrics->>'score')::int scores,
      count(*) filter(where metrics->>'zero_balance_confirmed'='true')::int confirmed,
      count(*) filter(where metrics->>'activity_state'='inactive')::int inactive,
      count(*) filter(where metrics->>'activity_state'='reactivated')::int reactivated,
      count(*) filter(where metrics->>'score' is not null and metrics->>'confidence'='65')::int c65,
      count(*) filter(where metrics->>'score'='100')::int high,
      (select extract(epoch from max(processed_at-queued_at))*1000 from private.eva_intelligence_queue
        where policy_version=$1 and customer_id like 'Z%') last_ms,
      (select sum(pg_column_size(q))::int from private.eva_intelligence_queue q where q.policy_version=$1
        and q.customer_id like 'Z%') bytes,
      (select extract(epoch from min(processed_at-queued_at))*1000 from private.eva_intelligence_queue
        where policy_version=$1 and customer_id like 'Z%') first_ms
    from private.eva_score_current where customer_id like 'Z%' and policy_version=$1`,[version]);
   stats[version]={...metrics,total,calls,elapsed,firstBatchMs};
   assert.ok(Number(metrics.first_ms)>=0);
   assert.equal(metrics.c65,metrics.scores);
   assert.equal(metrics.high,metrics.scores);
   assert.equal(metrics.n,708);
   assert.equal(metrics.scores,version===2?708:643);
   assert.equal(metrics.confirmed,version===2?708:682);
   assert.equal(metrics.inactive,version===2?0:39);
   assert.equal(metrics.reactivated,version===2?0:26);
   assert.equal(await step(),0);
 }
 console.log("Synthetic financial recovery",JSON.stringify(stats));
}
