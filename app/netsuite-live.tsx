"use client";

import { useRef, useState, type FormEvent } from "react";
import { api, message, supabase } from "./client";
import { NETSUITE_EXTENSION_ID } from "./netsuite-extension-id";
import { CatalogEditor, catalogTerritories, useRouteCatalog } from "./route-catalog";
import { invoiceDate, invoiceNumber, invoiceQuery } from "./invoice-number";
import { defaultSheetTitle, displayRouteDate, exportDocumentNumber, missingRouteFields, nextRouteDate, trailingInvoiceWeek } from "./route-export";
import { currentInvoiceWeek } from "./invoice-week";

type Document = { document: string; date: string; credit: boolean; remaining: string };
type Result = { rows: Document[]; incomplete: boolean };
type InvoiceSearch = { invoices: { document: string; customer: string; date: string; remaining: string }[] };
type ExtensionResult = Result | InvoiceSearch;
type Kind = "INVOICE" | "CREDIT" | "COBRO";
type RouteRow = {
  key: string; customer: string; date: string; assignment?: { route: string; seller: string }; document: string; kind: Kind;
  amount: number; payment: string; check: string; received: string; comments: string;
};
type Customer = { internal_id: string; fields: Record<string, string | null> };
type Choice = { id: string; name: string; aliases: string[]; assignment: { route: string; seller: string } };
type ChromeRuntime = {
  sendMessage: (id: string, payload: object, fn: (reply?: ExtensionResult & { error?: string; trace?: unknown[] }) => void) => void;
  lastError?: { message?: string };
};

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const columns = ["Nombre", "Tipo", "Número", "Fecha del documento", "Monto $$ Invoices", "Monto $$ Créditos/Cobros",
  "Tipo de pago", "No. cheque", "Monto recibido", "Comentarios"];
const fields = {
  territory: "Territorio", date: "Fecha", route: "Ruta", driver: "Chofer", vehicle: "Vehículo",
  sellers: "Vendedor(es)", mileage: "Millage", fuel: "$$ Gasolina", extras: "$$ Extras",
};
const initialHeader = { date: "", route: "", driver: "", vehicle: "", sellers: "", mileage: "", fuel: "", extras: "" };

type DiagnosticLog = (event: object) => void;

