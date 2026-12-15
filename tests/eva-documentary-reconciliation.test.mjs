import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {test} from "node:test";
import {PGlite} from "@electric-sql/pglite";
import {reports} from "../integrations/netsuite-browser/ev-csv.mjs";
import {prepareDocumentaryReconciliation} from "../integrations/netsuite-browser/ev-open-invoice-certification.mjs";

const c="32a84624-e9e4-45da-af42-e9446f8f45a9", h="00000000-0000-4000-8000-000000000002";
const migration=name=>readFile(new URL("../supabase/migrations/"+name,import.meta.url),"utf8");
const part=(file,start,end)=>file.slice(file.indexOf(start),file.indexOf(end,file.indexOf(start)));
const oldDate="12/14/2026 8:49 pm";
function fixtureCapture(id){
  const report=reports[id===2895?"openInvoiceIds":"openInvoices"];
  const row={internal_id:"11",customer_id:"10",document_number:"INV11",location:"NJ",location_id:"3",currency:"USD",
    amount:"100.00",amount_paid:"20.00",amount_remaining:"80.00",created_at:oldDate,last_modified_at:oldDate,
    transaction_date:"12/14/2026",due_date:"12/30/2026",status:"Open"};
  return Buffer.from(report.headers.join(",")+"\n"+report.headers.map(key=>row[key]??"").join(","));
}

async function openDb(resolveExclusion=false){
  const db=new PGlite();
  await db.exec(`
    create schema private; create schema eva_sync;
    create role anon; create role authenticated; create role service_role;
    create table public.companies(id uuid primary key,netsuite_account text);
    create table public.customers(company_id uuid,internal_id text);
    create table private.eva_score_queue(company_id uuid,customer_id text,primary key(company_id,customer_id));
    create table private.eva_score_current(company_id uuid,customer_id text,policy_version int,evaluated_at timestamptz,metrics jsonb);
    create table eva_sync.scheduler_pilot(company_id uuid,lease_id uuid,expires_at timestamptz);
    create table eva_sync.publication_pilot(company_id uuid,source text,run_id uuid,published_at timestamptz default clock_timestamp(),result jsonb,primary key(company_id,source));
    create table eva_sync.sync_jobs(id uuid default gen_random_uuid(),company_id uuid,source text,mode text,status text);
    create table eva_sync.sync_runs(id uuid default gen_random_uuid(),company_id uuid,job_id uuid,source text,status text,expected_rows integer,received_rows integer,finished_at timestamptz);
    create table eva_sync.open_balance_seen(company_id uuid,source text,internal_id text,last_seen_run uuid,modified timestamp,amount_paid text,amount_remaining text,primary key(company_id,source,internal_id));
    create table eva_sync.invoices(company_id uuid,run_id uuid,payload jsonb,
      internal_id text generated always as (payload->>'internal_id') stored,updated_at timestamptz default clock_timestamp(),primary key(company_id,internal_id));
    create function public.ev_stage_authorize(uuid) returns void language sql as $$select null::void$$;
    create function public.eva_admin_can_view_sync(uuid) returns boolean language sql as $$select false$$;
    create function public.eva_score_process(uuid,integer) returns integer language sql as $$select 0$$;
    create function eva_sync.document_excluded(uuid,text,text) returns boolean language sql as $$select $3 in ('999999','17885872')$$;
    insert into public.companies values('${c}','5616726');
    insert into eva_sync.scheduler_pilot values('${c}','${h}',now()+interval '1 hour');
  `);
  await db.exec(part(await migration("20261208022000_ev_provisional_publication.sql"),"create function eva_sync.ev_numeric","create function eva_sync.ev_initial_load"));
  await db.exec(part(await migration("20261208023000_ev_incremental_publication.sql"),"create function eva_sync.ev_modified","create function eva_sync.ev_incremental_load"));
  await db.exec(part(await migration("20261209030000_ev_open_balance_refresh.sql"),"create function public.ev_refresh_open_documents","revoke all on function public.ev_refresh_open_documents"));
  await db.exec(await migration("20261216150000_eva_open_invoice_certification.sql"));
  await db.exec(await migration("20261216178000_eva_open_reconciliation_atomic.sql"));
  await db.exec(await migration("20261216180000_eva_open_reconciliation_documentary.sql"));
  if(resolveExclusion){
    await db.exec(`
      create table eva_sync.document_exclusions(company_id uuid,document_type text,internal_id text,event_key text);
      create table eva_sync.document_events(company_id uuid,document_type text,internal_id text,event_key text,origin text,decision text,effective_at timestamptz,last_review_at timestamptz);
      insert into eva_sync.document_exclusions values('${c}','invoice','999999','tracked');
      insert into eva_sync.document_events values('${c}','invoice','999999','tracked','netsuite_saved_search_2890','confirmed',now()-interval '2 days',now()-interval '1 day');
      create function public.eva_score_v2_step(c uuid,h uuid,take integer) returns integer language sql as $$
        select 0 from (select '{}'::jsonb result) p cross join
         (select null::uuid run_id,now() published_at,'[]'::jsonb protected_documents) a
        where p.result->>'missing_retained'='0';
      $$;
      create function public.eva_financial_observations(c uuid,customers text[]) returns jsonb language sql as $$
        select p.result from (select '{}'::jsonb result) p cross join
         (select null::uuid run_id,now() published_at,'[]'::jsonb protected_documents) a
        where p.result->>'missing_retained'='0';
      $$;
    `);
    await db.exec(await migration("20261216181000_eva_documentary_absence_resolution.sql"));
  }
  return db;
}

