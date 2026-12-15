import { readCompanyCreditRows } from "./company-credit-report.mjs";
import { api, supabase } from "./client";
import { invoiceDate, invoiceNumber } from "./invoice-number";
import { requestNetSuite } from "./netsuite-bridge";

type Invoice = { document: string; customer: string; seller?: string; territory?: string; daysOpen?: string; createdDate?: string; dueDate?: string; remaining: string; invoiceId?: string };
type Assignment = { customer_name: string; customer_location: string | null; route: string | null; seller: string | null };
export type OpenInvoice = { number: string; balance: number; daysOpen: string; created: string; due: string; id?: string };
export type CustomerBalance = { name: string; location: string; seller: string; route: string; invoices: OpenInvoice[] };
export type Snapshot = { customers: CustomerBalance[]; updated: string; missing: number };

export async function syncReceivables(companyId: string, scoped: boolean): Promise<Snapshot> {
  const started = new Date().toISOString();
  const report = await requestNetSuite<{ invoices: Invoice[]; complete?: boolean }>({
    type: "eva-read-receivables-2474",
  });
  if (!Array.isArray(report.invoices) || report.complete !== true) {
    throw new Error("EVA no pudo verificar todas las páginas de facturas. Se conserva la consulta anterior.");
  }
  const open = new Map<string, { customer: string; seller?: string; territory?: string; invoice: OpenInvoice }>();
  let missing = 0;
  for (const row of report.invoices) {
    const raw = row.remaining?.trim();
    const amount = raw && /^(?:\$\s*)?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw)
      ? Number(raw.replace(/[$,\s]/g, "")) : NaN;
    if (!Number.isFinite(amount)) {
      missing++;
      continue;
    }
    if (amount <= 0) continue;
    const number = invoiceNumber(row.document);
    const key = `${row.customer}:\0${number}`;
    open.set(key, { customer: row.customer, seller: row.seller, territory: row.territory, invoice: {
      number, balance: Math.round(amount * 100), daysOpen: row.daysOpen ?? "", created: invoiceDate(row.createdDate ?? ""),
      due: invoiceDate(row.dueDate ?? ""), id: row.invoiceId,
    } });
  }

  const names = [...new Set([...open.values()].map(({ customer }) => customer))];
  const assignments = new Map<string, Assignment>();
  for (let index = 0; index < names.length; index += 250) {
    const result = await supabase!.rpc("receivables_customer_assignments", {
      target_company: companyId, customer_names: names.slice(index, index + 250),
    });
    if (result.error) throw new Error(result.error.message);
    for (const match of result.data as Assignment[]) assignments.set(match.customer_name, match);
  }
  const grouped = new Map<string, CustomerBalance>();
  for (const { customer, invoice, seller: reportSeller, territory } of open.values()) {
    const assignment = assignments.get(customer);
    if (scoped && !assignment) continue;
    const record = grouped.get(customer) ?? {
      name: customer, location: assignment?.customer_location || "", seller: assignment?.seller || reportSeller || "",
      route: assignment?.route || territory || "", invoices: [],
    };
    record.invoices.push(invoice);
    grouped.set(customer, record);
  }
  const next = { customers: [...grouped.values()], updated: new Date().toISOString(), missing: scoped ? 0 : missing };
  const saved = await supabase!.rpc("save_receivables_snapshot", {
    target_company: companyId, snapshot: next, fetch_started: started,
  });
  if (saved.error) throw new Error(saved.error.message);
  return saved.data as Snapshot;
}

export async function syncCustomerCatalog(companyId: string, token: string, window?: { from: string; to: string }, signal?: AbortSignal) {
  const { workbook } = await requestNetSuite<{ workbook?: string }>({ type: "eva-read-cad-customers" }, signal);
  if (!workbook) throw new Error("NetSuite no devolvió el Excel del reporte 2865.");
  const bytes = Uint8Array.from(atob(workbook), (character) => character.charCodeAt(0));
  const body = new FormData();
  body.append("file", new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  }), "NetSuite-reporte-2865.xlsx");
  const query = new URLSearchParams({ preview: "false" });
  if (window) { query.set("modified_from", window.from); query.set("modified_to", window.to); }
  const response = await fetch(`${api}/v1/companies/${companyId}/customers/import?${query}`, {
    method: "POST", headers: { Authorization: `Bearer ${token}` }, body, signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : "No se pudo importar el Excel de NetSuite.");
  return result.totals as { created: number; updated: number; unchanged: number };
}

export type SalesInvoice = { number: string; date: string; customer: string; customerId?: string | null; amount: number; seller: string; location: string; id?: string; route?: string | null; paymentMethod?: string | null };
type ReportRow = { document: string; date: string; customer: string; amount: string; seller?: string; location?: string; invoiceId?: string; credit?: boolean };

export async function syncSalesMonth(companyId: string, month: string, to: string) {
  const started = new Date().toISOString();
  const result = await requestNetSuite<{ complete?: boolean; invoices?: ReportRow[] }>({
    type: "eva-read-sales-month", from: month, to,
  });
  if (result.complete !== true || !Array.isArray(result.invoices)) throw new Error("La lectura del mes quedó incompleta.");
  const rows = new Map<string, SalesInvoice>();
  for (const row of result.invoices) {
    const date = invoiceDate(row.date);
    const number = invoiceNumber(row.document);
    const raw = row.amount?.trim() || "";
    const validAmount = /^(?:-?\$?\s*(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?)$/.test(raw);
    const amount = validAmount ? Math.round(Number(raw.replace(/[$,\s]/g, "")) * 100) : NaN;
    if (row.credit || !/^INV\d{1,18}$/.test(number) || date < month || date > to || !Number.isSafeInteger(amount)) {
      throw new Error(`Revisa las columnas de número, fecha e importe total del reporte para ${month.slice(0, 7)}.`);
    }
    const key = JSON.stringify([number, row.customer, date]);
    if (rows.has(key) && rows.get(key)?.amount !== amount) throw new Error(`Importe ambiguo en ${number}. Revisa que la búsqueda devuelva una fila por factura.`);
    rows.set(key, { number, date, amount, customer: row.customer, seller: row.seller || "", location: row.location || "", id: row.invoiceId });
  }
  const names = [...new Set([...rows.values()].filter((row) => !row.seller || !row.location).map(({ customer }) => customer))];
  const assignments = new Map<string, { customer_location?: string; seller?: string }>();
  for (let start = 0; start < names.length; start += 250) {
    const assigned = await supabase!.rpc("receivables_customer_assignments", {
      target_company: companyId, customer_names: names.slice(start, start + 250),
    });
    if (assigned.error) throw new Error(assigned.error.message);
    for (const row of assigned.data) assignments.set(row.customer_name, row);
  }
  for (const row of rows.values()) {
    const assigned = assignments.get(row.customer);
    row.location ||= assigned?.customer_location || "";
    row.seller ||= assigned?.seller || "";
  }
  const saved = await supabase!.rpc("save_sales_invoice_month", {
    target_company: companyId, target_month: month, invoice_rows: [...rows.values()], query_started: started,
  });
  if (saved.error) throw new Error(saved.error.message);
}

export async function syncCompanyCredits(companyId: string, onProgress?: (from: string, to: string) => void) {
  const started = new Date().toISOString();
  const rows = await readCompanyCreditRows((from, to) => requestNetSuite({
    type: "eva-read-company-credits-range", from, to,
  }), onProgress);
  const result = await supabase!.rpc("save_company_credit_cache", { target_company: companyId, rows, started });
  if (result.error) throw new Error(result.error.message);
}
