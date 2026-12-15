import assert from "node:assert/strict";
import {test} from "node:test";
import {cadOpenInvoicePolicy,certificationManifest,createCadCertificationTask,parseOpenInvoiceControl,runControlWindow} from "../diagnostics/eva-open-invoice-control-2894.mjs";
import {buildEvUrl,validateEvCsv} from "../integrations/netsuite-browser/ev-csv.mjs";

const header="location,location_id,Count of invoice_count,Sum of amount,Sum of amount_paid,Sum of amount_remaining,Maximum of last_modified_at";
const stamp="2026-12-14T20:00:00Z";
const control=header+"\nNJ,1,1,100.11,20.00,80.11,"+stamp+"\nTotal,,1,100.11,20.00,80.11,"+stamp;
const invoices=[{internal_id:"23",location_id:"1",currency:"USD",amount:"100.11",amount_paid:"20.00",amount_remaining:"80.11",last_modified_at:stamp}];
test("2894 keeps the grand total separate and preserves exact decimal cents",()=>{
  const fixture=header+'\nNJ,1,1913,"3.281.838,18","296.632,11","2.985.206,07",'+stamp+
    '\nTotal general,,1913,"3.281.838,18","296.632,11","2.985.206,07",'+stamp;
  const result=parseOpenInvoiceControl(fixture,"es");
  assert.deepEqual(Object.keys(result.locations),["1"]);
  assert.equal(result.total.remaining,"298520607");
  assert.equal(result.total.original,"328183818");
  const blankTotalDate=header+"\nNJ,1,1,80.11,.00,80.11,"+stamp+"\nTotal,,1,80.11,.00,80.11,";
  assert.equal(parseOpenInvoiceControl(blankTotalDate).total.paid,"0");
  assert.throws(()=>parseOpenInvoiceControl(control.replace("Total,,1","Total,,2")),/control_total_mismatch/);
  assert.throws(
    ()=>parseOpenInvoiceControl(control.replace("Total,,1,100.11,20.00,80.11","Total,,1,100.10,20.00,80.10")),
    error=>error.message==="control_total_mismatch"&&error.controlDelta.remaining==="1"
  );
  assert.equal(validateEvCsv("openInvoicesControl",control).rows,2);
  assert.equal(new URL(buildEvUrl("openInvoicesControl","all")).searchParams.get("searchid"),"2894");
});

test("worker control evidence records a digest and never fabricates an origin total",async()=>{
  const manifest=await certificationManifest(2894,{csv:control});
  assert.match(manifest.hash,/^[a-f0-9]{64}$/);
  assert.equal(manifest.total,null);
  assert.equal(manifest.control.total.count,1);
  assert.equal((await certificationManifest(2894,{csv:"invalid"})).invalid,true);
});

test("CAD alone uses company USD and runs at most once per hour without claiming a busy sync lease",async()=>{
  const {companyId,account,basisFields}=cadOpenInvoicePolicy;
  let clock=0,last=null,idle=false,downloads=0;
  const tick=createCadCertificationTask({clock:()=>clock,loadLastAttempt:async()=>last,
    saveLastAttempt:async(_,at)=>{last=at;},tryWithIdleLease:async(_,run)=>idle?run():null});
  const options={companyId,account,runId:"cad-fixture",parseInvoices:()=>invoices,normalizeTime:Date.parse,
    previousKeys:["23"],saveEvidence:async()=>{},download:async id=>{
      downloads++;
      return {csv:id===2894?control:"detail",total:1,sourceEvidence:{id:"capture-"+downloads,account,
        scopeHash:"same-scope",basisCurrency:"USD",baseMoneyFields:basisFields}};
    }};
  assert.equal((await tick({...options,companyId:"other"})).state,"out_of_scope");
  assert.equal((await tick(options)).state,"deferred");
  assert.equal(downloads,0);
  idle=true;
  const [first,duplicate]=await Promise.all([tick(options),tick(options)]);
  assert.equal(first.outcome,"candidate_for_independent_review");
  assert.equal(duplicate.state,"busy");
  clock=3599999;
  assert.equal((await tick(options)).state,"not_due");
  assert.equal(downloads,4);
  clock=3600000;
  const rejected=await tick({...options,parseInvoices:()=>[{...invoices[0],currency:"EUR"}]});
  assert.equal(rejected.outcome,"provisional");
  assert.equal(downloads,8);
});
test("the four downloads run in order and missing currency attestation retains provisional status",async()=>{
  const calls=[];
  const args={runId:"fixture",download:async id=>{calls.push(id);return id===2894?{csv:control}:{csv:"detail",total:1};},
    parseInvoices:()=>invoices,normalizeTime:Date.parse,saveEvidence:async()=>{},previousKeys:["23"]};
  const result=await runControlWindow(args);
  assert.deepEqual(calls,[2894,2883,2883,2894]);
  assert.deepEqual(result.reasons,["currency_scope_or_basis_unverified"]);
  const confirmBasis=()=>({scopeEvidenceId:"scope",basisEvidenceId:"base",currencyEvidenceId:"usd"});
  assert.equal((await runControlWindow({...args,confirmBasis})).outcome,"candidate_for_independent_review");
  assert.ok((await runControlWindow({...args,confirmBasis,previousKeys:["23","44"]})).reasons.includes("invoice_discrepancies"));
  assert.ok((await runControlWindow({...args,confirmBasis,saveEvidence:()=>{throw Error("fixture");}})).reasons.includes("evidence_storage_failed"));
});

