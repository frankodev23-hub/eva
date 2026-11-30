"use client";

import { useRef, useState, type FormEvent } from "react";
import { api, message, supabase } from "./client";
import { NETSUITE_EXTENSION_ID } from "./netsuite-extension-id";
import { CatalogEditor, useRouteCatalog } from "./route-catalog";
import { invoiceDate, invoiceNumber, invoiceQuery } from "./invoice-number";
import { currentInvoiceWeek } from "./invoice-week";

type Document = { document: string; date: string; credit: boolean; remaining: string };
type Result = { rows: Document[]; incomplete: boolean };
type InvoiceSearch = { invoices: { document: string; customer: string; date: string; remaining: string }[] };
type ExtensionResult = Result | InvoiceSearch;
type Kind = "INVOICE" | "CREDIT" | "COBRO";
type RouteRow = {
  key: string; customer: string; document: string; kind: Kind;
  amount: number; payment: string; check: string; received: string; comments: string;
};
type Customer = { internal_id: string; fields: Record<string, string | null> };
type Choice = { id: string; name: string; aliases: string[] };
type ChromeRuntime = {
  sendMessage: (id: string, payload: object, fn: (reply?: ExtensionResult & { error?: string; trace?: unknown[] }) => void) => void;
  lastError?: { message?: string };
};

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const columns = ["Nombre", "Tipo", "Número", "Monto $$ Invoices", "Monto $$ Créditos/Cobros",
  "Tipo de pago", "No. cheque", "Monto recibido", "Comentarios"];
const fields = {
  date: "Fecha", route: "Ruta", driver: "Chofer", vehicle: "Vehículo",
  sellers: "Vendedor(es)", mileage: "Millage", fuel: "$$ Gasolina", extras: "$$ Extras",
};
const initialHeader = { date: "", route: "", driver: "", vehicle: "", sellers: "", mileage: "", fuel: "", extras: "" };

type DiagnosticLog = (event: object) => void;

function readNetSuite(payload: object, log?: DiagnosticLog) {
  return new Promise<ExtensionResult>((resolve, reject) => {
    const runtime = (globalThis as { chrome?: { runtime?: ChromeRuntime } }).chrome?.runtime;
    if (!runtime?.sendMessage) {
      log?.({ phase: "runtime-unavailable" });
      reject(new Error("Instala EVA | Facturas CAD 1.7.1 en el perfil que usa NetSuite."));
      return;
    }
    const start = Date.now();
    runtime.sendMessage(NETSUITE_EXTENSION_ID, { ...payload, diagnostic: Boolean(log) }, (reply) => {
      log?.({
        phase: "extension-response", elapsedMs: Date.now() - start, bridgeError: Boolean(runtime.lastError),
        responseReceived: Boolean(reply), failed: Boolean(reply?.error),
        rows: reply && "rows" in reply ? reply.rows.length : null,
        invoices: reply && "invoices" in reply ? reply.invoices.length : null,
        trace: reply?.trace,
      });
      if (runtime.lastError || !reply) reject(new Error("Recarga la extensión EVA | Facturas CAD 1.7.1 y vuelve a cargar EVA."));
      else if (reply.error || !("rows" in reply || "invoices" in reply)) reject(new Error(reply.error || "No se pudo leer la consulta de NetSuite."));
      else resolve(reply);
    });
  });
}

