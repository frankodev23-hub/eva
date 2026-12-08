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
    assert.equal(url.searchParams.get("Transaction_LOCATION"), "31");
    assert.equal(url.searchParams.get("sortdir"), "DESC");
    return new Response("<html>response</html>", { headers: { "Content-Type": "text/html" } });
  });
  assert.equal((await readInvoices(search)).invoices[0].document, "INV1");
});

test("el puente acepta Business, consulta desde el inicio de NetSuite y cierra su pestaña temporal", async () => {
  let listener;
  const closed = [];
  let searchUrl;
  globalThis.chrome = {
    runtime: {
      onMessageExternal: { addListener(callback) { listener = callback; } },
      onStartup: { addListener() {} },
      onInstalled: { addListener() {} },
    },
    alarms: {
      onAlarm: { addListener() {} },
      async get() { return { periodInMinutes: 0.5 }; },
    },
    tabs: {
      async query({ url }) {
        assert.equal(url, "https://5616726.app.netsuite.com/*");
        return [{ id: 12, windowId: 2, url: "https://5616726.app.netsuite.com/app/center/card.nl" }];
      },
      async create(options) {
        assert.equal(options.active, false);
        assert.equal(options.windowId, 2);
        searchUrl = options.url;
        assert.equal(new URL(searchUrl).searchParams.get("searchid"), "2474");
        return { id: 13 };
      },
      async get(id) { assert.equal(id, 13); return { id, active: false, status: "complete", url: searchUrl }; },
      async remove(id) { closed.push(id); },
    },
    scripting: {
      async executeScript({ target, args }) {
        assert.equal(target.tabId, 13);
        assert.deepEqual(args, ["", 0, null, true]);
        return [{ result: { total: 1, done: true, rows: [{
          type: "Invoice", name: "Cliente", "document number": "INV123", "document id": "42",
          "date created": "12/01/2026", "amount remaining": "10",
        }] } }];
      },
    },
  };
  try {
    await import("../integrations/netsuite-browser/worker.js");
    const request = { type: "eva-read-cad-invoices-range", ...range };
    assert.equal(listener(request, { url: "http://localhost:3000/customer" }, () => assert.fail()), false);
    const result = await new Promise((resolve) => {
      assert.equal(listener(request, { url: "http://localhost:3000/business", frameId: 0 }, resolve), true);
    });
    assert.equal(result.complete, true);
    assert.equal(result.invoices[0].invoiceId, "42");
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
  assert.equal(url.searchParams.get("Transaction_NUMBERTEXT"), "INV369059");
  assert.equal(url.searchParams.get("Transaction_NUMBERTEXTtype"), "STARTSWITH");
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
    ["Date", "Type", "Document Number", "Invoice Number", "Name", "Amount Remaining", "Memo (Main Line)"],
    ["11/30/2026", "Invoice", "158880", "INV369061", "Cliente demo", "25.00", "Entregar por la tarde"],
  );
  globalThis.DOMParser = class { parseFromString() { return records; } };
  context.mock.method(globalThis, "fetch", async () => new Response("<html/>", { headers: { "Content-Type": "text/html" } }));
  for (const number of ["INV369061", "369061"]) {
    const url = buildInvoiceSearch(range.from, range.to, undefined, number);
    const result = await readInvoices(url.href);
    assert.equal(result.invoices[0].document, "INV369061");
    assert.equal(result.invoices[0].comments, "Entregar por la tarde");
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

test("el reporte 2866 devuelve créditos con saldo e ID sin mezclar facturas", async () => {
  const url = buildInvoiceSearch(range.from, range.to, undefined, "CM1", true);
  assert.equal(url.searchParams.get("Transaction_TYPE"), "CustCred");
  globalThis.location = { href: url.href };
  globalThis.document = fixture(
    ["Date", "Type", "Document Number", "Name", "Amount Remaining", "Internal ID"],
    ["11/30/2026", "Invoice", "INV1", "Cliente demo", "28.00", "11"],
    ["11/30/2026", "Credit Memo", "CM1", "Cliente demo", "15.00", "12"],
  );
  const result = await readInvoices(url.href, true);
  assert.deepEqual(result.invoices.map(({ credit, document, remaining, invoiceId }) =>
    ({ credit, document, remaining, invoiceId })),
    [{ credit: true, document: "CM1", remaining: "15.00", invoiceId: "12" }]);
});

test("el reporte 2865 importa por ID interno y rechaza descargas inválidas antes de guardar", async (context) => {
  const { readCustomers } = await import("../integrations/netsuite-browser/read-customers.mjs");
  globalThis.location = { origin: "https://5616726.app.netsuite.com" };
  const fetchMock = context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.searchParams.get("searchid"), "2865");
    assert.equal(url.searchParams.get("csv"), "CSV");
    assert.equal(options.credentials, "same-origin");
    assert.equal(options.method, undefined);
    return new Response('\uFEFFInternal ID,Name,Sales Rep,Customer Location,Cat Territory\r\n123,"Café, ""Azul""",,NJ,North\r\n');
  });
  assert.deepEqual(await readCustomers(), { customers: [
    { internal_id: "123", fields: { Name: 'Café, "Azul"', "Sales Rep": "", "Customer Location": "NJ", "CAD Territory": "North" } },
  ] });
  fetchMock.mock.mockImplementation(async () => new Response("Internal ID,Name\n123,Uno\n123,Dos"));
  assert.match((await readCustomers()).error, /duplicados/);
  fetchMock.mock.mockImplementation(async () => new Response("<html>Sign In</html>"));
  globalThis.DOMParser = class {
    parseFromString() { return { querySelector: () => ({}) }; }
  };
  assert.match((await readCustomers()).error, /iniciar sesión/);
});

