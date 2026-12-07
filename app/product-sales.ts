import { supabase } from "./client";
import { invoiceDate } from "./invoice-number";
import { requestNetSuite } from "./netsuite-bridge";
import { readCsvRows } from "./transaction-csv";

export type ProductSale = {
  date: string; invoice: string; customer: string; customer_id: string; code: string;
  description: string; raw_values?: Record<string, string>; quantity: string | null; unit_price: string | null; total: string | null; seller: string;
};

const columns = ["sale date", "invoice number", "customer", "product", "producto name",
  "quantity", "unit price", "total amount", "sales rep", "customer internal id"];
const fields = ["date", "invoice", "customer", "code", "description",
  "quantity", "unit_price", "total", "seller", "customer_id"] as const;

function normalizeSale(row: ProductSale, context: string): ProductSale {
  const date = invoiceDate(row.date);
  const code = row.code.trim().replace(/\s*[-‐‑–]\s*/g, "-").toUpperCase();
  const customer_id = row.customer_id.replace(/^'/, "").replace(/\.0+$/, "");
  const raw_values: Record<string, string> = {};
  function number(field: "quantity" | "unit_price" | "total", pattern: RegExp) {
    const raw = row[field]?.trim() ?? "";
    if (!raw) return null;
    let value = raw.replace(/^[−–]/, "-").replace(/^\((.*)\)$/, "-$1")
      .replace(/^(-?)\s*[$€£]\s*/, "$1").trim();
    if (/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(value)) value = value.replaceAll(",", "");
    else if (/^-?\d{1,3}(?:\.\d{3})+,\d+$/.test(value)) value = value.replaceAll(".", "").replace(",", ".");
    else if (/^-?\d+,\d+$/.test(value)) value = value.replace(",", ".");
    value = value.replace(/^(-?)\./, (_match, sign: string) => sign + "0.");
    if (pattern.test(value)) return value;
    raw_values[field] = raw;
    return null;
  }
  const quantity = number("quantity", /^-?\d{1,12}(?:\.\d{1,6})?$/);
  const unit_price = number("unit_price", /^-?\d{1,10}(?:\.\d{1,2})?$/);
  const total = number("total", /^-?\d{1,12}(?:\.\d{1,2})?$/);
  const invalid = [!date && "Fecha", !code && "Artículo", !/^\d{1,18}$/.test(customer_id) && "ID de cliente"].filter(Boolean);
  if (invalid.length) throw new Error(`Campos inválidos en ${context}: ${invalid.join(", ")}.`);
  return { ...row, date, code, customer_id, quantity, unit_price, total, raw_values };
}

function productSalesDecoder(data: Uint8Array) {
  if (data[0] === 0x50 && data[1] === 0x4b) throw new Error("Este archivo es un libro de Excel. Guárdalo como CSV UTF-8.");
  if ((data[0] === 0xff && data[1] === 0xfe) || (data[1] === 0 && data[3] === 0)) return new TextDecoder("utf-16le");
  if ((data[0] === 0xfe && data[1] === 0xff) || (data[0] === 0 && data[2] === 0)) return new TextDecoder("utf-16be");
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(data, { stream: true });
    return new TextDecoder("utf-8");
  } catch {
    return new TextDecoder("windows-1252");
  }
}