test("the automatic worker reconciles its four captures and stops on mismatch or preemption",async()=>{
  const {prepareOpenInvoiceReconciliation}=await import("../integrations/netsuite-browser/ev-open-invoice-certification.mjs");
  const {reports}=await import("../integrations/netsuite-browser/ev-csv.mjs");
  const modified="12/14/2026 3:00 PM";
  const row={...invoices[0],customer_id:"31",document_number:"INV23",status:"Open",last_modified_at:modified};
  const csv=reports.openInvoices.headers.join(",")+"\n"+reports.openInvoices.headers.map(key=>row[key]??"").join(",");
  const controlCsv=control.replaceAll(stamp,modified);
  const calls=[];
  const download=async (_,id)=>{
    calls.push(id);
    return id===2894?{csv:controlCsv}:{csv,total:1};
  };
  const result=await prepareOpenInvoiceReconciliation({download,guard:async()=>{}});
  assert.deepEqual(calls,[2894,2883,2883,2894]);
  assert.equal(result.rows[0].internal_id,"23");
  assert.equal(result.manifests.length,4);
  calls.length=0;
  await assert.rejects(prepareOpenInvoiceReconciliation({download,guard:async()=>{
    if(calls.length===1)throw Error("Operational work is due");
  }}),/Operational work is due/);
  assert.deepEqual(calls,[2894]);
  await assert.rejects(prepareOpenInvoiceReconciliation({guard:async()=>{},
    download:async (_,id)=>id===2894?{csv:controlCsv}:{csv,total:2}
  }),/contadores/);
  await assert.rejects(prepareOpenInvoiceReconciliation({guard:async()=>{},
    download:async (_,id)=>id===2894?{csv:controlCsv}:{csv,total:null}
  }),/TOTAL de 2883 no verificable/);
  let detailCaptures=0;
  await assert.rejects(prepareOpenInvoiceReconciliation({guard:async()=>{},
    download:async (_,id)=>id===2894?{csv:controlCsv}:{
      csv:++detailCaptures===1?csv:csv.replace("INV23","INV24"),total:1
    }
  }),/Capturas 2883 distintas/);
});

test("2894 reports separate HTTP, first byte and body timings and clears cancellation state",async context=>{
  const {readEvCsv}=await import("../integrations/netsuite-browser/read-ev-csv.mjs");
  const originalLocation=globalThis.location;
  globalThis.location={origin:"https://5616726.app.netsuite.com"};
  context.after(()=>{globalThis.location=originalLocation;});
  context.mock.method(globalThis,"fetch",async()=>new Response(control,{
    headers:{"content-type":"application/comma-separated-values; charset=utf-8"}
  }));
  const url=buildEvUrl("openInvoicesControl","all");
  const valid=await readEvCsv(url,"test-control");
  assert.equal(valid.text,control);
  assert.equal(valid.timings.phase,"complete");
  assert.equal(valid.timings.status,200);
  assert.ok(valid.timings.first_chunk_ms>=valid.timings.headers_ms);
  assert.ok(valid.timings.body_ms>=0);
  assert.equal(globalThis.evaEvDownloads.has("test-control"),false);
});


test("rejected observations retain the exact document and location without constructing a new cutoff",async()=>{
  const {prepareOpenInvoiceReconciliation}=await import("../integrations/netsuite-browser/ev-open-invoice-certification.mjs");
  const {reports}=await import("../integrations/netsuite-browser/ev-csv.mjs");
  const modified="12/14/2026 3:00 PM";
  const row={...invoices[0],customer_id:"31",document_number:"INV23",status:"Open",last_modified_at:modified,created_at:modified};
  const csvFor=item=>reports.openInvoices.headers.map(key=>item[key]??"").join(",");
  let detail=0,rejection;
  await assert.rejects(prepareOpenInvoiceReconciliation({guard:async()=>{},onRejected:async receipt=>{rejection=receipt;},
    download:async (_,id)=>id===2894?{csv:control.replaceAll(stamp,modified)}:{
      csv:[reports.openInvoices.headers.join(","),csvFor(row),...(++detail===2?[csvFor({...row,internal_id:"24",location_id:"2"})]:[])].join("\n"),total:detail
    }
  }),/Capturas 2883 distintas/);
  assert.deepEqual(rejection.locations,["2"]);
  assert.equal(rejection.documents[0].id,"24");
  assert.equal(rejection.documents[0].after.created_at,modified);
  assert.equal(rejection.documents[0].before,null);
  assert.equal(rejection.captures.length,4);
  assert.ok(rejection.captures.every(item=>/^[a-f0-9]{64}$/.test(item.hash)));
});