test("2865 lee la tabla completa en HTML y rechaza un listado parcial", async (context) => {
  const { readCustomers } = await import("../integrations/netsuite-browser/read-customers.mjs");
  globalThis.location = { origin: "https://5616726.app.netsuite.com" };
  let total = 1;
  globalThis.DOMParser = class {
    parseFromString() {
      const table = fixture(["", "Internal ID", "Company Name", "Sales Rep"], ["Edit", "123", "Café Azul", "Ana"]);
      return {
        body: { textContent: `Total: ${total}` },
        querySelector: () => null,
        querySelectorAll: (selector) => selector === "table" ? table.querySelectorAll() : [],
      };
    }
  };
  context.mock.method(globalThis, "fetch", async () => new Response("<html>Reporte</html>"));
  assert.deepEqual(await readCustomers(), { customers: [
    { internal_id: "123", fields: { "Company Name": "Café Azul", "Sales Rep": "Ana" } },
  ] });
  total = 51;
  assert.match((await readCustomers()).error, /verificar el listado completo/);
});

test("2865 reúne dos páginas HTML antes de devolver los clientes", async (context) => {
  const { readCustomers } = await import("../integrations/netsuite-browser/read-customers.mjs");
  globalThis.location = { origin: "https://5616726.app.netsuite.com" };
  globalThis.DOMParser = class {
    parseFromString(source) {
      const second = source.includes("segunda");
      const grid = fixture(["Internal ID", "Name"], [second ? "12" : "11", second ? "Dos" : "Uno"]);
      const next = { textContent: "Next", getAttribute: (name) => name === "href" ? "?searchid=2865&page=2" : null };
      return {
        body: { textContent: "Total: 2" },
        querySelector: () => null,
        querySelectorAll: (selector) => selector === "table" ? grid.querySelectorAll() : second ? [] : [next],
      };
    }
  };
  const fetchMock = context.mock.method(globalThis, "fetch", async (url) =>
    new Response(url.searchParams.get("page") === "2" ? "<html>segunda</html>" : "<html>primera</html>"));
  const { customers } = await readCustomers();
  assert.deepEqual(customers.map((row) => row.internal_id), ["11", "12"]);
  assert.equal(fetchMock.mock.callCount(), 3);
});

test("2865 solicita la exportación Excel con un token obtenido del reporte", async (context) => {
  const { readCustomerWorkbook } = await import("../integrations/netsuite-browser/read-customer-workbook.mjs");
  const origin = "https://5616726.app.netsuite.com";
  globalThis.location = { origin, href: origin + "/app/center/card.nl" };
  const token = "synthetic-test-token123";
  globalThis.DOMParser = class {
    parseFromString() {
      return { querySelectorAll: (selector) => selector.startsWith("input") ? [{ value: token }] : [] };
    }
  };
  const workbook = Uint8Array.of(0x50, 0x4b, 3, 4, 5);
  const network = context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.credentials, "same-origin");
    assert.equal(url.origin, origin);
    assert.equal(url.searchParams.get("searchid"), "2865");
    if (url.pathname.endsWith(".nl")) return new Response("<html>Reporte</html>");
    assert.equal(url.pathname, "/app/common/search/searchresults.xls");
    assert.equal(url.searchParams.get("_csrf"), token);
    assert.equal(url.searchParams.get("OfficeXML"), "T");
    assert.equal(url.searchParams.get("csv"), "Export");
    return new Response(workbook);
  });
  assert.deepEqual(await readCustomerWorkbook(), { workbook: Buffer.from(workbook).toString("base64") });
  assert.equal(network.mock.callCount(), 2);
  network.mock.mockImplementation(async () => new Response("<html>NetSuite</html>"));
  assert.match((await readCustomerWorkbook()).error, /no devolvió un archivo XLSX/);
});


