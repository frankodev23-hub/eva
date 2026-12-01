import assert from "node:assert/strict";
import { test } from "node:test";
import { readInvoices } from "../integrations/netsuite-browser/read-invoices.mjs";
import { buildInvoiceSearch } from "../integrations/netsuite-browser/invoice-search.mjs";
import { currentInvoiceWeek } from "../app/invoice-week.ts";

for (const key of ["location", "document", "DOMParser"]) {
  if (!(key in globalThis)) Object.defineProperty(globalThis, key, { value: undefined, writable: true, configurable: true });
}

const range = { from: "2026-11-30", to: "2026-12-06" };
const search = buildInvoiceSearch(range.from, range.to).href;
const cells = (items) => ({ cells: items.map((textContent) => ({ textContent, querySelector: () => null })) });
const fixture = (...rows) => ({ querySelectorAll: () => [{ rows: rows.map(cells) }] });
const grid = fixture(
  ["Date", "Type", "Document Number", "Name", "Status", "Amount Remaining"],
  ["11/30/2026", "Invoice", "INV1", "Cliente demo", "Open", "28.00"],
  ["11/30/2026", "Credit Memo", "CM1", "Cliente demo", "", ""],
);

test("lee la respuesta nueva sin enviar tokens ni filas de otros tipos", async (context) => {
  globalThis.location = { href: search + "&_csrf=private" };
  globalThis.document = fixture([]);
  globalThis.DOMParser = class { parseFromString() { return grid; } };
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.searchParams.get("_csrf"), null);
    assert.equal(url.searchParams.get("Transaction_TRANDATEfrom"), "11/30/2026");
    assert.equal(url.searchParams.get("Transaction_TRANDATEto"), "12/06/2026");
    assert.equal(url.searchParams.get("Transaction_TRANDATEmodi"), "WITHIN");
    assert.equal(url.searchParams.get("searchid"), "2866");
    assert.equal(url.searchParams.get("Transaction_TYPE"), "CustInvc");
    assert.equal(options.credentials, "same-origin");
    assert.equal(options.method, undefined);
    return new Response("<html>response</html>", { headers: { "Content-Type": "text/html" } });
  });
  const result = await readInvoices(search);
  assert.equal(result.source, "response");
  assert.equal(result.hasStatus, true);
  assert.deepEqual(result.invoices, [{
    date: "11/30/2026", document: "INV1", customer: "Cliente demo",
    status: "Open", amount: "", remaining: "28.00",
  }]);
  assert.equal(JSON.stringify(result).includes("_csrf"), false);
});

test("distingue lectura de la pestaña, acceso rechazado y búsqueda equivocada", async (context) => {
  globalThis.location = { href: search };
  globalThis.document = grid;
  const network = context.mock.method(globalThis, "fetch", async () => new Response(null, { status: 400 }));
  assert.equal((await readInvoices(search)).source, "visible");
  network.mock.mockImplementation(async () => new Response(null, { status: 403 }));
  assert.match((await readInvoices(search)).error, /rechazó/);
  globalThis.location = { href: "https://different.example.test/" };
  assert.match((await readInvoices(search)).error, /sesión/);
  assert.equal(network.mock.callCount(), 2);
});


test("consulta 2866 desde una página de NetSuite diferente", async (context) => {
  globalThis.location = { href: "https://5616726.app.netsuite.com/app/center/card.nl?searchid=123&Transaction_LOCATION=wrong" };
  globalThis.document = fixture([]);
  globalThis.DOMParser = class { parseFromString() { return grid; } };
  context.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url.pathname, "/app/common/search/searchresults.nl");
    assert.equal(url.searchParams.get("searchid"), "2866");
    assert.equal(url.searchParams.get("Transaction_LOCATION"), "@ALL@");
    assert.equal(url.searchParams.get("sortdir"), "DESC");
    return new Response("<html>response</html>", { headers: { "Content-Type": "text/html" } });
  });
  assert.equal((await readInvoices(search)).invoices[0].document, "INV1");
});

test("el puente acepta Employee, consulta desde el inicio de NetSuite y cierra su pestaña temporal", async () => {
  let listener;
  const closed = [];
  const searchUrl = search;
  globalThis.chrome = {
    runtime: { onMessageExternal: { addListener(callback) { listener = callback; } } },
    tabs: {
      async query({ url }) {
        assert.equal(url, "https://5616726.app.netsuite.com/*");
        return [{ id: 12, windowId: 2, url: "https://5616726.app.netsuite.com/app/center/card.nl" }];
      },
      async create(options) {
        assert.equal(options.active, false);
        assert.equal(options.windowId, 2);
        assert.equal(new URL(options.url).searchParams.get("searchid"), "2866");
        return { id: 13 };
      },
      async get(id) { assert.equal(id, 13); return { id, active: false, status: "complete", url: searchUrl }; },
      async remove(id) { closed.push(id); },
    },
    scripting: {
      async executeScript({ target, args }) {
        assert.deepEqual(args, [search, target.tabId === 13]);
        return [{ result: target.tabId === 12 ? { needsSearchPage: true } : { invoices: [], source: "visible" } }];
      },
    },
  };
  try {
    await import("../integrations/netsuite-browser/worker.js");
    const request = { type: "eva-read-cad-invoices-range", ...range };
    assert.equal(listener(request, { url: "http://localhost:3000/business" }, () => assert.fail()), false);
    const result = await new Promise((resolve) => {
      assert.equal(listener(request, { url: "http://localhost:3000/employee", frameId: 0 }, resolve), true);
    });
    assert.equal(result.source, "background");
    assert.deepEqual(closed, [13]);
  } finally {
    delete globalThis.chrome;
  }
});


