import assert from "node:assert/strict";
import { test } from "node:test";
import { readReceivablesPage } from "../integrations/netsuite-browser/read-receivables.mjs";

const row = (...data) => ({ cells: data.map((textContent) => ({ textContent })) });
const header = row("Edit | View", "Sales Rep", "Name", "Document Number", "Due Date/Receive By",
  "Amount", "Amount Remaining", "Days Open ▼", "Status", "CAD Territory (Transaction)");
const record = (number) => row("View", "Ana", "Cliente demo", number, "03/07/2026", "827.10", "627.10", "286", "Open", "Ruta 1");
const page = (invoice, next) => ({
  body: { textContent: "FR Customer Open Inv AR Employees: Results TOTAL: 2" },
  querySelectorAll: (selector) => selector === "table" ? [{ rows: [header, record(invoice)] }] : next ? [next] : [],
});

test("2474 conserva el saldo, el vencimiento y los días abierta sin confundirlos", () => {
  let clicked = false;
  const next = { title: "Next", getAttribute: () => "", click: () => { clicked = true; } };
  const first = readReceivablesPage("", 0, page("INV1", next));
  assert.equal(first.done, false);
  assert.equal(clicked, true);
  assert.equal(first.rows[0].original, "827.10");
  assert.equal(first.rows[0].remaining, "627.10");
  assert.equal(first.rows[0].dueDate, "03/07/2026");
  assert.equal(first.rows[0].daysOpen, "286");
  assert.equal(readReceivablesPage(first.signature, 1, page("INV2")).done, true);
  assert.match(readReceivablesPage("", 0, page("INV1")).error, /más páginas/);
});

test("2474 reconoce un contador pegado al rango y encabezados en una tabla aparte", () => {
  const report = {
    body: { textContent: "FR Customer Open Inv AR Employees: Results 286 — 35TOTAL: 1" },
    querySelectorAll: (selector) => selector === "table" ? [{ rows: [header] }, { rows: [record("INV1")] }] : [],
  };
  assert.equal(readReceivablesPage("", 0, report).rows[0].document, "INV1");
  assert.match(readReceivablesPage("", 0, { ...report, body: { textContent: "Cargando" } }).pending, /TOTAL/);
});

test("2474 general captura todos los tipos y conserva el Document ID", () => {
  const columns = row("Edit | View", "Name", "Type", "Document Number", "Date Created", "Amount", "Amount Remaining", "Document ID", "Customer ID");
  const report = {
    body: { textContent: "FR INV CRED GENERAL: Results TOTAL: 2" },
    querySelectorAll: (selector) => selector === "table" ? [{ rows: [columns,
      row("View", "Cliente", "Invoice", "INV1", "12/01/2026 3:36 pm", "488.34", "488.34", "17868886", ""),
      row("View", "Cliente", "Customer Deposit", "DEP2", "12/01/2026", "-3.00", "", "17868887", "1001")] }] : [],
  };
  const result = readReceivablesPage("", 0, report, true);
  assert.equal(result.done, true);
  assert.deepEqual(result.rows.map((record) => [record.type, record["document id"]]), [
    ["Invoice", "17868886"], ["Customer Deposit", "17868887"],
  ]);
  assert.match(readReceivablesPage("", 0, page("INV1"), true).pending, /FR INV CRED GENERAL/);
});
