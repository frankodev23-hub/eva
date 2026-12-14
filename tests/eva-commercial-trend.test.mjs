import assert from "node:assert/strict";
import { test } from "node:test";
import { accumulateCommercialPeriods } from "../app/commercial-trend-data.mjs";

test("orders observations, accumulates exact integer cents and does not fill unobserved periods", () => {
  const points = [
    { period: "2026-04-01", cents: 1400, invoices: 1 },
    { period: "2026-01-01", cents: 5000, invoices: 2 },
    { period: "2026-03-01", cents: -1100, invoices: 1 },
  ];
  assert.deepEqual(accumulateCommercialPeriods(points, false).map(({ value }) => value), [5000, -1100, 1400]);
  assert.deepEqual(accumulateCommercialPeriods(points, true).map(({ value }) => value), [5000, 3900, 5300]);
  assert.equal(accumulateCommercialPeriods(points, true).some(({ period }) => period === "2026-02-01"), false);
  assert.deepEqual(accumulateCommercialPeriods([], true), []);
});
