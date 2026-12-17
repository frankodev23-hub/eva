import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {financialTurn} from '../integrations/netsuite-browser/ev-scheduler.mjs';

const migration=await readFile('supabase/migrations/20261216214000_eva_score_payment_behavior.sql','utf8');
const c="11111111-1111-1111-1111-111111111111";

test('A restored rotation can probe database admission but never bypass an explicit failure',()=>{
 const t=Date.now(),s={financialProgress:{serverProbe:true,completed:{payments:t}}};
 assert.equal(financialTurn(s,'inventory',t,0),'openCertificationCapture');
 s.financialProgress.completed.invoices=0;
 assert.equal(financialTurn(s,'inventory',t,0),'inventory');
});

test('Payment behavior in isolated PostgreSQL',async t=>{
 const db=new PGlite();
 const sql=q=>db.exec(q);
 const one=async(q,args=[])=>(await db.query(q,args)).rows[0];
 try{
 await sql(`
 set time zone 'America/New_York';
 create schema private; create schema eva_sync;
 create role anon; create role authenticated; create role service_role;
 create table public.customers(company_id uuid,internal_id text,fields jsonb);
 create table eva_sync.invoices(company_id uuid,internal_id text,payload jsonb,updated_at timestamptz default now());
 create table eva_sync.payments(like eva_sync.invoices including defaults);
 create table eva_sync.credit_memos(like eva_sync.invoices including defaults);
 create table eva_sync.payment_applications(company_id uuid,applied_transaction_id text,payment_id text,line_unique_key text,applied_link_type text,payload jsonb,updated_at timestamptz default now());
 create table eva_sync.customer_balances(company_id uuid,customer_id text,run_id uuid,payload jsonb,updated_at timestamptz default now());
 create table eva_sync.staging_rows(company_id uuid,run_id uuid,row_key jsonb,payload jsonb);
 create table eva_sync.document_exclusions(company_id uuid,document_type text,internal_id text,customer_id text);
 create table eva_sync.open_balance_seen(company_id uuid,source text,last_seen_run uuid,internal_id text,amount_remaining text);
 create table eva_sync.publication_pilot(company_id uuid,source text,run_id uuid,published_at timestamptz,result jsonb default '{"rows":1}');
 create table private.eva_201_release_gates(company_id uuid,rolling_year boolean,verified_history boolean);
 create table private.eva_intelligence_policies(company_id uuid,model text,version int,rules jsonb);
 insert into private.eva_intelligence_policies values('${c}','financial',3,'{"minimum_documents":3,"minimum_coverage":35,"factors":[["timeliness","",30],["overdue","",20],["age","",15]]}');
 insert into private.eva_201_release_gates values('${c}',true,true);
 insert into eva_sync.publication_pilot select '${c}',src,gen_random_uuid(),now() from unnest(array['customerBalances','openInvoices','invoices','creditMemos','payments','paymentApplications','unappliedPayments','openCreditMemos']) src;
 create table eva_sync.publication_history as select * from eva_sync.publication_pilot;
 create table eva_sync.sync_runs as select company_id,source,run_id id,published_at finished_at,'validated'::text status,
   1 expected_rows,1 received_rows,'ok'::text stage_manifest from eva_sync.publication_pilot;
 create function private.eva_financial_inputs(uuid) returns jsonb language sql as $$select jsonb_object_agg(source,run_id) from eva_sync.publication_pilot where company_id=$1 having count(*)=8$$;
 create function private.eva_open_cert_lease(uuid,uuid) returns boolean language sql as $$select $1=$2$$;
 create function public.ev_stage_authorize(uuid) returns void language sql as $$select 1$$;
 create function private.eva_intelligence_customers(uuid,text) returns setof public.customers language sql as $$select * from public.customers where company_id=$1 and internal_id=$2 and internal_id='a'$$;
 create function public.eva_score_read(c uuid,customer text,state text,page int,search text) returns jsonb language sql as $$
 select to_jsonb(r) from (select score.evaluated_at,score.policy_version,x.internal_id from private.eva_intelligence_customers(c,customer) x cross join (select now() evaluated_at,3 policy_version) score) r$$;
 insert into public.customers values('${c}','a','{"Terms":"Net 7"}'),('${c}','b','{}');
 insert into eva_sync.invoices select '${c}',j::text,jsonb_build_object('customer_id','a','transaction_date',current_date-50,
 'due_date',current_date-43,'amount','100','currency','USD','terms','Net 7','document_number',j::text,
 'status','Paid In Full','amount_remaining','0') from generate_series(1,3) j;
 insert into eva_sync.payments select '${c}',j::text,jsonb_build_object('customer_id','a','currency','USD','status','Deposited','transaction_date',current_date-38) from generate_series(1,3) j;
 insert into eva_sync.payment_applications select '${c}',j::text,j::text,'1','Payment',jsonb_build_object('applied_amount','100','customer_id','a','applied_document_number',j::text,'applied_transaction_type','Invoice','transaction_type','Payment','is_posting','Yes','exchange_rate','1','payment_date',current_date-38) from generate_series(1,3) j;
 insert into eva_sync.customer_balances select company_id,'a',run_id,'{"balance":"0","current_balance":"0","overdue_balance":"0"}' from eva_sync.publication_pilot where source='customerBalances';`);
 await sql(migration);
 const batch=async()=> (await one("select metrics from private.eva_behavior_batch($1,null) where customer_id='a'",[c])).metrics;
 const refresh=async()=> (await one("select public.eva_score_preview_refresh($1,$1) n",[c])).n;
 const detail=async(k='a')=>(await one("select public.eva_score_read($1,$2,'all',0,'') d",[c,k])).d;
 for(const [term,due,limit] of [[' C.O.D. ',0,6],['Net-7',7,14],['NET15',15,20],['Net 21',21,29],['Net 30',30,37]]){
  await t.test(term,async()=>{
   await db.query("update eva_sync.invoices set payload=payload||jsonb_build_object('terms',$1::text)",[term]);
   for(const [days,key,expected] of [[due,'punctual',100],[limit,'within_margin',92],[limit+1,'outside_margin',89],[limit+5,'outside_margin',77]]){
    await sql(`update eva_sync.payments set payload=payload||jsonb_build_object('transaction_date',current_date-50+${days});
     update eva_sync.payment_applications set payload=payload||jsonb_build_object('payment_date',current_date-50+${days})`);
    const v=await batch();
    assert.equal(v[key],100);assert.equal(v.proportional,expected);assert.equal(v.proposed,null);assert.equal(v.reason,'zero_pending');
   }
  });
 }
 await t.test('Unknown terms and partial amounts do not create payments',async()=>{
  await sql("update eva_sync.invoices set payload=payload-'terms'");
  assert.equal((await batch()).sample,null);
  await sql("update eva_sync.payment_applications set payload=payload||'{\"applied_amount\":\"50\"}'");
  assert.equal((await batch()).h,0);
 });
 await t.test('Complete applications, scoped projection, duplicate prevention and invalidation',async()=>{
  await sql(`update eva_sync.invoices set payload=payload||'{"terms":"Net 30"}';
   insert into eva_sync.payment_applications select company_id,applied_transaction_id,payment_id,'2',applied_link_type,payload,now() from eva_sync.payment_applications;
   insert into eva_sync.invoices values('${c}','4',jsonb_build_object('customer_id','a','transaction_date',current_date-2,'due_date',current_date+5,'amount','50','currency','USD','status','Open','amount_remaining','50'));
   insert into eva_sync.open_balance_seen select company_id,source,run_id,'4','50' from eva_sync.publication_pilot where source='openInvoices';
   update eva_sync.customer_balances set payload=payload||'{"balance":"50","current_balance":"50"}';`);
  await sql("update eva_sync.publication_pilot set result='{\"rows\":2}' where source='openInvoices'");
  assert.equal(await refresh(),2);
  const partial=(await detail()).behavior;
  assert.equal(partial.payment_score,77);
  assert.equal(partial.payments_current,true);
  assert.equal(partial.proposed,null);
  assert.equal(partial.aligned,false);
  assert.equal(await refresh(),0);
  await sql("update eva_sync.publication_pilot set result='{\"rows\":1}' where source='openInvoices'");
  assert.equal(await refresh(),2);
  assert.equal(await refresh(),0);
  assert.equal(await detail('b'),null);
  const current=(await detail()).behavior;
  assert.equal(current.sample,3);assert.equal(current.proposed,89);
  await sql("begin;update eva_sync.publication_pilot set run_id=gen_random_uuid() where source='openInvoices'");
  const rotated=(await detail()).behavior;
  assert.equal(rotated.payments_current,true);
  assert.equal(rotated.payment_score,current.payment_score);
  assert.equal(rotated.proposed,null);
  await sql("rollback");
  const start=performance.now();
  for(let i=0;i<30;i++)await detail();
  console.log('Isolated scoped read ms',(performance.now()-start)/30);
  await sql("update eva_sync.publication_pilot set run_id=gen_random_uuid() where source='payments'");
  assert.equal((await detail()).behavior.proposed,null);
  assert.equal((await detail()).behavior.payments_current,false);
  assert.equal((await detail()).behavior.payment_score,77);
  await sql("update eva_sync.customer_balances set payload=payload||'{\"balance\":\"-10\"}'");
  assert.equal(await refresh(),1);
  assert.equal((await detail()).behavior.reason,'conflict');
 });
 await t.test('Financial guard repairs only the affected cached balance and leaves official records intact',async()=>{
  const guard=(await readFile('supabase/migrations/20261217055000_eva_projection_guard.sql','utf8')).replaceAll('\r','');
  await sql(`
   alter table eva_sync.invoices add column run_id uuid;
   alter table eva_sync.payments add column run_id uuid;
   alter table eva_sync.payment_applications add column run_id uuid;
   alter table eva_sync.credit_memos add column run_id uuid;
   create table eva_sync.unapplied_payment_audit(company_id uuid,changed_at timestamptz,previous_state jsonb,new_state jsonb);
   create function eva_sync.ev_numeric(text) returns numeric language sql as $$select $1::numeric$$;
   create function private.eva_settlement_amount(text) returns numeric language sql as $$select $1::numeric$$;
   create function eva_sync.document_excluded(uuid,text,text) returns boolean language sql as $$select false$$;
   create function private.eva_balance_observation(uuid,text) returns jsonb language sql as $$
     select jsonb_build_object('value',payload->>'balance','fresh',true) from eva_sync.customer_balances where company_id=$1 and customer_id=$2$$;
   create function private.eva_search_fields(uuid,text,jsonb) returns jsonb language sql as $$
     select jsonb_build_object('Balance',private.eva_balance_observation($1,$2)->'value')$$;`);
  await sql(guard);await sql(guard);
  await sql(`update private.eva_behavior_cache set metrics=metrics||'{"amount":123}' where customer_id='a';
    update eva_sync.publication_pilot set run_id=gen_random_uuid() where source='payments';`);
  assert.equal(await refresh(),1);
  assert.equal((await one("select metrics->>'amount' amount from private.eva_behavior_cache where customer_id='a'")).amount,'-10');
  assert.equal((await one("select recovered_at is not null ok from private.eva_projection_incidents where customer_id='a' and component='score/balance'")).ok,true);
  assert.equal((await one("select payload->>'balance' amount from eva_sync.customer_balances where customer_id='a'")).amount,'-10');
  assert.equal(await refresh(),0);
  await sql(await readFile('diagnostics/eva-projection-guard-revert.sql','utf8'));
  assert.equal(await refresh(),0);
 });
 await t.test('A full directory has one card per customer without synthetic scores',async()=>{
  await sql(`insert into public.customers select '${c}','u'||i,'{}' from generate_series(1,4630) i;
   update private.eva_behavior_checkpoint set business_day=current_date-1`);
  const started=performance.now();
  assert.equal(await refresh(),4630);
  const counts=await one(`select count(*)::int n,count(distinct customer_id)::int distinct_n,
   count(metrics->>'payment_score')::int scored,count(metrics->>'proposed')::int integrated
   from private.eva_behavior_cache`);
  console.log('Isolated 4632 cache ms',performance.now()-started);
  assert.deepEqual(counts,{n:4632,distinct_n:4632,scored:1,integrated:0});
  assert.equal(await refresh(),0);
 });
 await t.test('Undo before activation restores the original scoped reader',async()=>{
  await sql('create table private.eva_intelligence_snapshots(model text,basis jsonb)');
  await sql(await readFile('diagnostics/eva-204-rollback.sql','utf8'));
  assert.equal((await detail()).behavior,undefined);
  assert.equal(await detail('b'),null);
 });
 }finally{await db.close()}
});

