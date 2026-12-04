import { test } from "node:test";
import assert from "node:assert/strict";
import { readApplicable } from "../integrations/netsuite-browser/read-applicable.mjs";

const origin = "https://5616726.app.netsuite.com";
const pathname = "/app/accounting/transactions/custpymt.nl";
const href = `${origin}${pathname}?entity=23217`;

function table(headers, records) {
  return { rows: [headers, ...records].map((values, rowIndex) => ({
    rowIndex,
    cells: values.map((textContent) => ({ textContent })),
  })) };
}

test("lee facturas y créditos del cliente sin enviar un pago", async (context) => {
  const fixtures = [
    table(["Apply", "Date", "Type", "Ref No.", "Orig. Amt.", "Amt. Due", "Payment", "Comments"], [
      ["", "11/27/2026", "Invoice", "INV369059", "4,000.00", "3,128.75", "", "Entregar por atrás"],
      ["", "11/27/2026", "Payment", "12345", "100.00", "100.00", ""],
    ]),
    table(["Date", "Type", "Ref No.", "Amount Remaining"], [
      ["11/25/2026", "Credit Memo", "235588", "(32.27)"],
      ["11/25/2026", "Credit Memo", "235589", ""],
    ]),
  ];
  globalThis.location = { origin, pathname: "/app/center/card.nl" };
  globalThis.document = {};
  globalThis.DOMParser = class { parseFromString() { return { querySelectorAll: () => fixtures }; } };
  context.mock.method(globalThis, "fetch", async (requestUrl, request) => {
    assert.equal(requestUrl, href);
    assert.equal(request.method, undefined);
    assert.equal(request.credentials, "same-origin");
    assert.equal(request.redirect, "error");
    return new Response("<html></html>");
  });
  const result = await readApplicable(href);
  assert.deepEqual(result.rows.map(({ document, credit, remaining }) => ({ document, credit, remaining })), [
    { document: "INV369059", credit: false, remaining: "3,128.75" },
    { document: "235588", credit: true, remaining: "(32.27)" },
  ]);
  assert.equal(result.rows[0].comments, "Entregar por atrás");
  assert.equal(result.incomplete, true);
});

test("la lectura renderizada requiere el cliente y la ruta solicitados", async () => {
  globalThis.location = { origin, pathname, href: href.replace("23217", "23176") };
  assert.deepEqual(await readApplicable(href, true), { needsSearchPage: true });
  assert.match((await readApplicable(href.replace(origin, "https://example.com"), true)).error, /inválida/);
});

test("usa el número de factura al final de la referencia de NetSuite", async () => {
  const { invoiceNumber, invoiceQuery } = await import("../app/invoice-number.ts");
  assert.equal(invoiceNumber("00000000000000000000369059INV369059"), "INV369059");
  assert.equal(invoiceQuery("inv 369059"), "INV369059");
  assert.equal(invoiceQuery("369059"), "INV369059");
  assert.equal(invoiceQuery("HAMPTON"), null);
});

test("reconoce fechas de NetSuite con año corto o clave de ordenación", async () => {
  const { invoiceDate } = await import("../app/invoice-number.ts");
  assert.equal(invoiceDate("00002026112711/27/26"), "2026-11-27");
  assert.equal(invoiceDate("11/27/2026 7:30 AM"), "2026-11-27");
  assert.equal(invoiceDate("02/30/2026"), "");
});

test("espera el contenido de Apply y distingue el estado vacío explícito", async () => {
  globalThis.location = { origin, pathname, href };
  const header = ["Apply", "Date", "Type", "Ref No.", "Amt. Due"];
  globalThis.document = { querySelectorAll: () => [table(header, [])] };
  assert.deepEqual(await readApplicable(href, true), { needsSearchPage: true });
  globalThis.document = { querySelectorAll: () => [table(header, [["No records to show"]])] };
  assert.deepEqual((await readApplicable(href, true)).rows, []);
  globalThis.document = { querySelectorAll: () => [table(header, [["", "11/27/2026", "Invoice", "INV369061", "$100.00"]])] };
  assert.equal((await readApplicable(href, true)).rows[0].document, "INV369061");
});

test("usa el enlace de factura cuando NetSuite no muestra la columna Type", async () => {
  globalThis.location = { origin, pathname, href };
  const grid = table(["Date", "Ref No.", "Amount Due"], [["11/27/2026", "00000INV369061", "100.00"]]);
  grid.rows[1].cells[1].querySelector = () => ({
    textContent: "INV369061", getAttribute: () => "/app/accounting/transactions/custinvc.nl?id=10",
  });
  globalThis.document = { querySelectorAll: () => [grid] };
  const [row] = (await readApplicable(href, true)).rows;
  assert.equal(row.document, "INV369061");
  assert.equal(row.invoiceId, "10");
});
