import assert from "node:assert/strict";
import { test } from "node:test";
import { backgroundSources, intervals, nextBackgroundSource } from "../integrations/netsuite-browser/ev-scheduler.mjs";

test("prioriza incrementales al coincidir turnos y conserva los plazos de las demás fuentes", () => {
  const now = 600000;
  const future = Object.fromEntries(backgroundSources.map((source) => [source, now + 1]));
  const due = { ...future, customerBalances: now - 1000, invoices: now, items: now, inventory: now };
  assert.equal(nextBackgroundSource({ due }, now), "invoices");
  assert.equal(nextBackgroundSource({ due: { ...due, inventory: now - 61000 } }, now), "inventory");
  assert.equal(nextBackgroundSource({ due: { ...future, items: now, inventory: now } }, now), "items");
  assert.equal(nextBackgroundSource({ mode: "financial", due: { ...future, items: now, inventory: now } }, now), undefined);
  assert.equal(intervals.invoices, 5);
  assert.equal(intervals.items, 30);
});
