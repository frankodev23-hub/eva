import assert from "node:assert/strict";
import test from "node:test";
import { buildCreditPriceSearch, readCreditPricePage } from "../integrations/netsuite-browser/credit-price-search.mjs";

const row = (...values) => ({ cells: values.map((textContent) => ({ textContent })) });
const head = row("EDIT | VIEW", "SALE DATE", "INVOICE NUMBER", "CUSTOMER", "PRODUCT ▲", "PRODUCTO NAME", "QUANTITY", "UNIT PRICE", "TOTAL AMOUNT");
const sale = (client, code, price) => row("View", "06/30/2026", "INV353590", client, code, "PH Sanatos", "6", price, "33.96");
const doc = (total, rows, next = []) => ({
  body: { textContent: `TOTAL: ${total}` },
  querySelectorAll: (selector) => selector === "table" ? [{ rows: [head, ...rows] }] : next,
});

test("filtra por cliente en 2869 con todas las fechas y sin token copiado", () => {
  const url = buildCreditPriceSearch("NEW ROCHELLE FARMS");
  assert.equal(url.searchParams.get("searchid"), "2869");
  assert.equal(url.searchParams.get("CN_Entity_ENTITYID"), "NEW ROCHELLE FARMS");
  assert.equal(url.searchParams.get("Transaction_TRANDATErange"), "ALL");
  assert.equal(url.searchParams.has("_csrf"), false);
});

test("recorre dos páginas, compara el código y toma Unit Price, incluido cero", () => {
  let clicks = 0;
  const next = { getAttribute: (name) => name === "title" ? "Next" : null, click: () => clicks++ };
  const first = doc(3, [sale("OTRO CLIENTE", "14-0115", "1.00"), sale("NEW ROCHELLE FARMS", "14-0115", "5.66")], [next]);
  const a = readCreditPricePage("NEW ROCHELLE FARMS", "14-0115", "", 0, first);
  assert.equal(clicks, 1);
  assert.equal(a.done, false);
  assert.equal(readCreditPricePage("NEW ROCHELLE FARMS", "14-0115", a.signature, a.rows, first), null);
  const b = readCreditPricePage("NEW ROCHELLE FARMS", "14-0115", a.signature, a.rows,
    doc(3, [sale("NEW ROCHELLE FARMS", "14-0115", "0.00")]));
  assert.equal(b.done, true);
  assert.deepEqual([...a.sales, ...b.sales].map((sale) => sale.salesPrice), ["5.66", "0.00"]);
  assert.match(readCreditPricePage("", "14-0115", "", 0, doc(3, [sale("A", "14-0115", "2.00")])).error, /página siguiente/);
});

test("el reporte 2869 por fechas conserva las diez columnas para Supabase", () => {
  const url = buildCreditPriceSearch("", { from: "2026-12-01", to: "2026-12-04" });
  assert.equal(url.searchParams.get("Transaction_TRANDATEfrom"), "12/01/2026");
  assert.equal(url.searchParams.get("Transaction_TRANDATEto"), "12/04/2026");
  assert.equal(url.searchParams.has("_csrf"), false);
  const columnRow = { cells: [...head.cells, ...row("SALES REP", "CUSTOMER INTERNAL ID").cells] };
  const saleRow = { cells: [...sale("NEW ROCHELLE FARMS", "14-0115", "0.00").cells, ...row("Vendedor", "28015").cells] };
  const page = readCreditPricePage("", "", "", 0, {
    body: { textContent: "TOTAL: 1" },
    querySelectorAll: (selector) => selector === "table" ? [{ rows: [columnRow, saleRow] }] : [],
  }, true);
  assert.equal(page.done, true);
  assert.deepEqual(page.sales[0], { date: "06/30/2026", invoice: "INV353590", customer: "NEW ROCHELLE FARMS",
    customer_id: "28015", code: "14-0115", description: "PH Sanatos", quantity: "6", unit_price: "0.00", total: "33.96", seller: "Vendedor" });
});
