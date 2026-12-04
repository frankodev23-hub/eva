export type CreditProduct = { code: string | null; upc_code?: string | null; display_name: string | null; sale_unit: string | null; base_price: string | null; product_type: string | null; last_modified: string | null };

export const productBarcodePattern = /^(?:[A-Z0-9][A-Z0-9_.-]{0,79}|[0-9]{1,32}(?:[.][0-9]{1,32})?E[+][0-9]{1,4})$/i;

export function parseCreditProducts(input: string, onConflict?: (code: string) => void): CreditProduct[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  const source = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n") + "\n";
  const header = /^\s*"?(?:name|item(?: name(?:\/number)?)?|item number)"?\s*([,;\t])/im.exec(source);
  if (!header) throw new Error("El CSV debe incluir la columna Name.");
  const delimiter = header[1];
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"' && quoted && source[i + 1] === '"') { value += '"'; i++; }
    else if (char === '"' && (quoted || !value)) quoted = !quoted;
    else if (!quoted && (char === delimiter || char === "\n")) {
      row.push(value.trim());
      value = "";
      if (char === "\n") { rows.push(row); row = []; }
    } else value += char;
  }
  if (quoted) throw new Error("El CSV contiene comillas sin cerrar.");

  const fields = rows.map((columns) => columns.map((column) => column.toLowerCase().replace(/[^a-z0-9]/g, "")));
  const codeAliases = ["item", "itemname", "itemnamenumber", "itemnumber", "name"];
  const nameAliases = ["displaynamecode", "displayname", "description"];
  const headerIndex = fields.findIndex((columns) => columns.some((field) => codeAliases.includes(field)) &&
    columns.some((field) => nameAliases.includes(field)));
  if (headerIndex < 0) throw new Error("El CSV debe incluir Item y Description.");
  const columns = fields[headerIndex];
  const column = (...names: string[]) => names.map((name) => columns.indexOf(name)).find((index) => index >= 0) ?? -1;
  const itemIndex = column(...codeAliases);
  const nameIndex = column(...nameAliases);
  const unitIndex = column("primarysaleunit", "saleunit", "unitstype", "unittype");
  const priceIndex = column("baseprice");
  const upcIndex = column("upccode", "upc", "barcode", "gtin");
  const typeIndex = column("type", "itemtype", "producttype");
  const modifiedIndex = column("lastmodified", "lastmodifieddate");
  if ([priceIndex, unitIndex, modifiedIndex].some((index) => index < 0)) {
    throw new Error("El CSV debe incluir Base Price, Primary Sale Unit y Last Modified.");
  }
  const products: CreditProduct[] = [];
  const byCode = new Map<string, CreditProduct>();
  for (const [offset, cells] of rows.slice(headerIndex + 1).entries()) {
    const code = cells[itemIndex]?.trim().toUpperCase() || null;
    if (cells.every((cell) => !cell) || /^TOTAL(?:\s|$)/.test(code ?? "")) continue;
    const display_name = cells[nameIndex]?.trim() || null;
    const sale_unit = cells[unitIndex]?.trim().toUpperCase() || null;
    const base_price = cells[priceIndex]?.replace(/^\$\s*/, "").replace(/^(\d{1,3}(?:,\d{3})+)(?=\.|$)/, (amount) => amount.replaceAll(",", "")) || null;
    const product_type = cells[typeIndex] || null;
    const last_modified = cells[modifiedIndex] || null;
    const missingTrailingUpc = upcIndex === columns.length - 1 && cells.length === upcIndex;
    if ((!missingTrailingUpc && cells.length !== columns.length) || (code !== null && !/^[A-Z0-9][A-Z0-9_. /-]{0,79}$/.test(code)) || (display_name !== null && display_name.length > 500) ||
        (sale_unit && sale_unit.length > 50) || (base_price !== null && !/^\d{1,10}(?:\.\d{1,2})?$/.test(base_price))) {
      throw new Error(`Revisa el código, nombre o la unidad en la fila ${headerIndex + offset + 2} del CSV.`);
    }
    const upcText = cells[upcIndex]?.replace(/[\u200B-\u200D\uFEFF]/g, "").trim() ?? "";
    const upc = /^(?:0+(?:[.,]0+)?|[-–—]+|N\/?A|NULL|#N\/A)?$/i.test(upcText) ? null : upcText.toUpperCase();
    if (upc && !productBarcodePattern.test(upc)) throw new Error(`UPC Code inválido en la fila ${headerIndex + offset + 2}. Revisa los caracteres del código.`);
    const product = { code, display_name, sale_unit, base_price, product_type, last_modified, ...(upcIndex >= 0 ? { upc_code: upc } : {}) };
    const previous = code ? byCode.get(code) : undefined;
    if (code && previous) {
      if (JSON.stringify(previous) !== JSON.stringify(product)) onConflict?.(code);
      continue;
    }
    products.push(product);
    if (code) byCode.set(code, product);
  }
  if (!products.length) throw new Error("No se encontraron artículos para importar.");
  return products;
}
