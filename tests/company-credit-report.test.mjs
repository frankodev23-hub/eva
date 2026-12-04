import assert from "node:assert/strict";
import { test } from "node:test";
import { readCompanyCreditRows } from "../app/company-credit-report.mjs";

const report = (...invoices) => ({ complete: true, verifiedTotal: invoices.length, hasRemaining: true, invoices });
const credit = (document, remaining, status) => ({ document, remaining, status, customer: "TWIN CITY NEWARK", credit: true });
test("la actualización general divide rangos saturados y conserva ambos créditos disponibles", async () => {
  const visited = [];
  const rows = await readCompanyCreditRows(async (from, to) => {
    visited.push([from, to]);
    if (from !== to) throw new Error("La consulta supera el límite de 100 páginas.");
    return from.endsWith("01") ? report(credit("CM233050", "$32.62"), credit("CM500", "", "Fully Applied"))
      : report(credit("CM233051", "($67.73)"));
  }, undefined, "2026-12-01", "2026-12-02");
  assert.deepEqual(visited, [["2026-12-01", "2026-12-02"], ["2026-12-01", "2026-12-01"], ["2026-12-02", "2026-12-02"]]);
  assert.equal(rows.reduce((total, row) => total + row.cents, 0), -10035);
});
test("una respuesta parcial o un crédito abierto sin saldo no reemplaza la cartera", async () => {
  await assert.rejects(readCompanyCreditRows(async () => ({ ...report(), verifiedTotal: 2 })), /no verificó/);
  await assert.rejects(readCompanyCreditRows(async () => report(credit("CM233050", "", "Open"))), /sin saldo verificable/);
});
