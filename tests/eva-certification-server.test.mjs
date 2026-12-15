import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {PGlite} from "@electric-sql/pglite";

const c="32a84624-e9e4-45da-af42-e9446f8f45a9",h="00000000-0000-4000-8000-000000000002",r="00000000-0000-4000-8000-000000000003";
const files=name=>readFile(new URL("../"+name,import.meta.url),"utf8");

test("certification binds the four manifests to the published USD rows and requires a trusted attestor",async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
  create schema private;create schema eva_sync;
  create role anon;create role authenticated;create role service_role;
  create table public.companies(id uuid primary key,netsuite_account text);
  create table public.customers(company_id uuid,internal_id text);
  create table private.eva_score_queue(company_id uuid,customer_id text,primary key(company_id,customer_id));
  create table private.eva_score_current(company_id uuid,customer_id text,policy_version integer,evaluated_at timestamptz,metrics jsonb,primary key(company_id,customer_id));
  create table eva_sync.scheduler_pilot(company_id uuid,lease_id uuid,expires_at timestamptz);
  create table eva_sync.publication_pilot(company_id uuid,source text,run_id uuid,published_at timestamptz,result jsonb);
  create table eva_sync.open_balance_seen(company_id uuid,internal_id text,source text,last_seen_run uuid);
  create table eva_sync.invoices(company_id uuid,internal_id text,payload jsonb);
  create function public.ev_refresh_open_documents(uuid,uuid,text,jsonb) returns jsonb language sql as $$
    insert into eva_sync.publication_pilot values($1,$3,'${r}',clock_timestamp(),
      jsonb_build_object('missing_retained',(select count(*) from eva_sync.invoices i
       where i.company_id=$1 and i.internal_id='12'),'completeness_verified',false))
    returning result
  $$;
  create function public.ev_stage_authorize(uuid) returns void language sql as $$select null::void$$;
  create function public.eva_admin_can_view_sync(uuid) returns boolean language sql as $$select current_setting('test.admin',true)='1'$$;
  create function public.eva_score_process(uuid,integer) returns integer language sql as $$
    insert into private.eva_score_current select p.company_id,'10',1,now(),
      jsonb_build_object('capture_at',p.published_at,'score',70,'confidence',35,'factors',jsonb_build_object('age',70))
    from eva_sync.publication_pilot p where p.company_id=$1 and p.source='openInvoices'
    on conflict(company_id,customer_id) do update set evaluated_at=excluded.evaluated_at,metrics=excluded.metrics returning 1
  $$;
  create function eva_sync.ev_numeric(text) returns numeric language sql as $$select $1::numeric$$;
  insert into public.companies values('${c}','5616726');
  insert into public.customers values('${c}','10');
  insert into eva_sync.scheduler_pilot values('${c}','${h}',now()+interval '1 hour');
  insert into eva_sync.open_balance_seen values('${c}','11','openInvoices','${r}');
  insert into eva_sync.invoices values('${c}','11','{"location_id":"3","currency":"USD","amount":"100.00","amount_paid":"20.00","amount_remaining":"80.00","last_modified_at":"12/14/2026 8:49 pm","customer_id":"10","due_date":"12/30/2026","transaction_date":"12/14/2026"}');
  `);
  await db.exec(await files("diagnostics/eva-certification-server-preflight.sql"));
  await db.exec(await files("supabase/migrations/20261216150000_eva_open_invoice_certification.sql"));
  await db.exec(await files("diagnostics/eva-certification-server-verify.sql"));
  const claim=async()=> (await db.query("select public.eva_open_cert_claim($1,$2) id",[c,h])).rows[0].id;
  const attempt=await claim();
  assert.ok(attempt);
  assert.equal(await claim(),null);
  await db.exec(await files("supabase/migrations/20261216178000_eva_open_reconciliation_atomic.sql"));
  const amount={count:1,original:"10000",paid:"2000",remaining:"8000",modified:"12/14/2026 8:49 pm"};
  const manifests=[
    {report:2894,hash:"a".repeat(64),control:{locations:{"3":amount},total:amount}},
    {report:2883,hash:"b".repeat(64),total:1,documents:[["11","3","USD","10000","2000","8000",amount.modified,"10","12/30/2026","12/14/2026"]]},
    {report:2883,hash:"b".repeat(64),total:1,documents:[["11","3","USD","10000","2000","8000",amount.modified,"10","12/30/2026","12/14/2026"]]},
    {report:2894,hash:"a".repeat(64),control:{locations:{"3":amount},total:amount}},
  ];
  const staged=manifests.map(item=>({...item,capturedAt:new Date().toISOString()}));
  const publish=(items,holder=h)=>db.query(
    "select public.eva_open_cert_publish_reconciled($1,$2,$3,'[]',$4) result",
    [c,holder,attempt,JSON.stringify(items)]
  ).then(result=>result.rows[0].result);
  const expired=staged.map(item=>({...item,capturedAt:"2020-01-01T00:00:00.000Z"}));
  await assert.rejects(publish(expired),/outside the attempt window/);
  await assert.rejects(publish(staged,r),error=>error.code==="42501");
  const invalid=structuredClone(staged);
  invalid[2].total=2;
  await assert.rejects(publish(invalid),/Publication and manifests disagree/);
  assert.equal((await db.query("select count(*)::int n from eva_sync.publication_pilot")).rows[0].n,0);
  await db.exec("begin");
  await db.query("insert into eva_sync.invoices values($1,'12',$2)",[
    c,JSON.stringify({currency:"USD",amount_remaining:"10.00",status:"Open"})
  ]);
  const protectedReceipt=await publish(staged);
  assert.deepEqual(protectedReceipt.reasons,["unresolved_missing_documents","independent_attestation_pending"]);
  const protectedEntry=(await db.query(
    "select protected_documents->0->>'internal_id' id from private.eva_open_cert_attempts where id=$1",[attempt]
  )).rows[0];
  assert.equal(protectedEntry.id,"12");
  await db.exec("rollback");
  const receipt={run_id:r,reasons:["independent_attestation_pending"]};
  assert.deepEqual(await publish(staged),receipt);
  assert.deepEqual(await publish(staged),receipt);
  assert.equal((await db.query("select result from eva_sync.publication_pilot")).rows[0].result.completeness_verified,false);
  const submit=async()=> (await db.query("select public.eva_open_cert_submit($1,$2,$3,$4) reasons",[c,h,attempt,JSON.stringify(manifests)])).rows[0].reasons;
  assert.deepEqual(await submit(),["independent_attestation_pending"]);
  assert.equal((await db.query("select public.eva_open_cert_score_step($1,$2) as n",[c,h])).rows[0].n,0);
  assert.deepEqual(await submit(),["independent_attestation_pending"]);
  const cutoff=(await db.query("select started_at::text as t from private.eva_open_cert_attempts where id=$1",[attempt])).rows[0].t;
  const proof={currency:"USD",base_fields:["amount","amount_paid","amount_remaining"],run_id:r,
    hashes:manifests.map(item=>item.hash),independent_control:manifests[0].control,
    source_reference:"trusted-test-source",scope_reference:"trusted-test-scope",cutoff_reference:"trusted-test-cutoff",source_cutoff:cutoff};
  const attest=async()=> (await db.query("select public.eva_open_cert_attest($1,$2,$3) certified",[c,attempt,JSON.stringify(proof)])).rows[0].certified;
  await db.exec("set role authenticated");
  await assert.rejects(attest(),error=>error.code==="42501");
  await assert.rejects(db.query("select public.eva_open_cert_status($1,true)",[c]),error=>error.code==="42501");
  await db.exec("reset role");
  await db.exec("update eva_sync.invoices set payload=jsonb_set(payload,'{amount_remaining}','\"79.00\"')");
  await db.exec("set role service_role");
  assert.equal(await attest(),false);
  await db.exec("reset role");
  await db.exec("update eva_sync.invoices set payload=jsonb_set(payload,'{amount_remaining}','\"80.00\"')");
  await db.exec("set role service_role");
  assert.equal(await attest(),true);
  assert.equal(await attest(),true);
  await db.exec("reset role");
  assert.equal((await db.query("select count(*)::int n from private.eva_score_queue")).rows[0].n,1);
  assert.equal((await db.query("select public.eva_open_cert_score_step($1,$2) as n",[c,h])).rows[0].n,1);
  await db.query("select public.eva_open_cert_score_step($1,$2)",[c,h]);
  assert.deepEqual((await db.query("select reliability,policy_version,metrics->>'score' score from private.eva_open_cert_score_snapshots")).rows,
    [{reliability:"certified",policy_version:1,score:"70"}]);
  await db.exec(await files("diagnostics/eva-certification-server-revert.sql"));
  assert.equal((await db.query("select result from eva_sync.publication_pilot")).rows[0].result.completeness_verified,false);
  assert.equal((await db.query("select count(*)::int n from private.eva_open_cert_attempts")).rows[0].n,1);
  assert.equal((await db.query("select count(*)::int n from private.eva_open_cert_score_snapshots")).rows[0].n,1);
 }finally{await db.close();}
});