test('Ordinary and delegated sales portfolios keep both location and representative filters',async()=>{
 const db=new PGlite();
 try{
  const source=await readFile('supabase/migrations/20261216163000_eva_intelligence_read_performance.sql','utf8');
  const scope=source.slice(source.indexOf('create function private.eva_intelligence_customers'),source.indexOf('revoke all on function private.eva_intelligence_customers'));
  await db.exec(`create schema private;create schema auth;
   create table public.customers(company_id uuid,internal_id text,location_key text,sales_rep_key text);
   insert into public.customers values ('${c}','authorized','NJ','A'),('${c}','other seller','NJ','B'),
   ('${c}','other location','NC','A'),(gen_random_uuid(),'other company','NJ','A');
   create function auth.uid() returns uuid language sql as $$select '${c}'::uuid$$;
   create function private.eva_employee_permissions(uuid,uuid) returns table(workspace text,access_level text,locations text[],sales_rep_key text)
   language sql as $$select 'seller','employee',string_to_array(current_setting('test.locations'),','),current_setting('test.rep')$$;
   ${scope}
   set test.locations='NJ';set test.rep='A';`);
  const portfolio=async()=> (await db.query("select internal_id from private.eva_intelligence_customers($1,null) order by 1",[c])).rows.map(x=>x.internal_id);
  assert.deepEqual(await portfolio(),['authorized']);
  await db.exec("set test.locations='NJ,NC'");
  assert.deepEqual(await portfolio(),['authorized','other location']);
  await db.exec("set test.rep='B'");
  assert.deepEqual(await portfolio(),['other seller']);
  assert.equal((await db.query("select * from private.eva_intelligence_customers($1,'authorized')",[c])).rows.length,0);
 }finally{await db.close()}
});
