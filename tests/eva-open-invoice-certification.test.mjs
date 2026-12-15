import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import {makeManifest,assessPublication} from "../diagnostics/eva-open-invoice-certification.mjs";

const scopeHash="a".repeat(64);
const rows=[
  {id:"101",currency:"USD",location:"NJ",remainingMinor:"10001",modifiedAt:"2026-12-14T21:00:00Z"},
  {id:"102",currency:"USD",location:"NJ",remainingMinor:"999999999999999999",modifiedAt:"2026-12-14T21:00:00Z"},
];
const manifest=(n,items=rows,opts={})=>makeManifest({
  captureId:"capture-"+n,scopeHash,startedAt:"2026-12-14T21:0"+n+":00Z",finishedAt:"2026-12-14T21:0"+n+":50Z",
  rawCsv:Buffer.from("fixture"),rawRows:items.length,rows:items,...opts,
});
const first=manifest(1),second=manifest(2,[...rows].reverse());
const source={controlId:"independent-fixture",cutoff:"2026-12-14T21:02:00Z",scopeHash,count:2,keysHash:first.keysHash,totals:first.totals,reconciliationId:"recon-fixture"};
const assess=fields=>assessPublication({runId:"fixture",publishedAt:"2026-12-14T21:03:00Z",publishedRowsHash:first.rowsHash,first,second,source,...fields});
test("certification retains two manifests and exact minor units without issuing a certificate",()=>{
  assert.deepEqual(first.totals,[["USD","NJ","1000000000000010000"]]);
  assert.equal(assess({}).outcome,"candidate_for_independent_review");
  assert.equal(assess({source:null}).outcome,"provisional");
  assert.ok(assess({publishedRowsHash:"wrong"}).reasons.includes("publication_digest_mismatch"));
  assert.ok(assess({source:{...source,count:3}}).reasons.includes("independent_scope_or_count_missing"));
  assert.ok(assess({source:{...source,controlId:first.captureId}}).reasons.includes("independent_scope_or_count_missing"));
});
test("certification preserves gaps and rejects changed documents, duplicate IDs, and missing evidence",()=>{
  assert.throws(()=>manifest(2,[rows[0],rows[0]]),/Duplicate/);
  assert.ok(assess({second:manifest(2,rows,{rawRows:3})}).reasons.includes("download_parse_gap"));
  const alternate=manifest(2,[{...rows[0],remainingMinor:"10000"},{...rows[1],id:"103"}]);
  const result=assess({second:alternate,previousKeys:["101","102","201"]});
  assert.deepEqual(result.onlyFirst,["102"]);
  assert.deepEqual(result.onlySecond,["103"]);
  assert.deepEqual(result.modified,["101"]);
  assert.deepEqual(result.absent,["102","201"]);
  assert.ok(result.reasons.includes("unresolved_missing_documents"));
  assert.equal(assess({previousKeys:["201"],resolvedAbsent:[{id:"201",reason:"closed",evidenceId:"verified-close"}]}).outcome,"candidate_for_independent_review");
});

test("proposed evidence storage isolates companies and never rewrites the publication",async()=>{
  const db=new PGlite();
  const sql=part=>readFile(new URL("../diagnostics/eva-open-invoice-evidence-"+part+".sql",import.meta.url),"utf8");
  const company="00000000-0000-4000-8000-000000000001";
  const other="00000000-0000-4000-8000-000000000002";
  const run="00000000-0000-4000-8000-000000000003";
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema private; create schema eva_sync;
      create table eva_sync.sync_runs(company_id uuid,id uuid,source text,unique(company_id,id,source));
      create table eva_sync.publication_history(run_id uuid,result jsonb);
      insert into eva_sync.sync_runs values('${company}','${run}','openInvoices');
      insert into eva_sync.publication_history values('${run}','{"completeness_verified":false}');
    `);
    await db.exec(await sql("preflight"));
    await db.exec(await sql("proposed"));
    await db.exec(await sql("verify"));
    await db.exec(await sql("revert"));
    await db.exec(await sql("proposed"));
    const record=target=>db.query("insert into private.eva_open_invoice_observations values($1,$2,'openInvoices',now(),$3,$4)",[target,run,scopeHash,first.rowsHash]);
    await assert.rejects(record(other),error=>error.code==="23503");
    await record(company);
    await assert.rejects(db.exec(await sql("revert")),/Retain audit evidence/);
    await db.exec("rollback");
    assert.deepEqual((await db.query("select result from eva_sync.publication_history")).rows,[{result:{completeness_verified:false}}]);
  }finally{await db.close();}
});
