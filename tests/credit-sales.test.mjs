import assert from "node:assert/strict";
import test from "node:test";
import { readCreditSales } from "../integrations/netsuite-browser/read-credit-sales.mjs";

const cell = (textContent, raw) => ({ textContent, getAttribute: (name) => name === "rawvalue" ? raw ?? null : null });
const row = (...cells) => ({ cells: cells.map((value) => typeof value === "string" ? cell(value) : value) });

test("lee Item: Sales Price separado de Total Revenue y asocia la tienda agrupada", () => {
  const rows = [
    row("Customer", "Transaction Type", "Date", "Document Number", "Item: Name",
      "Item: Description (Sales)", "Item: Sales Price", "Total Revenue"),
    row({ textContent: "Tienda demo", getAttribute: (name) => name === "data-with-collapser" ? "true" : null }),
    row("", "Invoice", "12/03/2026", "INV369665", "01-0062", "Del Frutal x24", cell("$17.04", "17.04"), cell("$16.36", "16.36")),
    row("", "Invoice", "12/03/2026", "INV369666", "01-0062", "Del Frutal x24", cell("$0.00", "0.00"), cell("$0.00", "0.00")),
    row("", "Credit Memo", "12/03/2026", "CM123", "01-0062", "Del Frutal x24", cell("$0.00", "0.00")),
    row("Total - Tienda demo", "", "", "", "", "", "", cell("$16.36", "16.36")),
  ];
  const result = readCreditSales("", { querySelectorAll: () => [{ rows }] });
  assert.equal(result.foundHeader, true);
  assert.equal(result.incomplete, false);
  assert.deepEqual(result.sales.map(({ customer, invoice, salesPrice }) => ({ customer, invoice, salesPrice })), [
    { customer: "Tienda demo", invoice: "INV369665", salesPrice: "17.04" },
    { customer: "Tienda demo", invoice: "INV369666", salesPrice: "0.00" },
  ]);
});

test("abre el grupo solicitado y espera antes de confirmar su historial", () => {
  let clicks = 0;
  const toggle = { dataset: {}, getAttribute: () => "https://example.test/images/forms/plus.svg", click: () => clicks++ };
  const group = (name, image) => ({
    textContent: name,
    getAttribute: () => "true",
    querySelector: () => image,
  });
  const rows = [
    row("Customer", "Transaction Type", "Date", "Document Number", "Item: Name",
      "Item: Description (Sales)", "Item: Sales Price", "Total Revenue"),
    row(group("DONA CHIVIS", toggle)),
  ];
  const report = { querySelectorAll: () => [{ rows }] };
  assert.equal(readCreditSales("DONA CHIVIS", report).pendingGroups, true);
  assert.equal(readCreditSales("DONA CHIVIS", report).pendingGroups, true);
  assert.equal(clicks, 1);
  toggle.getAttribute = () => "/images/forms/minus.svg";
  rows.push(row("", "Invoice", "01/26/2023", "INV241047", "12-0291", "Head & Sh", cell("$12.18", "12.18"), cell("$0.00", "0.00")));
  const result = readCreditSales("DONA CHIVIS", report);
  assert.equal(result.pendingGroups, false);
  assert.equal(result.sales[0].salesPrice, "12.18");
  assert.deepEqual(readCreditSales("Otra tienda", report).sales, []);
});

test("reconoce el aviso completo de NetSuite como historial vacío", () => {
  const report = {
    querySelectorAll: () => [],
    querySelector: () => ({ textContent: "No Data Available\nThere is no data available for the date/period range selected. Please select a different date/period range or click Help to read more about this report." }),
  };
  assert.equal(readCreditSales("NEW ROCHELLE FARMS", report).emptyReport, true);
  report.querySelector = () => ({ textContent: "No Data Available while loading" });
  assert.equal(readCreditSales("NEW ROCHELLE FARMS", report).emptyReport, false);
});