async function captured(directory){
  const order=[2895,2883,2883,2895];
  const evidence=directory?JSON.parse(await readFile(join(directory,"manifest.json"),"utf8")):null;
  const previousEnd=evidence?Date.parse(evidence.at(-1).finishedAt):0;
  const shift=evidence?Date.now()-1000-previousEnd:0;
  const base=Date.now()-3000;
  let index=0;
  return prepareDocumentaryReconciliation({guard:async()=>{},download:async(_,id)=>{
    const n=index++,receipt=evidence?.[n];
    assert.equal(id,order[n]);
    const bytes=receipt?await readFile(join(directory,receipt.file)):fixtureCapture(id);
    const rawSha256=createHash("sha256").update(bytes).digest("hex");
    if(receipt)assert.equal(rawSha256,receipt.sha256);
    return {
      csv:new TextDecoder(receipt?.charset??"utf-8",{fatal:true}).decode(bytes),rawSha256,total:receipt?.total??1,
      startedAt:new Date(receipt?Date.parse(receipt.startedAt)+shift:base+n*500).toISOString(),
      capturedAt:new Date(receipt?Date.parse(receipt.finishedAt)+shift:base+n*500+250).toISOString(),
    };
  }});
}

async function verifyBatch(directory,resolveExclusion=false){
  const prepared=await captured(directory);
  const db=await openDb(resolveExclusion);
  try{
    const {rows:[{attempt}]}=await db.query("select public.eva_open_cert_claim($1,$2) attempt",[c,h]);
    await db.query("update private.eva_open_cert_attempts set started_at=now()-interval '8 minutes' where id=$1",[attempt]);
    const protectedRows=process.env.EVA_DOCUMENTARY_ABSENT_SEED&&directory
      ?JSON.parse(await readFile(process.env.EVA_DOCUMENTARY_ABSENT_SEED,"utf8"))
      :[{internal_id:"999999",currency:"USD",amount_remaining:"10.00",last_modified_at:oldDate,status:"Open"}];
    for(const row of protectedRows)await db.query("insert into eva_sync.invoices(company_id,payload) values($1,$2)",[c,row]);
    const p=async (rows,manifests,holder=h)=>(await db.query(
      "select public.eva_open_cert_publish_documentary($1,$2,$3,$4,$5) receipt",
      [c,holder,attempt,JSON.stringify(rows),JSON.stringify(manifests)])).rows[0].receipt;
    await assert.rejects(p(prepared.rows,prepared.manifests,attempt),error=>error.code==="42501");
    await assert.rejects(db.query("select public.eva_open_cert_publish_documentary($1,$2,$3,$4,$5)",
      [attempt,h,attempt,JSON.stringify(prepared.rows),JSON.stringify(prepared.manifests)]),error=>error.code==="42501");
    const absentHash=structuredClone(prepared.manifests);
    absentHash[0].hash="";
    await assert.rejects(p(prepared.rows,absentHash),/capture identity or hash/);
    const duplicate=structuredClone(prepared.manifests);
    duplicate[0].documents.push(duplicate[0].documents[0]);
    await assert.rejects(p(prepared.rows,duplicate),/TOTAL or unique identities differ/);
    const mismatch=structuredClone(prepared.manifests);
    mismatch[3].documents[0][5]="999999";
    await assert.rejects(p(prepared.rows,mismatch),error=>error.code==="22023");
    const stale=prepared.manifests.map(item=>({...item,startedAt:"2020-01-01T00:00:00.000Z"}));
    await assert.rejects(p(prepared.rows,stale),/outside its ordered attempt window/);
    const changed=structuredClone(prepared.rows);
    changed[0].document_number="UNRELATED";
    await assert.rejects(p(changed,prepared.manifests),/Newly published rows differ/);
    assert.equal((await db.query("select count(*)::int n from eva_sync.publication_pilot")).rows[0].n,0);
    const receipt=await p(prepared.rows,prepared.manifests);
    assert.deepEqual(await p(prepared.rows,prepared.manifests),receipt);
    assert.equal(receipt.fingerprints.length,4);
    assert.equal(receipt.reasons.includes("unresolved_missing_documents"),!resolveExclusion);
    if(resolveExclusion)assert.deepEqual(receipt.pending,[]);
    const {rows:[publication]}=await db.query("select run_id,result from eva_sync.publication_pilot");
    assert.equal(publication.run_id,receipt.run_id);
    assert.equal(publication.result.rows,prepared.rows.length);
    assert.equal(publication.result.completeness_verified,false);
    assert.equal(publication.result.missing_retained,protectedRows.length);
    const {rows:[audit]}=await db.query("select protected_documents from private.eva_open_cert_attempts where id=$1",[attempt]);
    assert.equal(audit.protected_documents.filter(row=>row.confirmed_exclusion).length,1);
    assert.equal((await db.query("select count(*)::int n from eva_sync.invoices")).rows[0].n,prepared.rows.length+protectedRows.length);
    if(directory)console.log(JSON.stringify({documents:prepared.rows.length,isolatedRun:receipt.run_id,protected:publication.result.missing_retained,
      fingerprints:receipt.fingerprints.length,reasons:receipt.reasons}));
  }finally{await db.close();}
}
test("documentary publication verifies the resulting run and rolls back mismatches",async()=>verifyBatch());
if(process.env.EVA_DOCUMENTARY_RECEIPTS){
  test("real four-capture window passes the server RPC in an isolated database",async()=>verifyBatch(process.env.EVA_DOCUMENTARY_RECEIPTS));
}

test("documentary run retains applied exclusions without blocking a score cut",async()=>verifyBatch(undefined,true));
