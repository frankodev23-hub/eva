import assert from "node:assert/strict";
import test from "node:test";
import { creditLine } from "../app/credit-pricing.ts";

const request = {
  code: "39-0094", displayName: "Té", description: "Té 20 bolsas", reason: "expired",
  quantity: 10, customerIds: ["principal", "secundaria"],
};
const sale = (customerId, salesPrice, piecesPerSaleUnit = 1) =>
  ({ customerId, code: request.code, salesPrice, piecesPerSaleUnit, invoice: `INV-${customerId}` });

test("elige el menor precio por pieza entre tiendas, incluso si se vendió por caja", () => {
  const result = creditLine(request, [sale("principal", "1.20"), sale("secundaria", "24.00", 24), sale("otra", "0")]);
  assert.equal(result.source.customerId, "secundaria");
  assert.equal(result.rateCents, 25);
  assert.equal(result.totalCents, 250);
});

test("dañado con historial acredita el total y un no PH sin historial no se agrega", () => {
  const damaged = { ...request, reason: "damage" };
  assert.equal(creditLine(damaged, [sale("principal", "24", 24)]).totalCents, 1000);
  assert.equal(creditLine(damaged, [sale("otra", "24")]).status, "not-added");
});

test("PH se lee del nombre visible, excluye otros clientes y admite precio manual si no hay ventas", () => {
  const ph = { ...request, displayName: "PH Té", presentation: "six-pack", quantity: 2 };
  assert.equal(creditLine(ph, [sale("otra", "1.45")]).status, "manual-price-pending");
  assert.equal(creditLine({...ph,catalogPrice:"2.00",catalogPieces:1}, [sale("otra","1.45")]).totalCents,2400);
  assert.equal(creditLine(ph, []).status, "manual-price-pending");
  assert.equal(creditLine({ ...ph, manualUnitPrice: "0" }, []).description, request.description);
});

test("historial en cero conserva la línea y añade la nota de promoción", () => {
  const result = creditLine(request, [sale("principal", "0.00")]);
  assert.equal(result.totalCents, 0);
  assert.equal(result.description, "Té 20 bolsas - Producto en promoción");
});

test("redondea primero la tarifa a centavos y pide conversión cuando falta", () => {
  assert.equal(creditLine(request, [sale("principal", "0.10")]).totalCents, 30);
  assert.equal(creditLine(request, [sale("principal", "24", null)]).status, "sale-unit-pending");
});

test("interpreta CASE x24 y PCS sin confundir volumen o contenido con piezas por caja", async () => {
  const { piecesInSaleUnit } = await import("../app/credit-pricing.ts");
  const product = "Del Frutal 330ml Manzana x24";
  assert.equal(piecesInSaleUnit("CASE", product), 24);
  assert.equal(piecesInSaleUnit("PCS", product), 1);
  assert.equal(piecesInSaleUnit("CPCS", "PH Salutari 20bags"), 1);
  assert.equal(piecesInSaleUnit("CASE", "Del Frutal 330ml"), null);
  assert.equal(piecesInSaleUnit("CASE", product, "Manzana x12"), null);
  const expired = creditLine({ ...request, code: "01-0062", displayName: product }, [
    { ...sale("principal", "17.04", piecesInSaleUnit("CASE", product)), code: "01-0062" },
  ]);
  assert.equal(expired.rateCents, 18);
  assert.equal(expired.totalCents, 180);
});

test("prepara las líneas del Credit Memo en PCS con nivel Custom", async () => {
  const { creditMemoItem } = await import("../app/credit-pricing.ts");
  const expired = creditLine({ ...request, quantity: 3 }, [sale("principal", "7.16")]);
  assert.deepEqual(creditMemoItem(expired), {
    itemId: "22101", quantity: 3, units: "PCS", description: "Té 20 bolsas",
    priceLevel: "Custom", rate: "1.79", expectedAmount: "5.37",
  });
  const damaged = creditLine({ ...request, reason: "damage", quantity: 1 }, [sale("principal", "10.42")]);
  assert.equal(creditMemoItem(damaged).itemId, "22100");
  assert.equal(creditMemoItem(damaged).expectedAmount, "10.42");
});

