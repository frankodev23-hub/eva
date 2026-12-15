import assert from "node:assert/strict";
import test from "node:test";
import { accountPreferences, preferenceKey } from "../app/account-preferences.ts";
import { appendRouteDocument, routeDocumentPlacement } from "../app/billing-route-documents.ts";

test("billing placement follows the active sheet and preserves insertion order", () => {
  const invoice = { key: "invoice:1", kind: "INVOICE", invoiceId: "1", document: "INV1", customer: "Cliente" };
  const next = { ...invoice, key: "invoice:2", invoiceId: "2", document: "INV2" };
  const first = { id: "first", name: "Hoja 1", date: "2026-12-14", rows: [] };
  const second = { id: "second", name: "Hoja 2", date: first.date, rows: [] };
  const sheets = [first, second];
  const place = (sheet) => routeDocumentPlacement(sheets, sheet, invoice);
  assert.equal(place(first).status, "available");
  first.rows = appendRouteDocument(first.rows, { ...invoice, key: "local-1" });
  assert.equal(place(first).status, "current");
  assert.equal(place(second).status, "elsewhere");
  assert.deepEqual(place(second).sheets.map(({ name }) => name), ["Hoja 1"]);
  second.rows = appendRouteDocument(second.rows, { ...invoice, key: "local-2" });
  assert.equal(place(second).status, "current");
  assert.equal(place(first).status, "current");
  assert.deepEqual(place(first).sheets.map(({ name }) => name), ["Hoja 1", "Hoja 2"]);
  assert.equal(appendRouteDocument(first.rows, { ...invoice, key: "retry" }), first.rows);
  first.rows = appendRouteDocument(first.rows, next);
  assert.deepEqual(first.rows.map(({ invoiceId }) => invoiceId), ["1", "2"]);
  first.rows = first.rows.filter(({ invoiceId }) => invoiceId !== invoice.invoiceId);
  assert.equal(place(first).status, "elsewhere");
  assert.deepEqual(place(first).sheets.map(({ name }) => name), ["Hoja 2"]);
  second.rows = [];
  assert.equal(place(first).status, "available");
});

test("billing hides historical placement for invoices and credits without changing sheet rows", () => {
  const documents = [
    { key: "invoice:1", kind: "INVOICE", invoiceId: "1", document: "INV370730", customer: "Cliente" },
    { key: "invoice:2", kind: "INVOICE", invoiceId: "2", document: "INV370731", customer: "Cliente" },
    { key: "credit:3", kind: "CREDIT", invoiceId: "3", document: "CM3", customer: "Cliente" },
  ];
  const first = { id: "first", name: "Hoja 1", date: "2026-12-14", rows: documents };
  const other = { id: "other", name: "Hoja 2", date: first.date, rows: [] };
  const tomorrow = { id: "first", name: "Hoja 1", date: "2026-12-15", rows: [] };
  for (const document of documents) {
    const place = (sheet) => routeDocumentPlacement([first, other, tomorrow], sheet, document);
    assert.equal(place(first).status, "current");
    assert.deepEqual(place(tomorrow), { status: "available", sheets: [] });
    assert.equal(place(first).status, "current");
    assert.equal(place(other).status, "elsewhere");
  }
  assert.equal(first.rows.length, 3);
});

test("defaults stay Spanish and light while account preferences win across devices", () => {
  const cache = new Map([
    ["eva:theme", "dark"],
    [preferenceKey("first"), JSON.stringify({ theme: "dark", language: "en", palette: "#123456" })],
  ]);
  const browser = { getItem: (key) => cache.get(key) ?? null };
  const otherDevice = { getItem: () => null };
  assert.equal(accountPreferences(null, "second", browser).theme, "light");
  assert.equal(accountPreferences(null, "second", browser).language, "es");
  assert.equal(accountPreferences(null, "first", browser).theme, "dark");
  const profile = { theme: "auto", language: "en", palette: "green" };
  assert.deepEqual(accountPreferences(profile, "first", browser), accountPreferences(profile, "first", otherDevice));
  assert.equal(accountPreferences(profile, "first", otherDevice).theme, "auto");
  assert.equal(accountPreferences({ theme: "invalid" }, "first", browser).theme, "light");
});
