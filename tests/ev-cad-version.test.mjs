import { reconciliationSources } from "../integrations/netsuite-browser/ev-scheduler.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { meetsCadMinimum } from "../app/business/ev-import/cad-version.ts";

test("installed CAD release and numeric successors meet the minimum", () => {
  const manifest = JSON.parse(readFileSync(new URL("../integrations/netsuite-browser/manifest.json", import.meta.url)));
  for (const v of [manifest.version,"2.0.4","2.0.4.0","2.0.4.2","2.0.4.10","2.0.10","2.1.0"])
    assert.equal(meetsCadMinimum(v), true, v);
});

test("old, absent and malformed versions fail closed", () => {
  for (const v of ["2.0.3.65535","2.0","1.99.99.99",undefined,null,"","2.0.4.x","2.0.4.2.1","2..4","2.0.4.65536"])
    assert.equal(meetsCadMinimum(v), false, String(v));
});

test("CAD still coordinates the eight financial sources", () => {
  assert.deepEqual([...reconciliationSources].sort(), ["customerBalances","invoices","creditMemos","payments","paymentApplications","unappliedPayments","openInvoices","openCreditMemos"].sort());
});