function readNetSuite(payload: object, log?: DiagnosticLog) {
  return new Promise<ExtensionResult>((resolve, reject) => {
    const runtime = (globalThis as { chrome?: { runtime?: ChromeRuntime } }).chrome?.runtime;
    if (!runtime?.sendMessage) {
      log?.({ phase: "runtime-unavailable" });
      reject(new Error("Instala EVA | Facturas CAD 1.7.2 en el perfil que usa NetSuite."));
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
      if (runtime.lastError || !reply) reject(new Error("Recarga la extensión EVA | Facturas CAD 1.7.2 y vuelve a cargar EVA."));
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

export function NetSuiteLive({ companyId, token, territory }: { companyId: string; token: string; territory?: string | null }) {
  const [query, setQuery] = useState("");
  const [customerHint, setCustomerHint] = useState("");
  const [customers, setCustomers] = useState<Choice[]>([]);
  const [activeCustomer, setActiveCustomer] = useState("");
  const [outsideRange, setOutsideRange] = useState(false);
  const recentCustomers = useRef(new Map<string, Choice>());
  const [matches, setMatches] = useState<RouteRow[]>([]);
  const { entries, reload, error: catalogError } = useRouteCatalog(companyId);
  const [period, setPeriod] = useState("week");
  const [territoryFilter, setTerritoryFilter] = useState(territory || "");
  const [routes, setRoutes] = useState<string[]>([]);
  const [sheetName, setSheetName] = useState("");
  const [previewError, setPreviewError] = useState("");
  const preview = useRef<HTMLDialogElement>(null);
  const territories = catalogTerritories(entries);
  const visibleLabels = (kind: string) => [...new Set(entries
    .filter((entry) => entry.kind === kind && (!territoryFilter || territoryFilter === "__all" || key(entry.territory || "") === key(territoryFilter)))
    .map((entry) => entry.label))];
  const [range, setRange] = useState(trailingInvoiceWeek);
  const dragged = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState("");
  const [rows, setRows] = useState<RouteRow[]>([]);
  const [header, setHeader] = useState(() => ({ ...initialHeader, date: nextRouteDate() }));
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
    const selected = customers.find(({ id }) => id === activeCustomer);
    await search(selected);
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
      const invoice = invoiceQuery(query);
      const limited = !allDates && period !== "all";
      const searchRange = period === "week" ? trailingInvoiceWeek() : range;
      log?.({ phase: "search", mode: invoice ? "invoice" : "customer", invoice,
        range: limited ? searchRange : null, recentCustomers: recentCustomers.current.size });
      const next = new Map<string, RouteRow>();
      let incomplete = false;
      let excludedByDate = 0;

      function collect(record: Document, customer: string, assignment?: RouteRow["assignment"]) {
        const balance = amount(record.remaining);
        if (!Number.isFinite(balance)) {
          counters.balanceUnreadable++;
          incomplete = true;
          return;
        }
        if (record.credit ? balance === 0 : balance <= 0) { counters.noBalance++; return; }
        const date = invoiceDate(record.date);
        if (limited && (!date || date < searchRange.from || date > searchRange.to)) {
          excludedByDate++;
          counters.dateExcluded++;
          return;
        }
        const document = record.credit ? record.document.trim() : invoiceNumber(record.document);
        const rowKey = `${key(customer)}:${record.credit}:${document.toUpperCase()}`;
        next.set(rowKey, {
          key: rowKey, customer, date, assignment, document, kind: record.credit ? "CREDIT" : "INVOICE",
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
              collect(record, customer.name, customer.assignment);
            }
          }
          if (next.size > before || excludedByDate > excludedBefore) return;
        } catch {
          incomplete = true;
        }
        setNotice("Verificando el reporte de facturas de NetSuite…");
        const report = await consultNetSuite({
          type: "eva-read-cad-invoices-range", customerId: customer.id, documentNumber: invoiceFilter,
          ...(limited ? searchRange : { from: "2000-01-01", to: "2099-12-31" }),
        });
        if (!("invoices" in report)) throw new Error("NetSuite no devolvió el reporte de facturas.");
        const verified = report.invoices.filter((record) =>
          customer.aliases.includes(key(record.customer)) &&
          (!invoiceFilter || invoiceNumber(record.document) === invoiceFilter));
        log?.({ phase: "customer-match", returned: report.invoices.length, verified: verified.length });
        const before = next.size;
        const excludedBefore = excludedByDate;
        for (const record of verified) collect({ ...record, credit: false }, customer.name, customer.assignment);
        if (next.size === before && excludedByDate === excludedBefore) {
          const detail = paymentRead ? "La pantalla de cobro no devolvió documentos con saldo verificable." :
            "EVA no pudo leer la pantalla de cobro.";
          throw new Error(`${detail} El reporte 2866 tampoco confirmó facturas para esta búsqueda.`);
        }
        incomplete = true;
      }

      if (selected) {
        await applicable(selected, invoice || undefined);
      } else if (invoice && !customerHint.trim()) {
        let searchFailure: unknown;
        try {
          const result = await consultNetSuite({
            type: "eva-read-cad-invoices-range", documentNumber: invoice,
            ...(limited ? searchRange : { from: "2000-01-01", to: "2099-12-31" }),
          }).catch((reason) => { searchFailure = reason; return null; });
          const exact = result && "invoices" in result ? result.invoices.filter((record) => invoiceNumber(record.document) === invoice) : [];
          async function addExact(records: typeof exact) {
            for (const record of records) {
              const hit = await supabase!.rpc("shared_customer_catalog", {
                target_company: companyId, query_text: record.customer, page_number: 0,
              });
              const matches = ((hit.data ?? []) as Customer[]).filter(({ fields }) =>
                [fields["Name"], fields["Company Name"]].some((name) => key(name || "") === key(record.customer)));
              const fields = matches.length === 1 ? matches[0].fields : undefined;
              const assignment = fields ? {
                route: fields["CAD Territory"] || "", seller: fields["Sales Rep"] || "",
              } : undefined;
              if (!Number.isFinite(amount(record.remaining)) && matches.length === 1 && assignment) {
                try {
                  await applicable({ id: matches[0].internal_id, name: record.customer,
                    aliases: [key(record.customer)], assignment }, invoice || undefined);
                  continue;
                } catch {
                  incomplete = true;
                }
              }
              collect({ ...record, credit: false }, record.customer, assignment);
            }
          }
          await addExact(exact);
          if (!exact.length && limited) {
            const first = Date.parse(searchRange.from);
            const days = Math.round((Date.parse(searchRange.to) - first) / 86400000) + 1;
            if (days > 1 && days <= 8) {
              const fallback = await Promise.allSettled(Array.from({ length: days }, (_, index) => {
                const date = new Date(first + index * 86400000).toISOString().slice(0, 10);
                return consultNetSuite({ type: "eva-read-cad-invoices-range", from: date, to: date });
              }));
              incomplete ||= fallback.some((attempt) => attempt.status === "rejected");
              const found = fallback.flatMap((attempt) => attempt.status === "fulfilled" && "invoices" in attempt.value
                ? attempt.value.invoices.filter((record) => invoiceNumber(record.document) === invoice) : []);
              await addExact(found.slice(0, 1));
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
          target_company: companyId, query_text: invoice ? customerHint.trim() : query.trim(), page_number: 0,
        });
        if (lookup.error) throw new Error(lookup.error.code === "57014"
          ? "El catálogo de clientes excedió el tiempo de espera." : lookup.error.message);
        const candidates: Choice[] = ((lookup.data ?? []) as Customer[])
          .filter(({ internal_id }) => /^\d{1,18}$/.test(internal_id))
          .map(({ internal_id, fields }) => ({
            id: internal_id, name: fields["Company Name"] || fields.Name || internal_id,
            assignment: { route: fields["CAD Territory"] || "", seller: fields["Sales Rep"] || "" },
            aliases: [fields["Company Name"], fields.Name].map((value) => key(value || "")),
          }));
        const customerTerm = invoice ? key(customerHint) : term;
        const exact = candidates.filter(({ aliases }) => aliases.includes(customerTerm));
        const partial = candidates.filter(({ aliases }) => aliases.some((alias) => alias.includes(customerTerm)));
        const options = exact.length ? exact : partial.length ? partial : candidates;
        setCustomers(options);
        if (!options.length) {
          setNotice("Sin coincidencias en el catálogo.");
          return;
        }
        if (options.length > 1) {
          setNotice("");
          return;
        }
        setActiveCustomer(options[0].id);
        await applicable(options[0], invoice || undefined);
        remember(options[0]);
      }
      if (selected) remember(selected);
      counters.shown = next.size;
      setMatches([...next.values()]);
      setOutsideRange(excludedByDate > 0);
      if (invoice && !next.size && !excludedByDate) {
        setNotice("El reporte no devolvió esa referencia. Si conoces el cliente, añade su nombre al filtro y vuelve a consultar.");
      } else {
        setNotice(`${next.size} documentos con saldo.${excludedByDate ? ` ${excludedByDate} quedaron fuera del rango o no tienen fecha legible.` : ""}${incomplete ? " Algunas filas o consultas no se pudieron leer." : ""}`);
      }
    } catch (reason) {
      setNotice("");
      setError(message(reason));
    } finally {
      log?.({ phase: "summary", ...counters });
      if (diagnostic) setTraceOutput(JSON.stringify({ version: "EVA v18 + diagnóstico 1.7.2", events }, null, 2));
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

  function addToRoute(row: RouteRow) {
    setRows((previous) => previous.some((item) => item.key === row.key) ? previous : [...previous, row]);
    const { route, seller } = row.assignment || {};
    if (route) setRoutes((previous) => previous.some((value) => key(value) === key(route)) ? previous : [...previous, route]);
    if (seller) setSellers((previous) => previous.some((value) => key(value) === key(seller)) ? previous : [...previous, seller]);
  }

  function moveRow(source: string, target: string) {
    if (source === target) return;
    setRows((previous) => {
      const from = previous.findIndex((row) => row.key === source);
      const to = previous.findIndex((row) => row.key === target);
      if (from < 0 || to < 0) return previous;
      const ordered = [...previous];
      const [row] = ordered.splice(from, 1);
      ordered.splice(to, 0, row);
      return ordered;
    });
  }

  function update(rowKey: string, changes: Partial<RouteRow>) {
    setRows((previous) => previous.map((row) => row.key === rowKey ? { ...row, ...changes } : row));
  }

  const [googleSheet, setGoogleSheet] = useState<{ title: string; url: string }>();
  const routeHeader = {
    ...header, territory: territoryFilter === "__all" ? "Todos los territorios" : territoryFilter,
    route: routes.join(", "), sellers: sellers.map(firstName).join(", "),
  };
  const missingFields = missingRouteFields(routeHeader);
  const payload = () => ({ company_id: companyId, title: sheetName, header: routeHeader, rows: rows.map(exportRow) });

  async function publishGoogle() {
    if (exporting || missingFields.length || !sheetName.trim()) return;
    const sheetTab = window.open("about:blank", "_blank");
    if (sheetTab) sheetTab.opener = null;
    setExporting(true); setPreviewError(""); setGoogleSheet(undefined);
    try {
      const response = await fetch("/api/route-sheet/google", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload()),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "No se pudo crear la pestaña.");
      setGoogleSheet(result);
      preview.current?.close();
      if (sheetTab && !sheetTab.closed) sheetTab.location.replace(result.url);
      else window.location.assign(result.url);
    } catch (reason) { sheetTab?.close(); setPreviewError(message(reason)); }
    finally { setExporting(false); }
  }

  async function download() {
    if (missingFields.length || exporting) return;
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
    <form className="row billing-search" onSubmit={(event) => void consult(event)}>
      <label>Cliente o número de factura<input required maxLength={120} value={query} placeholder="Ej. HAMPTON o INV369059"
        onChange={(event) => { setQuery(event.target.value); setCustomerHint(""); setMatches([]); setNotice(""); setCustomers([]); setActiveCustomer(""); setOutsideRange(false); setError(""); }} disabled={busy} /></label>
      <label>Fechas<select value={period} onChange={(event) => setPeriod(event.target.value)} disabled={busy}>
        <option value="week">Últimos 7 días hasta hoy</option><option value="all">Todas las pendientes</option><option value="range">Por rango</option>
      </select></label>
      {period === "range" && <>
        <label>Desde<input required type="date" value={range.from} max={range.to}
          onChange={(event) => setRange({ ...range, from: event.target.value })} disabled={busy} /></label>
        <label>Hasta<input required type="date" value={range.to} min={range.from}
          onChange={(event) => setRange({ ...range, to: event.target.value })} disabled={busy} /></label>
        <button type="button" className="secondary" onClick={() => setRange(currentInvoiceWeek())} disabled={busy}>Semana actual</button>
      </>}
      {invoiceQuery(query) && <label>Cliente (opcional)<input maxLength={120} value={customerHint} disabled={busy}
        onChange={(event) => { setCustomerHint(event.target.value); setCustomers([]); setActiveCustomer(""); setMatches([]); }}
        placeholder="Ej. HORIZON" /></label>}
    {customers.length > 1 && <label className="billing-customer-select">Cliente
      <select value={activeCustomer} disabled={busy} onChange={(event) => {
        const customer = customers.find(({ id }) => id === event.target.value);
        if (customer) void search(customer);
      }}>
        <option value="" disabled>Seleccionar cliente</option>
        {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
      </select>
    </label>}
      <button disabled={busy}>{busy ? "Consultando…" : "Consultar facturas aplicables"}</button>
    </form>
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
        <thead><tr><th>Cliente</th><th>Documento</th><th>Fecha del documento</th><th>Saldo</th><th>Acción</th></tr></thead>
        <tbody>{matches.map((row) => {
          const added = rows.some((entry) => entry.key === row.key || (row.kind !== "CREDIT" &&
            entry.kind !== "CREDIT" && entry.document === row.document));
          return <tr key={row.key}>
            <td>{row.customer}</td><td>{row.document}</td><td>{displayRouteDate(row.date)}</td><td>{money.format(row.amount)}</td>
            <td><button type="button" className="secondary" disabled={added}
              onClick={() => addToRoute(row)}>{added ? "Agregada" : "Agregar"}</button></td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
    <div className="catalog-block">
      <h3>Hoja de ruta</h3>
      {catalogError && <p role="alert">No se pudo cargar el catálogo. Verifica la migración de rutas.</p>}
      <div className="row">
        <label>Fecha *<input required type="date" value={header.date}
          onChange={(event) => setHeader({ ...header, date: event.target.value })} /></label>
        <label>Territorio *<select required value={territoryFilter} onChange={(event) => setTerritoryFilter(event.target.value)}>
          <option value="">Seleccionar territorio</option><option value="__all">Todos los territorios</option>
          {[...new Set([...(territory ? [territory] : []), ...territories])].map((name) => <option key={name}>{name}</option>)}
        </select></label>
        <label>Rutas *<select required multiple value={routes} onChange={(event) => {
          setRoutes(Array.from(event.target.selectedOptions, (option) => option.value));
        }}>
          {[...new Set([...routes, ...visibleLabels("route")])].map((label) => <option key={label}>{label}</option>)}
        </select></label>
        {(["driver", "vehicle"] as const).map((kind) => <label key={kind}>{fields[kind]} *
          <select required value={header[kind]} onChange={(event) => setHeader({ ...header, [kind]: event.target.value })}>
            <option value="">Seleccionar</option>
            {[...new Set([...(header[kind] ? [header[kind]] : []), ...visibleLabels(kind)])].map((label) => <option key={label}>{label}</option>)}
          </select></label>)}
        <label>Vendedor(es) *<select required multiple value={sellers} onChange={(event) => {
          setSellers(Array.from(event.target.selectedOptions, (option) => option.value));
        }}>
          {[...new Set([...sellers, ...visibleLabels("seller")])].map((label) => <option key={label} value={label} title={label}>{firstName(label)}</option>)}
        </select></label>
        {(["mileage", "fuel", "extras"] as const).map((field) => <label key={field}>
          {fields[field]}<input maxLength={120} value={header[field]}
            onChange={(event) => setHeader({ ...header, [field]: event.target.value })} /></label>)}
      </div>
      <details>
        <summary>Agregar ruta, chofer o vehículo</summary>
        <CatalogEditor companyId={companyId} reload={reload} territories={territories} initialTerritory={territory || ""} />
      </details>
    </div>
    {rows.length > 0 && <>
      <div className="catalog-block">
        <div className="row">
          <strong>Gran total {money.format(rows.reduce((sum, row) => sum + row.amount, 0))}</strong>
          <strong>Total recibido {money.format(rows.reduce((sum, row) => sum + (Number(row.received) || 0), 0))}</strong>
          <button type="button" onClick={() => void download()} disabled={busy || exporting || missingFields.length > 0}>{exporting ? "Generando…" : "Descargar Excel"}</button>
          <button type="button" className="secondary" onClick={() => {
            setSheetName(defaultSheetTitle(header.date, routes)); setPreviewError(""); preview.current?.showModal();
          }} disabled={busy || exporting || missingFields.length > 0}>Previsualizar Google Sheets</button>
          {googleSheet && <a href={googleSheet.url} target="_blank" rel="noopener noreferrer">{googleSheet.title}</a>}
          <button type="button" className="secondary" onClick={() => { setRows([]); setNotice(""); }} disabled={busy || exporting}>Vaciar hoja</button>
        </div>
      </div>
      {missingFields.length > 0 && <p role="status">Falta completar {missingFields.join(", ")}.</p>}
      <div className="table-scroll"><table className="route-sheet-table">
        <thead><tr><th scope="col" aria-label="Acciones de fila" />{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={row.key} data-drop-target={dropTarget === row.key}
          onDragOver={(event) => { if (dragged.current) { event.preventDefault(); setDropTarget(row.key); } }}
          onDrop={(event) => {
            event.preventDefault();
            if (dragged.current) moveRow(dragged.current, row.key);
            dragged.current = null; setDropTarget("");
          }}>
          <td><div className="route-row-actions">
            <button type="button" className="secondary row-handle" draggable
              aria-label={`Mover ${row.document} con flecha arriba o abajo`} title="Arrastra o usa las flechas"
              onDragStart={(event) => { dragged.current = row.key; event.dataTransfer.setData("text/plain", row.key); event.dataTransfer.effectAllowed = "move"; }}
              onDragEnd={() => { dragged.current = null; setDropTarget(""); }}
              onKeyDown={(event) => {
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                event.preventDefault();
                const target = rows[index + (event.key === "ArrowUp" ? -1 : 1)];
                if (target) moveRow(row.key, target.key);
              }}>⠿</button>
            <button type="button" className="secondary row-remove" aria-label={`Quitar ${row.document}`} title="Quitar"
              onClick={() => setRows((previous) => previous.filter((item) => item.key !== row.key))}>×</button>
          </div></td>
          <td>{row.customer}</td>
          <td data-kind={row.kind}>{row.kind === "CREDIT" ? row.kind : <select aria-label={`Tipo ${row.document}`} value={row.kind}
            onChange={(event) => update(row.key, { kind: event.target.value as Kind })}>
            <option>INVOICE</option><option>COBRO</option>
          </select>}</td>
          <td>{exportDocumentNumber(row.document)}</td><td>{displayRouteDate(row.date)}</td>
          <td>{row.kind === "INVOICE" ? money.format(row.amount) : ""}</td>
          <td>{row.kind !== "INVOICE" ? money.format(row.amount) : ""}</td>
          <td><input aria-label={`Tipo de pago ${row.document}`} value={row.payment} maxLength={40} onChange={(event) => update(row.key, { payment: event.target.value })} /></td>
          <td><input aria-label={`Número de cheque ${row.document}`} value={row.check} maxLength={40} onChange={(event) => update(row.key, { check: event.target.value })} /></td>
          <td><input aria-label={`Monto recibido ${row.document}`} type="number" min="0" max="999999999.99" step="0.01" value={row.received}
            onChange={(event) => { if (!event.target.validity.badInput && event.target.validity.valid) update(row.key, { received: event.target.value }); }} /></td>
          <td><input aria-label={`Comentarios ${row.document}`} value={row.comments} maxLength={240} onChange={(event) => update(row.key, { comments: event.target.value })} /></td>
        </tr>)}</tbody>
      </table></div>
    </>}
    <dialog ref={preview} className="customer-dialog route-preview" aria-labelledby="route-preview-title"
      onCancel={(event) => { if (exporting) event.preventDefault(); }}>
      <div className="dialog-title"><h2 id="route-preview-title">Vista previa de Google Sheets</h2>
        <button type="button" className="secondary" disabled={exporting} onClick={() => preview.current?.close()}>Cerrar</button></div>
      <form className="stack" onSubmit={(event) => { event.preventDefault(); void publishGoogle(); }}>
        <label>Nombre de la pestaña<input required maxLength={100} value={sheetName} disabled={exporting}
          onChange={(event) => setSheetName(event.target.value)} /></label>
        <dl className="customer-fields">{Object.entries(routeHeader)
          .map(([field, value]) => <div key={field}><dt>{fields[field as keyof typeof fields]}</dt><dd>{field === "date" && value ? `${value.slice(5, 7)}/${value.slice(8, 10)}/${value.slice(0, 4)}` : value || "—"}</dd></div>)}</dl>
        <div className="table-scroll"><table className="route-sheet-table">
          <thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
          <tbody>{rows.map((item) => {
            const row = exportRow(item);
            return <tr key={item.key}><td>{row.customer}</td><td data-kind={row.kind}>{row.kind}</td>
              <td>{row.document}</td><td>{displayRouteDate(item.date)}</td><td>{row.kind === "INVOICE" ? money.format(row.amount) : ""}</td>
              <td>{row.kind === "INVOICE" ? "" : money.format(row.amount)}</td>
              <td>{row.payment}</td><td>{row.check}</td><td>{row.received === null ? "" : money.format(row.received)}</td><td>{row.comments}</td></tr>;
          })}</tbody>
        </table></div>
        {previewError && <p role="alert">{previewError}</p>}
        <button disabled={exporting || missingFields.length > 0 || !sheetName.trim()}>{exporting ? "Exportando…" : "Confirmar exportación"}</button>
      </form>
    </dialog>
  </div>;
}


function exportRow({ customer, document, kind, amount, payment, check, received, comments }: RouteRow) {
  return { customer, document: exportDocumentNumber(document), kind, amount, payment, check, received: received === "" ? null : Number(received), comments };
}

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] || "";
}
