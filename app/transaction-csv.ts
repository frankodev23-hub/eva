import { invoiceDate } from "./invoice-number";

export type TransactionKind = "invoice" | "credit" | "other";
type TransactionRow = {
  kind: TransactionKind; type: string; id: string; number: string; date: string;
  customer: string; customerId: string; dateSource: "transaction" | "created"; created: string; due: string; amount: number | null;
  balance: number | null; seller: string; territory: string; location: string; po?: string; paymentMethod?: string;
  billTo: string; daysOpen: string; status: string;
};

export type Transaction = TransactionRow & { csvRows?: TransactionRow[]; reportRows?: Record<string, string>[] };

function money(raw: string) {
  const value = raw.trim();
  if (!/^\(?\s*-?\s*\$?\s*(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?\s*\)?$/.test(value) ||
      value.startsWith("(") !== value.endsWith(")")) return NaN;
  const cents = Math.round(Number(value.replace(/[$,()\s-]/g, "")) * 100);
  return /^[(-]/.test(value) ? -cents : cents;
}

const internalId = /^[1-9]\d{0,17}$/;

function reportInternalId(value: string) {
  // Text exports can include an apostrophe or an integer written with a decimal suffix.
  const candidate = value.replace(/^'/, "").replace(/\.0+$/, "");
  return internalId.test(candidate) ? candidate : "";
}

function reportDate(value: string) {
  const withTime = /^(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*[AP]M)?(?:Z|[+-]\d{2}:?\d{2})?$/i.exec(value);
  return invoiceDate(withTime?.[1] ?? value);
}

export function normalizeTransactions(rows: Record<string, string>[], firstRow = 1, csv = false) {
  const seen = new Map<string, Transaction>();
  rows.forEach((row, index) => {
    const read = (...keys: string[]) => keys.map((key) => row[key]?.trim()).find(Boolean) ?? "";
    const type = read("type", "tipo");
    const kind = /^(invoice|factura)$/i.test(type) ? "invoice" :
      /^(credit memo|nota de cr[eé]dito)$/i.test(type) ? "credit" : "other";
    const rawId = read("document id", "internal id");
    const id = reportInternalId(rawId);
    const customerId = ["customer internal id", "customer id", "customer internal id number"]
      .map((column) => reportInternalId(read(column))).find(Boolean) ?? "";
    const number = read("document number").replace(/^(INV|CM)\s*#?\s*/i, (_, label: string) => label.toUpperCase());
    const rawCreated = read("date created");
    const created = reportDate(rawCreated);
    const rawDate = read("date", "transaction date");
    const transactionDate = reportDate(rawDate);
    const date = transactionDate || created;
    const customer = read("name", "customer");
    const rawAmount = read("amount");
    const parsedAmount = rawAmount ? money(rawAmount) : null;
    const rawBalance = read("amount remaining");
    const status = read("status", "estado").replace(/\s+/g, " ");
    const settled = /(?:^|:\s*)(?:paid in full|fully applied|voided|pagad[oa] en su totalidad|aplicado en su totalidad)$/i.test(status);
    const open = /(?:^|:\s*)(?:open|abiert[oa])$/i.test(status);
    const parsedBalance = settled || (kind === "credit" && status && !open) ? 0 : rawBalance ? money(rawBalance) : null;
    const amount = !Number.isSafeInteger(parsedAmount) ? null : parsedAmount;
    const balance = !Number.isSafeInteger(parsedBalance) ? null : parsedBalance;
    const field = !type ? "Type" : !number ? "Document Number" :
      (csv ? !created : !date) ? (csv ? "Date Created" : "Date / Date Created") : null;
    if (field) throw new Error(`Fila ${firstRow + index} (${number || "sin documento"}): ${field} tiene un valor vacío o inválido.`);
    const record: Transaction = { kind, type, id, number: number || id, date, customer, customerId, dateSource: transactionDate ? "transaction" : "created", created,
      due: invoiceDate(read("due date receive by", "due date")), amount,
      balance: kind !== "other" && balance !== null ? Math.abs(balance) : balance,
      status, seller: read("sales rep"), territory: read("cad territory transaction"),
      location: read("location", "customer location", "location name", "locacion"), po: read("po", "po number", "po check number", "po check", "purchase order", "other ref num", "otherrefnum"), billTo: read("cad bill to"), daysOpen: read("days open") };
    const paymentMethod = read("payment method", "payment type", "método de pago", "tipo de pago");
    if (paymentMethod) record.paymentMethod = paymentMethod;
    if (!csv) record.reportRows = [{ ...row }];
    const key = id ? JSON.stringify([kind, id]) :
      JSON.stringify([kind, kind === "other" ? type.toLowerCase() : "", number.toLowerCase()]);
    const previous = seen.get(key);
    if (previous) {
      if (!previous.csvRows) {
        const { reportRows: _source, ...normalized } = previous;
        previous.csvRows = [normalized];
      }
      const { reportRows, ...normalized } = record;
      previous.csvRows.push(normalized);
      if (reportRows) previous.reportRows?.push(...reportRows);
      for (const field of ["location", "seller", "customerId", "territory", "billTo", "po"] as const) {
        if (!previous[field]) previous[field] = record[field] ?? "";
      }
      if (!previous.paymentMethod && record.paymentMethod) previous.paymentMethod = record.paymentMethod;
      if (record.status && (!previous.status || (kind !== "other" && record.balance === 0 && /fully applied|paid in full|voided|aplicado en su totalidad|pagad[oa] en su totalidad/i.test(record.status)))) {
        previous.status = record.status;
        previous.balance = record.balance;
      }
      return;
    }
    seen.set(key, record);
  });
  return [...seen.values()];
}

export function readCsvRows(input: string, separator?: string) {
  const content = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trimStart();
  const directive = /^sep=([,;\t])[ ]*\n/i.exec(content);
  const source = (directive ? content.slice(directive[0].length).trimStart() : content) + "\n";
  const header = source.split("\n", 1)[0].replace(/"(?:[^"]|"")*"/g, "");
  const delimiter = separator ?? directive?.[1] ?? [",", ";", "\t"]
    .map((separator) => ({ separator, count: header.split(separator).length - 1 }))
    .sort((a, b) => b.count - a.count).find(({ count }) => count >= 2)?.separator;
  if (!delimiter) throw new Error("No se encontraron los encabezados. Exporta la hoja como CSV UTF-8 o texto tabulado.");
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (char === '"' && quoted && source[index + 1] === '"') { value += '"'; index++; }
    else if (char === '"' && (quoted || !value)) quoted = !quoted;
    else if (!quoted && (char === delimiter || char === "\n")) {
      row.push(value.trim());
      value = "";
      if (char === "\n") { if (row.some(Boolean)) rows.push(row); row = []; }
    } else value += char;
  }
  if (quoted) throw new Error("El CSV contiene comillas sin cerrar.");
  return rows;
}

export function parseTransactionCsv(input: string) {
  const [header, ...records] = readCsvRows(input);
  const columns = (header ?? []).map((cell) => cell.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
  if (!["type", "document number", "date created"].every((column) => columns.includes(column))) {
    throw new Error("El CSV debe incluir Type, Document Number y Date Created.");
  }
  if (!records.length) throw new Error("El CSV no contiene documentos.");
  return normalizeTransactions(records.map((cells, index) => {
    if (cells.length > columns.length) throw new Error(`La fila ${index + 2} tiene un número de columnas diferente al encabezado.`);
    const values: Record<string, string> = Object.create(null);
    columns.forEach((column, position) => {
      const cell = cells[position] ?? "";
      if (!values[column] || (column === "document id" && !reportInternalId(values[column]))) values[column] = cell;
    });
    return values;
  }), 2, true);
}
