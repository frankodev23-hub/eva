import assert from "node:assert/strict";
import test from "node:test";
import { billingQuery } from "../app/invoice-number.ts";
import { defaultSheetTitle, exportDocumentNumber, sheetDateSerial, trailingInvoiceWeek } from "../app/route-export.ts";

test("el acceso rápido de siete días usa la fecha de Nueva York y siete días atrás", () => {
  assert.deepEqual(trailingInvoiceWeek(new Date("2026-12-01T02:00:00Z")), {
    from: "2026-11-23", to: "2026-11-30",
  });
});

test("título de ruta, MIX, fecha nativa y referencias sin prefijo", () => {
  assert.equal(defaultSheetTitle("2026-12-01", ["Newark"]), "DICIEMBRE 01 NEWARK");
  assert.equal(defaultSheetTitle("2026-12-01", ["Newark", "Elizabeth"]), "DICIEMBRE 01 MIX");
  assert.equal(sheetDateSerial("2026-12-01"), 46357);
  assert.equal(sheetDateSerial("2026-02-30"), null);
  assert.equal(exportDocumentNumber("INV369061"), "369061");
  assert.equal(exportDocumentNumber("CM #00123"), "00123");
});

test("la hoja de ruta exige los seis campos y permite omitir gastos", async () => {
  const { missingRouteFields, displayRouteDate } = await import("../app/route-export.ts");
  const complete = { date: "2026-12-01", territory: "NJ", route: "Newark", driver: "Luis", vehicle: "HINO 1", sellers: "Monica" };
  assert.deepEqual(missingRouteFields(complete), []);
  assert.deepEqual(missingRouteFields({ ...complete, date: "2026-02-30", driver: " ", sellers: "" }), ["fecha", "chofer", "vendedor"]);
  assert.equal(displayRouteDate("2026-11-27"), "11/27/2026");
  assert.equal(displayRouteDate(""), "—");
});

test("la fecha de ruta empieza el próximo día hábil en Nueva York", async () => {
  const { nextRouteDate } = await import("../app/route-export.ts");
  assert.equal(nextRouteDate(new Date("2026-12-01T15:00:00Z")), "2026-12-02");
  assert.equal(nextRouteDate(new Date("2026-12-04T15:00:00Z")), "2026-12-07");
  assert.equal(nextRouteDate(new Date("2026-12-06T15:00:00Z")), "2026-12-07");
});

test("el campo de facturación distingue número, cliente y búsqueda combinada", () => {
  assert.deepEqual(billingQuery("INV369061"), { invoice: "INV369061", customer: "" });
  assert.deepEqual(billingQuery("369061"), { invoice: "INV369061", customer: "" });
  assert.deepEqual(billingQuery("INV #369061 HAMPTON"), { invoice: "INV369061", customer: "HAMPTON" });
  assert.deepEqual(billingQuery("369061 / HAMPTON"), { invoice: "INV369061", customer: "HAMPTON" });
  assert.deepEqual(billingQuery("MITAD DEL MUNDO 2"), { invoice: null, customer: "MITAD DEL MUNDO 2" });
  assert.deepEqual(billingQuery("   "), { invoice: null, customer: "" });
});

test("la hoja deriva las asignaciones de las facturas agregadas", async () => {
  const { routeAssignments } = await import("../app/route-export.ts");
  const first = { location: "  NJ ", route: "Yonkers", seller: "Ana García" };
  const second = { location: "NC", route: "Belmar", seller: "Luis Pérez" };
  assert.deepEqual(routeAssignments([first, undefined, { ...first, route: "yonkers" }, second]), {
    locations: ["NJ", "NC"], routes: ["Yonkers", "Belmar"], sellers: ["Ana", "Luis"],
  });
  assert.deepEqual(routeAssignments([second]), {
    locations: ["NC"], routes: ["Belmar"], sellers: ["Luis"],
  });
  assert.deepEqual(routeAssignments([]), { locations: [], routes: [], sellers: [] });
});
