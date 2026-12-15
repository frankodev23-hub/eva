import test from "node:test";
import assert from "node:assert/strict";
import {readDetail,readOriginalControl,detailDifferences,summarize} from "../diagnostics/eva-open-invoice-ids-2895.mjs";

const header="internal_id,document_number,location,location_id,amount,amount_paid,amount_remaining,created_at,last_modified_at";
const date="12/15/2026 10:15 am";
const invoice=(id,loc,amount,paid,remaining)=>[id,"INV"+id,loc?"NJ":"",loc,amount,paid,remaining,date,date].join(",");
const first=invoice("31","2","27.78",".00","27.78");
const next=invoice("32","2","100.01","20.00","80.01");

test("2895 counts unique IDs separately and sums cents exactly by location",()=>{
 const data=readDetail([header,first,next].join("\n"),2895,2);
 assert.equal(data.unique,2);
 assert.equal(data.sorted,true);
 assert.deepEqual(summarize(data.rows)["2"].cents,["12779","2000","10779"]);
 const duplicate=readDetail([header,next,first,first].join("\n"),2895,3);
 assert.equal(duplicate.count,3);
 assert.equal(duplicate.unique,2);
 assert.equal(duplicate.sorted,false);
 assert.deepEqual(duplicate.duplicates,["31"]);
});

test("missing locations and identity differences remain visible without merging cuts",()=>{
 const old=readDetail([header,first].join("\n"),2895,1);
 const newCut=readDetail([header,invoice("31","","27.78",".00","27.78"),next].join("\n"),2895,2);
 assert.deepEqual(newCut.unlocated,["31"]);
 assert.deepEqual(detailDifferences(old,newCut).map(row=>row.id),["31","32"]);
 assert.equal(old.rows.size,1);
});

test("raw control totals remain separate when the origin returns a 27.78 discrepancy",()=>{
 const csv=["location,location_id,Count of invoice_count,Sum of amount,Sum of amount_paid,Sum of amount_remaining,Maximum of last_modified_at",
   "NJ,2,1,100.01,20.00,80.01,"+date,"Total,,2,127.79,20.00,107.79,"].join("\n");
 const control=readOriginalControl(csv);
 assert.equal(control.total.count-control.locationSum.count,1);
 assert.equal(BigInt(control.total.cents[2])-BigInt(control.locationSum.cents[2]),2778n);
});

test("a four-capture candidate rejects stale or inconsistent observations",async()=>{
 const {assessDocumentaryWindow}=await import("../diagnostics/eva-open-invoice-ids-2895.mjs");
 const start=Date.parse("2026-12-15T15:00:00Z");
 const captures=[2895,2883,2883,2895].map((id,i)=>{
   const csv=id===2883?[header+",currency",first+",USD"].join("\n"):[header,first].join("\n");
   return {id,sha256:"a".repeat(64),startedAt:new Date(start+i*1000).toISOString(),
     finishedAt:new Date(start+i*1000+500).toISOString(),detail:readDetail(csv,id,1)};
 });
 assert.deepEqual(assessDocumentaryWindow(captures,start+5000),{eligible:true,issues:[]});
 assert.ok(assessDocumentaryWindow(captures,start+13*60000).issues.includes("capture_window_expired"));
 const changed={...captures[3],detail:readDetail([header,next].join("\n"),2895,1)};
 assert.ok(assessDocumentaryWindow([...captures.slice(0,3),changed],start+5000).issues.includes("documentary_cuts_differ"));
});
