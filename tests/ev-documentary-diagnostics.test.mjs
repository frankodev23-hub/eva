import assert from "node:assert/strict";
import { test } from "node:test";
import { documentaryRejectionSummary } from "../integrations/netsuite-browser/ev-documentary-diagnostics.mjs";

test("documentary rejection retains the SQLSTATE and bounded evidence for the server", () => {
 const record = {message:"Timeout Bearer private-token", differenceCount:75,
  documents:Array.from({length:75},(_, i)=>({id:String(i+1), before:"sensitive payload".repeat(5000)})),
  captures:[{report:2895,hash:"a".repeat(64),total:75}]};
 const summary = documentaryRejectionSummary(record, {code:"57014"}, "Publicación documental");
 assert.equal(summary.sqlstate, "57014");
 assert.equal(summary.differenceCount,75);
 assert.equal(summary.documentIds.length,50);
 assert.equal(summary.captures[0].hash,"a".repeat(64));
 assert.doesNotMatch(JSON.stringify(summary), /private-token|sensitive payload/);
 assert.ok(Buffer.byteLength(JSON.stringify(summary)) < 65536);
});