test("la semana actual va de lunes a domingo y el rango debe ser válido", () => {
  assert.deepEqual(currentInvoiceWeek(new Date(2026, 11, 6, 12)), range);
  assert.deepEqual(currentInvoiceWeek(new Date(2027, 0, 1, 12)), { from: "2026-12-28", to: "2027-01-03" });
  assert.equal(buildInvoiceSearch("2026-02-30", "2026-03-01"), null);
  assert.equal(buildInvoiceSearch("2026-12-06", "2026-11-30"), null);
});


test("el filtro de cliente se envía al servidor sin cambiar el rango", () => {
  const url = buildInvoiceSearch("2026-11-01", "2026-12-06", "23176");
  assert.equal(url.searchParams.get("Transaction_NAME"), "23176");
  assert.equal(url.searchParams.get("Transaction_TRANDATEfrom"), "11/01/2026");
  assert.equal(buildInvoiceSearch("2026-11-01", "2026-12-06", "HAMPTON"), null);
});

test("valida y envía el filtro exacto de número de factura", () => {
  const url = buildInvoiceSearch(range.from, range.to, undefined, "INV369059");
  assert.equal(url.searchParams.get("Transaction_TRANID"), "INV369059");
  assert.equal(url.searchParams.get("Transaction_TRANIDmodi"), "IS");
  assert.equal(buildInvoiceSearch(range.from, range.to, undefined, "INV369059&searchid=555"), null);
});

test("una búsqueda por número rechaza otras facturas devueltas por NetSuite", async (context) => {
  globalThis.location = { href: "https://5616726.app.netsuite.com/app/center/card.nl" };
  globalThis.document = fixture([]);
  globalThis.DOMParser = class { parseFromString() { return grid; } };
  context.mock.method(globalThis, "fetch", async () =>
    new Response("<html></html>", { headers: { "Content-Type": "text/html" } }));
  const exact = buildInvoiceSearch(range.from, range.to, undefined, "INV1");
  const absent = buildInvoiceSearch(range.from, range.to, undefined, "2");
  assert.equal((await readInvoices(exact.href)).invoices[0].document, "INV1");
  assert.deepEqual((await readInvoices(absent.href)).invoices, []);
});

test("el diagnóstico conserva los conteos y omite los datos de las filas", async (context) => {
  globalThis.location = { href: "https://5616726.app.netsuite.com/app/center/card.nl" };
  globalThis.document = fixture([]);
  globalThis.DOMParser = class { parseFromString() { return grid; } };
  context.mock.method(globalThis, "fetch", async () =>
    new Response("<html>secreto de prueba</html>", { headers: { "Content-Type": "text/html" } }));
  const request = buildInvoiceSearch(range.from, range.to, undefined, "INV2");
  const result = await readInvoices(request.href, false, true);
  assert.deepEqual(result.invoices, []);
  assert(result.diagnostics.some((entry) => entry.phase === "http" && entry.status === 200));
  assert(result.diagnostics.some((entry) => entry.phase === "rows" && entry.otherNumbers === 1));
  assert.doesNotMatch(JSON.stringify(result.diagnostics), /secreto|Cliente demo|INV1|28\.00/);
});

test("encuentra la factura por Invoice Number aunque Document Number sea otro", async (context) => {
  globalThis.location = { href: search };
  const records = fixture(
    ["Date", "Type", "Document Number", "Invoice Number", "Name", "Amount Remaining"],
    ["11/30/2026", "Invoice", "158880", "INV369061", "Cliente demo", "25.00"],
  );
  globalThis.DOMParser = class { parseFromString() { return records; } };
  context.mock.method(globalThis, "fetch", async () => new Response("<html/>", { headers: { "Content-Type": "text/html" } }));
  for (const number of ["INV369061", "369061"]) {
    const url = buildInvoiceSearch(range.from, range.to, undefined, number);
    const result = await readInvoices(url.href);
    assert.equal(result.invoices[0].document, "INV369061");
  }
});

test("el enlace de la búsqueda 2866 usa el ID del registro y rechaza coincidencias ambiguas", async () => {
  globalThis.location = { href: search };
  const records = fixture(
    ["Date", "Type", "Document Number", "Name", "Amount Remaining", "Internal ID", "Edit"],
    ["11/30/2026", "Invoice", "INV369061", "Cliente demo", "25.00", "98231", "Edit"],
    ["11/30/2026", "Invoice", "INV369062", "Cliente demo", "25.00", "98765", "Edit"],
    ["11/30/2026", "Invoice", "INV369063", "Cliente demo", "25.00", "", "Edit"],
    ["11/30/2026", "Invoice", "INV369064", "Cliente demo", "25.00", "", "Edit"],
  );
  const rows = records.querySelectorAll()[0].rows;
  const path = "/app/accounting/transactions/custinvc.nl";
  for (const [index, href] of [[1, path + "?id=98231&e=T"], [2, path + "?id=123"],
    [3, "https://example.com" + path + "?id=11"], [4, path + "?id=456"]]) {
    rows[index].cells[6].querySelectorAll = () => [{ getAttribute: () => href }];
  }
  globalThis.document = { querySelectorAll: () => [{ rows }] };
  const result = await readInvoices(search, true);
  assert.deepEqual(result.invoices.map(({ document, invoiceId }) => [document, invoiceId]), [
    ["INV369061", "98231"], ["INV369062", undefined], ["INV369063", undefined], ["INV369064", "456"],
  ]);
});