test("la búsqueda 2866 sigue el enlace Next y combina todas las páginas sin duplicados", async (context) => {
  const origin = "https://5616726.app.netsuite.com";
  const firstUrl = buildInvoiceSearch(range.from, range.to);
  const secondUrl = new URL(firstUrl);
  secondUrl.searchParams.set("start", "50");
  globalThis.location = { href: firstUrl.href };
  const page = (second) => {
    const records = fixture(
      ["Date", "Type", "Document Number", "Name", "Status", "Amount Remaining"],
      ...(second
        ? [["12/01/2026", "Invoice", "INV2", "Cliente dos", "Open", "20.00"]]
        : [["11/30/2026", "Invoice", "INV1", "Cliente uno", "Open", "10.00"]]),
    );
    return {
      querySelector: () => null,
      querySelectorAll(selector) {
        if (selector === "table") return records.querySelectorAll();
        if (selector === "a[href]" && !second) return [{
          textContent: "Next",
          getAttribute(name) { return name === "href" ? secondUrl.href : null; },
        }];
        return [];
      },
    };
  };
  globalThis.DOMParser = class {
    parseFromString(html) { return page(html.includes("page-two")); }
  };
  const fetchMock = context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.credentials, "same-origin");
    assert.equal(url.origin, origin);
    return new Response(url.searchParams.get("start") === "50" ? "<html>page-two</html>" : "<html>page-one</html>",
      { headers: { "Content-Type": "text/html" } });
  });
  const result = await readInvoices(firstUrl.href);
  assert.equal(fetchMock.mock.callCount(), 2);
  assert.equal(result.complete, true);
  assert.equal(result.pages, 2);
  assert.deepEqual(result.invoices.map((item) => item.document), ["INV1", "INV2"]);
});

test("si falla una página siguiente, NetSuite no presenta la primera página como resultado completo", async (context) => {
  const firstUrl = buildInvoiceSearch(range.from, range.to);
  const secondUrl = new URL(firstUrl);
  secondUrl.searchParams.set("start", "50");
  globalThis.location = { href: firstUrl.href };
  const records = fixture(
    ["Date", "Type", "Document Number", "Name", "Status", "Amount Remaining"],
    ["11/30/2026", "Invoice", "INV1", "Cliente uno", "Open", "10.00"],
  );
  globalThis.DOMParser = class {
    parseFromString() {
      return {
        querySelector: () => null,
        querySelectorAll(selector) {
          if (selector === "table") return records.querySelectorAll();
          if (selector === "a[href]") return [{
            textContent: "Next",
            getAttribute(name) { return name === "href" ? secondUrl.href : null; },
          }];
          return [];
        },
      };
    }
  };
  context.mock.method(globalThis, "fetch", async (url) => url.searchParams.has("start")
    ? new Response("Unavailable", { status: 503, headers: { "Content-Type": "text/html" } })
    : new Response("<html>page-one</html>", { headers: { "Content-Type": "text/html" } }));
  const result = await readInvoices(firstUrl.href);
  assert.match(result.error, /No se mostrarán resultados parciales/);
  assert.equal(result.invoices, undefined);
});

test("la consulta dirigida por referencia admite todas las ubicaciones", () => {
  for (const [reference, credit, type] of [["INV367588", false, "CustInvc"], ["CM367588", true, "CustCred"]]) {
    const url = buildInvoiceSearch("2026-11-02", "2026-12-02", undefined, reference, credit, "@ALL@");
    assert.equal(url.searchParams.get("Transaction_LOCATION"), "@ALL@");
    assert.equal(url.searchParams.get("Transaction_NUMBERTEXT"), reference);
    assert.equal(url.searchParams.get("Transaction_TYPE"), type);
  }
});

