import assert from "node:assert/strict";
import { test } from "node:test";
import { salesCsv, salesTrend } from "../app/sales-trend.ts";

test("keeps the reported sales of a pending month and identifies them as partial", () => {
  assert.deepEqual(salesTrend({ "2026-12-01": 2_197_931 }, ["2026-12-01"], "monthly"), [
    { date: "2026-12-01", amount: 2_197_931, value: 2_197_931, partial: true },
  ]);
});

test("exports commercial cents with CSV escaping and protects spreadsheet cells", () => {
  assert.match(salesCsv([{date:"2026-12-13",number:"INV1",customer:'=F("x")',amount:2_197_931,route:"North, 2"}]),
    /"'=F\(""x""\)","","","North, 2",21979\.31$/);
});

test("does not fill a coverage gap and propagates it to subsequent cumulative points", () => {
  const months = { "2026-12-01": 800, "2026-10-01": -300 };
  assert.deepEqual(salesTrend(months, ["2026-11-01"], "cumulative"), [
    { date: "2026-10-01", amount: -300, value: -300, partial: false },
    { date: "2026-12-01", amount: 800, value: 500, partial: true },
  ]);
  assert.deepEqual(salesTrend({}, ["2026-11-01"], "monthly"), []);
  assert.equal(salesTrend(months, [], "monthly")[1].value, 800);
});
