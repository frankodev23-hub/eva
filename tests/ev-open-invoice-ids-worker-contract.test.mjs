import assert from "node:assert/strict";
import { test } from "node:test";
import { reports, validateEvCsv } from "../integrations/netsuite-browser/ev-csv.mjs";

test("the production CSV download validator accepts 2895 and enforces Internal ID uniqueness",()=>{
 const header=reports.openInvoiceIds.headers.join(",");
 const row="12345,INV12345,NJ,009,125.00,25.00,100.00,12/15/2026 9:30 am,12/15/2026 9:31 am";
 assert.equal(validateEvCsv("openInvoiceIds",header+"\n"+row).rows,1);
 assert.throws(()=>validateEvCsv("openInvoiceIds",header+"\n"+row+"\n"+row),/Clave duplicada/);
 assert.throws(()=>validateEvCsv("openInvoiceIds",header+"\n"+row.replace(/^12345/,"")),/Clave faltante/);
});