test("Document Number/ID admite una factura pagada histórica y descarta otros prefijos", async (context) => {
  const url = buildInvoiceSearch("1900-01-01", "", undefined, "INV367588");
  assert.equal(url.searchParams.get("Transaction_TRANDATEto"), "");
  assert.equal(url.searchParams.get("Transaction_LOCATION"), "31");
  globalThis.location = { href: url.href };
  globalThis.document = fixture(
    ["Date", "Type", "Document Number", "Invoice Number", "Internal ID", "Name", "Status", "Memo", "Amount", "Amount Remaining"],
    ["11/12/2026", "Invoice", "INV367588", "Invoice #INV367588", "17801083", "Cliente demo", "Paid In Full", "Enviar comprobante", "225.96", "0.00"],
    ["11/12/2026", "Invoice", "INV3675881", "", "17801084", "Cliente demo", "Open", "", "30.00", "30.00"],
  );
  context.mock.method(globalThis, "fetch", async () => new Response("<html/>", { headers: { "Content-Type": "text/html" } }));
  const result = await readInvoices(url.href, true);
  assert.deepEqual(result.invoices.map(({ document, remaining, invoiceId }) => ({ document, remaining, invoiceId })), [
    { document: "INV367588", remaining: "0.00", invoiceId: "17801083" },
  ]);
});

test("conserva la fecha de vencimiento cuando el resultado de 2866 la incluye", async () => {
  globalThis.location = { href: search };
  globalThis.document = fixture(
    ["Date", "Document Number", "Name", "Amount Remaining", "Due Date"],
    ["11/30/2026", "INV245", "Cliente demo", "28.00", "12/15/2026"],
  );
  const result = await readInvoices(search, true);
  assert.equal(result.invoices[0].dueDate, "12/15/2026");
  assert.equal(result.invoices[0].remaining, "28.00");
});

test("Ventas verifica TOTAL y avanza la búsqueda 2866 con el paginador de NetSuite", async () => {
  const search = buildInvoiceSearch("2026-11-01", "2026-11-30", undefined, undefined, false, "@ALL@");
  const header = ["Date", "Document Number", "Name", "Amount", "Sales Rep", "Location"];
  const page = (reference) => fixture(header, ["11/22/2026", reference, "La Tienda", "45.00", "Ana", "NJ"]);
  globalThis.location = { href: search.href };
  let clicks = 0;
  const next = { textContent: "", title: "Next", id: "lstinext", getAttribute: () => null, querySelector: () => null,
    click() { clicks++; } };
  const first = page("INV100");
  globalThis.document = { body: { textContent: "TOTAL: 2" },
    querySelectorAll: (selector) => selector === "table" ? first.querySelectorAll(selector) : [next] };
  const one = await readInvoices(search.href, true, false, { previous: "", count: 0 });
  assert.equal(clicks, 1);
  assert.equal(one.done, false);
  assert.equal(one.invoices[0].seller, "Ana");
  assert.equal(one.invoices[0].location, "NJ");
  assert.ok((await readInvoices(search.href, true, false, { previous: one.signature, count: 1 })).pending);
  const second = page("INV101");
  globalThis.document = { body: { textContent: "TOTAL: 2" }, querySelectorAll: (selector) => second.querySelectorAll(selector) };
  const two = await readInvoices(search.href, true, false, { previous: one.signature, count: 1 });
  assert.equal(two.done, true);
  assert.equal(two.invoices[0].document, "INV101");
  assert.equal(clicks, 1);
});

test("el 2474 conserva los filtros y sirve de fuente para consultas generales, facturas y créditos", async () => {
  const { GENERAL_TRANSACTION_REPORT, buildGeneralTransactionSearch } = await import("../integrations/netsuite-browser/invoice-search.mjs");
  assert.equal(GENERAL_TRANSACTION_REPORT, "https://5616726.app.netsuite.com/app/common/search/searchresults.nl?searchid=2474&whence=");
  const general = buildGeneralTransactionSearch("2026-12-01", "2026-12-07");
  assert.equal(general.searchParams.get("Transaction_TYPE"), "@ALL@");
  assert.equal(general.searchParams.has("Transaction_LOCATION"), false);
  for (const [credit, type] of [[false, "CustInvc"], [true, "CustCred"]]) {
    const filtered = buildGeneralTransactionSearch("2026-12-01", "2026-12-07", "28204", credit ? "CM123" : "INV123", credit, "31");
    assert.equal(filtered.searchParams.get("searchid"), "2474");
    assert.equal(filtered.searchParams.get("Transaction_TYPE"), type);
    assert.equal(filtered.searchParams.get("Transaction_NAME"), "28204");
    assert.equal(filtered.searchParams.get("Transaction_LOCATION"), "31");
    assert.equal(filtered.searchParams.get("Transaction_TRANDATEto"), "12/07/2026");
  }
});