function key(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function amount(value: string) {
  const normalized = value.replace(/[$,\s]/g, "").replace(/^\((.*)\)$/, "-$1");
  return /^-?\d+(\.\d{1,2})?$/.test(normalized) ? Number(normalized) : NaN;
}

export function NetSuiteLive({ companyId, token }: { companyId: string; token: string }) {
  const [query, setQuery] = useState("");
  const [customers, setCustomers] = useState<Choice[]>([]);
  const [activeCustomer, setActiveCustomer] = useState("");
  const [outsideRange, setOutsideRange] = useState(false);
  const recentCustomers = useRef(new Map<string, Choice>());
  const [matches, setMatches] = useState<RouteRow[]>([]);
  const { entries, reload, error: catalogError } = useRouteCatalog(companyId);
  const [period, setPeriod] = useState("all");
  const [range, setRange] = useState(currentInvoiceWeek);
  const [rows, setRows] = useState<RouteRow[]>([]);
  const [header, setHeader] = useState(initialHeader);
  const [sellers, setSellers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [diagnostic, setDiagnostic] = useState(false);
  const [traceOutput, setTraceOutput] = useState("");
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function consult(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCustomers([]);
    setActiveCustomer("");
    await search();
  }

  async function search(selected?: Choice, allDates = false) {
    setBusy(true); setError(""); setNotice(""); setMatches([]); setOutsideRange(false);
    if (selected) setActiveCustomer(selected.id);
    setTraceOutput(""); setCopied(false);
    const events: object[] = [];
    const log: DiagnosticLog | undefined = diagnostic ? (event) => {
      if (events.length < 35) events.push({ ms: Date.now() - started, ...event });
    } : undefined;
    const started = Date.now();
    const counters = { balanceUnreadable: 0, noBalance: 0, dateExcluded: 0, shown: 0 };
    const consultNetSuite = (payload: object) => readNetSuite(payload, log);
    try {
      const term = key(query);
      if (!term) throw new Error("Escribe un nombre de cliente o un número de factura.");
      const invoice = selected ? null : invoiceQuery(query);
      const limited = !allDates && period === "range";
      log?.({ phase: "search", mode: invoice ? "invoice" : "customer", invoice,
        range: limited ? range : null, recentCustomers: recentCustomers.current.size });
      const next = new Map<string, RouteRow>();
      let incomplete = false;
      let excludedByDate = 0;

      function collect(record: Document, customer: string) {
        const balance = amount(record.remaining);
        if (!Number.isFinite(balance)) {
          counters.balanceUnreadable++;
          incomplete = true;
          return;
        }
        if (record.credit ? balance === 0 : balance <= 0) { counters.noBalance++; return; }
        const date = invoiceDate(record.date);
        if (limited && (!date || date < range.from || date > range.to)) {
          excludedByDate++;
          counters.dateExcluded++;
          return;
        }
        const document = record.credit ? record.document.trim() : invoiceNumber(record.document);
        const rowKey = `${key(customer)}:${record.credit}:${document.toUpperCase()}`;
        next.set(rowKey, {
          key: rowKey, customer, document, kind: record.credit ? "CREDIT" : "INVOICE",
          amount: record.credit ? -Math.abs(balance) : balance, payment: "", check: "", received: "", comments: "",
        });
      }

      async function applicable(customer: Choice, invoiceFilter?: string) {
        let paymentRead = false;
        try {
          const result = await consultNetSuite({ type: "eva-read-applicable", customerId: customer.id });
          if (!("rows" in result)) throw new Error("No se recibieron los documentos aplicables.");
          paymentRead = true;
          incomplete ||= result.incomplete;
          const before = next.size;
          const excludedBefore = excludedByDate;
          for (const record of result.rows) {
            if (!invoiceFilter || (!record.credit && invoiceNumber(record.document) === invoiceFilter)) {
              collect(record, customer.name);
            }
          }
          if (next.size > before || excludedByDate > excludedBefore) return;
        } catch {
          incomplete = true;
        }
        setNotice("Verificando el reporte de facturas de NetSuite…");
        const report = await consultNetSuite({
          type: "eva-read-cad-invoices-range", customerId: customer.id, documentNumber: invoiceFilter,
          ...(limited ? range : { from: "2000-01-01", to: "2099-12-31" }),
        });
        if (!("invoices" in report)) throw new Error("NetSuite no devolvió el reporte de facturas.");
        const verified = report.invoices.filter((record) =>
          customer.aliases.includes(key(record.customer)) &&
          (!invoiceFilter || invoiceNumber(record.document) === invoiceFilter));
        log?.({ phase: "customer-match", returned: report.invoices.length, verified: verified.length });
        const before = next.size;
        const excludedBefore = excludedByDate;
        for (const record of verified) collect({ ...record, credit: false }, customer.name);
        if (next.size === before && excludedByDate === excludedBefore) {
          const detail = paymentRead ? "La pantalla de cobro no devolvió documentos con saldo verificable." :
            "EVA no pudo leer la pantalla de cobro.";
          throw new Error(`${detail} El reporte 2866 tampoco confirmó facturas para esta búsqueda.`);
        }
        incomplete = true;
      }

      if (selected) {
        await applicable(selected);
      } else if (invoice) {
        let searchFailure: unknown;
        try {
          const result = await consultNetSuite({
            type: "eva-read-cad-invoices-range", documentNumber: invoice,
            ...(limited ? range : { from: "2000-01-01", to: "2099-12-31" }),
          });
          if (!("invoices" in result)) throw new Error("NetSuite no devolvió la búsqueda por número.");
          for (const record of result.invoices) {
            if (invoiceNumber(record.document) === invoice) {
              collect({ ...record, credit: false }, record.customer);
            }
          }
        } catch (reason) {
          searchFailure = reason;
        }
        if (!next.size) {
          const fallback = await Promise.allSettled(
            [...recentCustomers.current.values()].map((customer) => applicable(customer, invoice)),
          );
          incomplete ||= fallback.some((attempt) => attempt.status === "rejected");
        }
        if (!next.size && searchFailure && !recentCustomers.current.size) throw searchFailure;
      } else {
        const lookup = await supabase!.rpc("shared_customer_catalog", {
          target_company: companyId, query_text: query.trim(), page_number: 0,
        });
        if (lookup.error) throw new Error(lookup.error.code === "57014"
          ? "El catálogo de clientes excedió el tiempo de espera." : lookup.error.message);
        const candidates: Choice[] = ((lookup.data ?? []) as Customer[])
          .filter(({ internal_id }) => /^\d{1,18}$/.test(internal_id))
          .map(({ internal_id, fields }) => ({
            id: internal_id, name: fields["Company Name"] || fields.Name || internal_id,
            aliases: [fields["Company Name"], fields.Name].map((value) => key(value || "")),
          }));
        const exact = candidates.filter(({ aliases }) => aliases.includes(term));
        const partial = candidates.filter(({ aliases }) => aliases.some((alias) => alias.includes(term)));
        const options = exact.length ? exact : partial.length ? partial : candidates;
        setCustomers(options);
        if (!options.length) {
          setNotice("Sin coincidencias en el catálogo.");
          return;
        }
        if (options.length > 1) {
          setNotice(`${options.length} clientes encontrados. Selecciona uno para ver sus facturas.`);
          return;
        }
        setActiveCustomer(options[0].id);
        await applicable(options[0]);
        remember(options[0]);
      }
      if (selected) remember(selected);
      counters.shown = next.size;
      setMatches([...next.values()]);
      setOutsideRange(excludedByDate > 0);
      if (invoice && !next.size && !excludedByDate) {
        setNotice("NetSuite no devolvió esa factura con saldo en los resultados consultados. Puedes buscar por cliente.");
      } else {
        setNotice(`${next.size} documentos con saldo.${excludedByDate ? ` ${excludedByDate} quedaron fuera del rango o no tienen fecha legible.` : ""}${incomplete ? " Algunas filas o consultas no se pudieron leer." : ""}`);
      }
    } catch (reason) {
      setNotice("");
      setError(message(reason));
    } finally {
      log?.({ phase: "summary", ...counters });
      if (diagnostic) setTraceOutput(JSON.stringify({ version: "EVA v18 + diagnóstico 1.7.1", events }, null, 2));
      setBusy(false);
    }
  }

  function remember(customer: Choice) {
    const recent = recentCustomers.current;
    recent.delete(customer.id);
    recent.set(customer.id, customer);
    if (recent.size > 3) {
      const oldest = recent.keys().next().value;
      if (oldest) recent.delete(oldest);
    }
  }

  function update(rowKey: string, changes: Partial<RouteRow>) {
    setRows((previous) => previous.map((row) => row.key === rowKey ? { ...row, ...changes } : row));
  }

  const [googleSheet, setGoogleSheet] = useState<{ title: string; url: string }>();
  const payload = () => ({
    company_id: companyId, header: { ...header, sellers: sellers.map(firstName).join(", ") }, rows: rows.map(exportRow),
  });

  async function publishGoogle() {
    setExporting(true); setError(""); setGoogleSheet(undefined);
    try {
      const response = await fetch("/api/route-sheet/google", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload()),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "No se pudo crear la pestaña.");
      setGoogleSheet(result);
    } catch (reason) { setError(message(reason)); }
    finally { setExporting(false); }
  }

  async function download() {
    setExporting(true); setError("");
    try {
      const response = await fetch(`${api}/route-sheet`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload()),
      });
      if (!response.ok) throw new Error("No se pudo generar el Excel. Revisa la sesión y que el backend de EVA esté actualizado.");
      const url = URL.createObjectURL(await response.blob());
      const link = window.document.createElement("a");
      link.href = url; link.download = "EVA-hoja-de-ruta.xlsx"; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(message(reason));
    } finally {
      setExporting(false);
    }
  }

  return <div className="catalog-block">
    <form className="row" onSubmit={(event) => void consult(event)}>
      <label>Cliente o número de factura<input required maxLength={120} value={query} placeholder="Ej. HAMPTON o INV369059"
        onChange={(event) => { setQuery(event.target.value); setMatches([]); setNotice(""); setCustomers([]); setActiveCustomer(""); setOutsideRange(false); setError(""); }} disabled={busy} /></label>
      <label>Fechas<select value={period} onChange={(event) => setPeriod(event.target.value)} disabled={busy}>
        <option value="all">Todas las pendientes</option><option value="range">Por rango</option>
      </select></label>
      {period === "range" && <>
        <label>Desde<input required type="date" value={range.from} max={range.to}
          onChange={(event) => setRange({ ...range, from: event.target.value })} disabled={busy} /></label>
        <label>Hasta<input required type="date" value={range.to} min={range.from}
          onChange={(event) => setRange({ ...range, to: event.target.value })} disabled={busy} /></label>
        <button type="button" className="secondary" onClick={() => setRange(currentInvoiceWeek())} disabled={busy}>Semana actual</button>
      </>}
      <button disabled={busy}>{busy ? "Consultando…" : "Consultar facturas aplicables"}</button>
    </form>
    <p className="muted">Mantén NetSuite abierto en este perfil. Selecciona los documentos que quieras agregar a la hoja de ruta.</p>
    <details>
      <summary>Diagnóstico de NetSuite</summary>
      <label><input type="checkbox" checked={diagnostic} disabled={busy}
        onChange={(event) => { setDiagnostic(event.target.checked); setTraceOutput(""); setCopied(false); }} /> Registrar la próxima búsqueda</label>
      {traceOutput && <>
        <label>Registro de la búsqueda<textarea readOnly rows={12} value={traceOutput}
          onFocus={(event) => event.target.select()} /></label>
        <button type="button" className="secondary" onClick={() => {
          void navigator.clipboard?.writeText(traceOutput).then(() => setCopied(true)).catch(() => setCopied(false));
        }}>{copied ? "Copiado" : "Copiar diagnóstico"}</button>
      </>}
    </details>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {customers.length > 0 && <div className="row" aria-label="Clientes encontrados">
      {customers.map((customer) => <button key={customer.id} type="button" className="secondary"
        aria-pressed={customer.id === activeCustomer} disabled={busy}
        onClick={() => void search(customer)}>{customer.name}</button>)}
    </div>}
    {error && activeCustomer && <p><a target="_blank" rel="noopener noreferrer"
      href={`https://5616726.app.netsuite.com/app/accounting/transactions/custpymt.nl?entity=${encodeURIComponent(activeCustomer)}`}>
      Ver facturas aplicables del cliente en NetSuite
    </a></p>}
    {outsideRange && <button type="button" className="secondary" disabled={busy} onClick={() => {
      setPeriod("all");
      void search(customers.find(({ id }) => id === activeCustomer), true);
    }}>Ver todas las pendientes</button>}
    {matches.length > 0 && <div className="table-scroll">
      <table aria-label="Coincidencias de NetSuite">
        <thead><tr><th>Cliente</th><th>Documento</th><th>Saldo</th><th>Acción</th></tr></thead>
        <tbody>{matches.map((row) => {
          const added = rows.some((entry) => entry.key === row.key || (row.kind !== "CREDIT" &&
            entry.kind !== "CREDIT" && entry.document === row.document));
          return <tr key={row.key}>
            <td>{row.customer}</td><td>{row.document}</td><td>{money.format(row.amount)}</td>
            <td><button type="button" className="secondary" disabled={added}
              onClick={() => setRows((previous) => [...previous, row])}>{added ? "Agregada" : "Agregar"}</button></td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
    <div className="catalog-block">
      <h3>Hoja de ruta</h3>
      {catalogError && <p role="alert">No se pudo cargar el catálogo. Verifica la migración de rutas.</p>}
      <div className="row">
        <label>Fecha<input type="date" value={header.date}
          onChange={(event) => setHeader({ ...header, date: event.target.value })} /></label>
        {(["route", "driver", "vehicle"] as const).map((kind) => <label key={kind}>{fields[kind]}
          <select value={header[kind]} onChange={(event) => setHeader({ ...header, [kind]: event.target.value })}>
            <option value="">Seleccionar</option>
            {entries.filter((entry) => entry.kind === kind).map(({ label }) => <option key={label}>{label}</option>)}
          </select></label>)}
        <label>Vendedor(es)<select multiple value={sellers} onChange={(event) => {
          setSellers(Array.from(event.target.selectedOptions, (option) => option.value));
        }}>
          {entries.filter((entry) => entry.kind === "seller").map(({ label }) => <option key={label} value={label} title={label}>{firstName(label)}</option>)}
        </select></label>
        {(["mileage", "fuel", "extras"] as const).map((field) => <label key={field}>
          {fields[field]}<input maxLength={120} value={header[field]}
            onChange={(event) => setHeader({ ...header, [field]: event.target.value })} /></label>)}
      </div>
      <details>
        <summary>Agregar ruta, chofer o vehículo</summary>
        <CatalogEditor companyId={companyId} reload={reload} />
      </details>
    </div>
    {rows.length > 0 && <>
      <div className="catalog-block">
        <div className="row">
          <strong>Gran total {money.format(rows.reduce((sum, row) => sum + row.amount, 0))}</strong>
          <strong>Total recibido {money.format(rows.reduce((sum, row) => sum + (Number(row.received) || 0), 0))}</strong>
          <button type="button" onClick={() => void download()} disabled={busy || exporting}>{exporting ? "Generando…" : "Descargar Excel"}</button>
          <button type="button" className="secondary" onClick={() => void publishGoogle()}
            disabled={busy || exporting}>Exportar a Google Sheets</button>
          {googleSheet && <a href={googleSheet.url} target="_blank" rel="noopener noreferrer">{googleSheet.title}</a>}
          <button type="button" className="secondary" onClick={() => { setRows([]); setNotice(""); }} disabled={busy || exporting}>Vaciar hoja</button>
        </div>
      </div>
      <div className="table-scroll"><table className="route-sheet-table">
        <thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.key}>
          <td>{row.customer}</td>
          <td data-kind={row.kind}>{row.kind === "CREDIT" ? row.kind : <select aria-label={`Tipo ${row.document}`} value={row.kind}
            onChange={(event) => update(row.key, { kind: event.target.value as Kind })}>
            <option>INVOICE</option><option>COBRO</option>
          </select>}</td>
          <td>{row.document}</td>
          <td>{row.kind === "INVOICE" ? money.format(row.amount) : ""}</td>
          <td>{row.kind !== "INVOICE" ? money.format(row.amount) : ""}</td>
          <td><input aria-label={`Tipo de pago ${row.document}`} value={row.payment} maxLength={40} onChange={(event) => update(row.key, { payment: event.target.value })} /></td>
          <td><input aria-label={`Número de cheque ${row.document}`} value={row.check} maxLength={40} onChange={(event) => update(row.key, { check: event.target.value })} /></td>
          <td><input aria-label={`Monto recibido ${row.document}`} type="number" min="0" max="999999999.99" step="0.01" value={row.received}
            onChange={(event) => { if (!event.target.validity.badInput && event.target.validity.valid) update(row.key, { received: event.target.value }); }} /></td>
          <td><input aria-label={`Comentarios ${row.document}`} value={row.comments} maxLength={240} onChange={(event) => update(row.key, { comments: event.target.value })} />
            <button type="button" className="link-button" onClick={() => setRows((previous) => previous.filter((item) => item.key !== row.key))}>Quitar</button></td>
        </tr>)}</tbody>
      </table></div>
    </>}
  </div>;
}


function exportRow({ customer, document, kind, amount, payment, check, received, comments }: RouteRow) {
  return { customer, document, kind, amount, payment, check, received: received === "" ? null : Number(received), comments };
}

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] || "";
}