test("aplica el porcentaje elegido a la tarifa por pieza y al importe enviado", async () => {
  const { creditMemoItem } = await import("../app/credit-pricing.ts");
  const history = [sale("principal", "24", 12)];
  const result = creditLine({ ...request, percentage: 40 }, history);
  assert.equal(creditMemoItem(result).rate, "0.80");
  assert.equal(creditMemoItem(result).expectedAmount, "8.00");
  assert.equal(creditLine({ ...request, displayName: "PH Té", percentage: 40 }, history).totalCents, 800);
  assert.equal(creditLine({ ...request, percentage: 101 }, history).status, "percentage-pending");
});

test("una caja sin conversión entra al borrador con Base Price y aviso de revisión", async () => {
  const { creditMemoItem } = await import("../app/credit-pricing.ts");
  const input = { ...request, quantity: 1, catalogPrice: "62.78", catalogSoldByCase: true, percentage: 25 };
  assert.equal(creditLine(input, []).status, "not-added");
  for (const sales of [[sale("principal", "58.00", null)]]) {
    const result = creditLine(input, sales);
    assert.equal(result.needsReview, true);
    assert.equal(creditMemoItem(result).rate, "62.78");
    assert.match(creditMemoItem(result).description, /REVISAR PRECIO Y UNIDAD/);
  }
  assert.equal(creditLine({ ...input, catalogPieces: 16 }, [sale("principal", "64.00", 16)]).rateCents, 100);
});

test("edita cantidad en piezas, descripción y tarifa final antes de enviar a NetSuite", async () => {
  const { editCreditPreview, creditMemoItem } = await import("../app/credit-pricing.ts");
  const original = creditLine({ ...request, catalogPrice: "62.78", catalogSoldByCase: true }, [sale("principal", "58.00", null)]);
  const revised = editCreditPreview(original, { quantity: "15", description: "Pan de manteca", rate: "3,25" });
  assert.equal(revised.needsReview, false);
  assert.deepEqual(creditMemoItem(revised), {
    itemId: "22101", quantity: 15, units: "PCS", description: "Pan de manteca",
    priceLevel: "Custom", rate: "3.25", expectedAmount: "48.75",
  });
  assert.equal(editCreditPreview(original, { rate: "" }), null);
  assert.equal(editCreditPreview(original, { quantity: "1.5" }), null);
  assert.equal(editCreditPreview(original, { quantity: "15" }).needsReview, true);
});

test("base del catálogo para cualquier categoría sin ventas del cliente",()=>{
  for(const displayName of ["PH Té","GNA","Mix","Otro"]){
    const line=creditLine({...request,displayName,quantity:3,presentation:"piece",reason:"damage",catalogPrice:"3.27",catalogPieces:1,allowCatalogWithoutSales:true},[sale("ajeno","10")]);
    assert.equal(line.usedCatalogPrice,true);
    assert.equal(line.totalCents,981);
  }
});

import {decodeItems,purchaseLabel} from "../app/credit-purchase.ts";
test("catálogo de crédito normal y Demo conservan el precio y el estado de compra",()=>{
  const row={code:"P1",verified:true,base_price:4.50};
  const [normal,demo]=decodeItems([{item:row},row]);
  assert.deepEqual(normal,demo);
  assert.match(purchaseLabel(normal),/Producto no encontrado en el historial del cliente/);
  assert.match(purchaseLabel({...normal,verified:false}),/Historial no verificado/);
  assert.match(purchaseLabel({...normal,purchase:{unit_price:3,invoice:"INV12"}}),/COMPRADO/);
  assert.throws(()=>decodeItems([{}]));
});