export async function* readProductSalesBatches(file: Blob, startRow = 1): AsyncGenerator<ProductSale[]> {
  if (!Number.isSafeInteger(startRow) || startRow < 1) throw new Error("Indica una fila inicial válida.");
  let remaining = startRow - 1;
  const chunkSize = 1024 * 1024;
  const firstChunk = new Uint8Array(await file.slice(0, chunkSize).arrayBuffer());
  const decoder = productSalesDecoder(firstChunk);
  let pending = "";
  let record = "";
  let quoted = false;
  let lineNumber = 0;
  let recordLine = 0;
  let separator: string | undefined;
  let positions: number[] = [];
  let batch: ProductSale[] = [];
  let foundSales = false;

  for (let offset = 0; offset < file.size; offset += chunkSize) {
    const end = offset + chunkSize >= file.size;
    const data = offset === 0 ? firstChunk : new Uint8Array(await file.slice(offset, offset + chunkSize).arrayBuffer());
    const lines = (pending + decoder.decode(data, { stream: !end })).split(/\r\n|\n|\r(?!$)/);
    pending = end ? "" : lines.pop() ?? "";
    if (pending.length > chunkSize) throw new Error("El CSV contiene una línea demasiado larga.");
    for (const physicalLine of lines) {
      lineNumber++;
      const line = physicalLine.replace(/\r$/, "");
      if (!separator) {
        if (lineNumber > 200) throw new Error("No se encontraron las columnas del reporte 2869 en las primeras 200 líneas.");
        if (!/sale date/i.test(line) || !/invoice number/i.test(line)) continue;
        for (const candidate of [",", ";", "\t"]) {
          const labels = (readCsvRows(line, candidate)[0] ?? [])
            .map((label) => label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
          positions = columns.map((label) => {
            const index = labels.indexOf(label);
            return index < 0 && label === "producto name" ? labels.indexOf("product name") : index;
          });
          if (positions.every((index) => index >= 0)) { separator = candidate; break; }
        }
        continue;
      }
      if (!record) recordLine = lineNumber;
      record += record ? "\n" + line : line;
      if ((line.match(/"/g)?.length ?? 0) % 2) quoted = !quoted;
      if (quoted) {
        if (record.length > chunkSize) throw new Error(`Revisa las comillas en la fila ${recordLine}.`);
        continue;
      }
      // Skip completed data records before normalizing them. Blank records must
      // be counted exactly as in a regular import, including quoted blanks.
      if (remaining && /[^\s,;"]/u.test(record)) {
        remaining--;
        record = "";
        continue;
      }
      const [cells] = readCsvRows(record, separator);
      record = "";
      if (!cells?.length) continue;
      if (remaining) { remaining--; continue; }
      batch.push(normalizeSale(Object.fromEntries(fields.map((field, index) =>
        [field, cells[positions[index]] ?? ""])) as Record<(typeof fields)[number], string>, `la fila ${recordLine}`));
      foundSales = true;
      if (batch.length === 1000) {
        yield batch;
        batch = [];
      }
    }
  }
  if (!separator) throw new Error("No se encontraron las columnas del reporte 2869.");
  if (quoted) throw new Error(`El CSV contiene comillas sin cerrar en la fila ${recordLine}.`);
  if (!foundSales && startRow > 1) throw new Error(`El CSV termina antes de la fila de datos ${startRow.toLocaleString()}.`);
  if (!foundSales) throw new Error("El CSV no contiene ventas.");
  if (batch.length) yield batch;
}

export async function importProductSales(company: string, records: ProductSale[], range?: { from: string; to: string }) {
  const { data, error } = await supabase!.rpc("save_eva_product_sales", {
    target_company: company, records, start_day: range?.from ?? null, end_day: range?.to ?? null,
  });
  if (error) {
    const detail = error.code === "53100" || /no space left on device/i.test(error.message)
      ? "El disco de Supabase está lleno. Amplía la capacidad antes de reintentar."
      : error.message;
    throw Object.assign(new Error(detail), { code: error.code });
  }
  return Number(data);
}

export async function importProductSalesCsv(
  company: string,
  file: Blob,
  onProgress: (processed: number, inserted: number, retry?: number) => void,
  save = importProductSales,
  startRow = 1,
) {
  let batchSize = 1000;
  let processed = 0;
  let inserted = 0;
  for await (const batch of readProductSalesBatches(file, startRow)) {
    let start = 0;
    let retries = 0;
    while (start < batch.length) {
      const rows = batch.slice(start, start + batchSize);
      try {
        inserted += await save(company, rows);
      } catch (error) {
        const code = (error as { code?: string })?.code;
        const timeout = code === "57014" || /statement timeout/i.test(String(error));
        if (!timeout || (rows.length === 1 && retries >= 3)) throw error;
        batchSize = Math.max(1, Math.floor(rows.length / 2));
        retries = rows.length === 1 ? retries + 1 : 0;
        onProgress(processed, inserted, batchSize);
        await new Promise((resolve) => setTimeout(resolve, Math.min(2000, 200 * (retries + 1))));
        continue;
      }
      retries = 0;
      start += rows.length;
      processed += rows.length;
      onProgress(processed, inserted);
    }
  }
}

export function productSalesSyncStart(to: string) {
  const day = 86400000;
  // The shared sync window ends seven days after the New York business date.
  const today = Date.parse(to) - 7 * day;
  const weekday = new Date(today).getUTCDay();
  const lookback = weekday === 0 ? 2 : weekday === 1 ? 3 : 1;
  return new Date(today - lookback * day).toISOString().slice(0, 10);
}

export async function syncProductSales(company: string, to: string, from = productSalesSyncStart(to), signal?: AbortSignal) {
  async function sync(start: string, end: string): Promise<number> {
    try {
      signal?.throwIfAborted();
      if (Date.parse(end) - Date.parse(start) > 10 * 86400000) throw new Error("Intervalo demasiado amplio.");
      const result = await requestNetSuite<{ incomplete: boolean; sales: ProductSale[] }>({
        type: "eva-product-sales-2869", from: start, to: end,
      }, signal);
      if (result.incomplete) throw new Error("Historial 2869 incompleto.");
      const sales = result.sales.map((row, i) => normalizeSale(row, `el historial 2869, fila ${i + 1}`));
      if (sales.length > (start === end ? 20000 : 5000)) throw new Error("Demasiadas filas del historial 2869.");
      for (let attempt = 0; ; attempt++) {
        signal?.throwIfAborted();
        try {
          return await importProductSales(company, sales, { from: start, to: end });
        } catch (error) {
          const code = (error as { code?: string })?.code;
          if (attempt >= 2 || (code !== "55P03" && (start !== end || code !== "57014"))) throw error;
          await new Promise<void>((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
        }
      }
    } catch (error) {
      const timeout = (error as { code?: string })?.code === "57014" || /statement timeout/i.test(String(error));
      if (start >= end && timeout) throw new Error(`Supabase agotó el tiempo al guardar las compras del ${start}. Vuelve a intentar ese día.`);
      signal?.throwIfAborted();
      if (start >= end || (!timeout && !/total|páginas?|completar el historial|incompleto|demasiadas filas|intervalo demasiado amplio/i.test(String(error)))) throw error;
      const day = 86400000;
      const middle = Date.parse(start) + Math.floor((Date.parse(end) - Date.parse(start)) / day / 2) * day;
      const first = await sync(start, new Date(middle).toISOString().slice(0, 10));
      const second = await sync(new Date(middle + day).toISOString().slice(0, 10), end);
      return first + second;
    }
  }
  return sync(from, to);
}
