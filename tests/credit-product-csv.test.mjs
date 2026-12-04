import assert from "node:assert/strict";
import test from "node:test";
import { parseCreditProducts } from "../app/credit-product-csv.ts";

test("lee la exportación oficial y conserva códigos con ceros iniciales", () => {
  const csv = 'Name,Description,Base Price,Primary Sale Unit,Last Modified\n01-0062,"Del Frutal, x24","$1,234.50",Case,12/02/2026 4:50 pm';
  assert.deepEqual(parseCreditProducts(csv), [{
    code: "01-0062", display_name: "Del Frutal, x24", base_price: "1234.50",
    sale_unit: "CASE", product_type: null, last_modified: "12/02/2026 4:50 pm",
  }]);
});

test("rechaza exportaciones inválidas y conserva la primera fila de un código repetido", () => {
  const header = "Name;Description;Base Price;Primary Sale Unit;Last Modified;Type\n";
  assert.throws(() => parseCreditProducts("Item,Description\n01-0062,Nombre"), /Base Price/);
  const conflicts = [];
  const products = parseCreditProducts(header + "OLD-50-0034;Nombre A;1;PCS;;Inventory\nOLD-50-0034;Nombre B;2;PCS;;Inventory", (code) => conflicts.push(code));
  assert.deepEqual(conflicts, ["OLD-50-0034"]);
  assert.deepEqual(products.map((row) => row.display_name), ["Nombre A"]);
  assert.throws(() => parseCreditProducts(header + ";Nombre A;mal;PCS;;Inventory"), /fila 2/);
});

test("conserva filas parciales y distingue un precio vacío de cero", () => {
  const csv = "Name,Description,Base Price,Primary Sale Unit,Last Modified\n001,,,,\n,Producto A,0,,\n,Producto B,,,\n,,,,";
  const products = parseCreditProducts(csv);
  assert.equal(products.length, 3);
  assert.deepEqual(products[0], { code: "001", display_name: null, base_price: null, sale_unit: null, product_type: null, last_modified: null });
  assert.equal(products[1].code, null);
  assert.equal(products[1].base_price, "0");
  assert.equal(products[2].base_price, null);
});

test("importa UPC como texto, incluidos códigos con punto y notación científica", () => {
  const header = "Name,Description,Base Price,Primary Sale Unit,Last Modified,UPC Code\n";
  assert.equal(parseCreditProducts(header + '12-0291,Prueba,3.25,PCS,,"001234567890"')[0].upc_code, "001234567890");
  assert.equal(parseCreditProducts(header + "12-0291,Prueba,3,PCS,,")[0].upc_code, null);
  for (const empty of ['""', "   ", "\u200B", "N/A", "NULL", "—", "0", "0.00", "000000000000"]) {
    assert.equal(parseCreditProducts(header + "12-0291,Prueba,3,PCS,," + empty)[0].upc_code, null);
  }
  assert.equal(parseCreditProducts(header + "12-0291,Prueba,3,PCS,")[0].upc_code, null);
  assert.equal(parseCreditProducts(header + "12-0291,Prueba,3,PCS,,ab-001XZ")[0].upc_code, "AB-001XZ");
  assert.equal(parseCreditProducts(header + "12-0291,Prueba,3,PCS,,7.80746E+11")[0].upc_code, "7.80746E+11");
  assert.equal(parseCreditProducts(header + "12-0291,Prueba,3,PCS,,AB.001")[0].upc_code, "AB.001");
});
