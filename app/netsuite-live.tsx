"use client";

import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { api, message, supabase } from "./client";
import { NETSUITE_EXTENSION_ID } from "./netsuite-extension-id";
import { CatalogAddDialog, catalogTerritories, useRouteCatalog } from "./route-catalog";
import { billingQuery, invoiceDate, invoiceNumber } from "./invoice-number";
import { defaultSheetTitle, displayRouteDate, exportDocumentNumber, missingRouteFields, nextRouteDate, routeAssignments, trailingInvoiceWeek } from "./route-export";
import { Icon } from "./eva-icon";
import { currentInvoiceWeek } from "./invoice-week";

type Document = { document: string; date: string; credit: boolean; remaining: string; invoiceId?: string };
type Result = { rows: Document[]; incomplete: boolean };
type InvoiceSearch = { invoices: (Omit<Document, "credit"> & { customer: string })[] };
type ExtensionResult = Result | InvoiceSearch;
type Period = "today" | "week" | "current-week" | "range" | "all";
type Kind = "INVOICE" | "CREDIT" | "COBRO";
type RouteRow = {
  key: string; customer: string; date: string; assignment?: Assignment; document: string; kind: Kind;
  invoiceId?: string; amount: number; unavailable?: "Sin saldo" | "Saldo no disponible"; payment: string; check: string; received: string; comments: string;
};
type Customer = { internal_id: string; fields: Record<string, string | null> };
type Assignment = { route: string; seller: string; location: string };
type Choice = { id: string; name: string; aliases: string[]; assignment: Assignment };
type DateRange = { from: string; to: string };
type Search = { selected?: Choice; period: Period; input: string; dates: DateRange };
type CustomerAssignment = { customer_name: string; customer_location: string | null; route: string | null; seller: string | null };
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
const previewFields = ["route", "driver", "vehicle", "sellers", "mileage", "fuel", "extras"] as const;
const initialHeader = { date: "", route: "", driver: "", vehicle: "", sellers: "", mileage: "", fuel: "", extras: "" };

function readNetSuite(payload: object) {
  return new Promise<ExtensionResult>((resolve, reject) => {
    const runtime = (globalThis as { chrome?: { runtime?: ChromeRuntime } }).chrome?.runtime;
    if (!runtime?.sendMessage) {
      reject(new Error("Instala EVA | Facturas CAD 1.7.3 en el perfil que usa NetSuite."));
      return;
    }
    runtime.sendMessage(NETSUITE_EXTENSION_ID, payload, (reply) => {
      if (runtime.lastError || !reply) reject(new Error("Recarga la extensión EVA | Facturas CAD 1.7.3 y vuelve a cargar EVA."));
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

export function NetSuiteLive({ companyId, token, territory, active }: { companyId: string; token: string; territory?: string | null; active: boolean }) {
  const [query, setQuery] = useState("");
  const [customers, setCustomers] = useState<Choice[]>([]);
  const [activeCustomer, setActiveCustomer] = useState("");
  const [outsideRange, setOutsideRange] = useState(false);
  const recentCustomers = useRef(new Map<string, Choice>());
  const [matches, setMatches] = useState<RouteRow[]>([]);
  const { entries, reload, error: catalogError } = useRouteCatalog(companyId);
  const [period, setPeriod] = useState<Period>("today");
  const [invoiceTerritory, setInvoiceTerritory] = useState(territory || "");
  const unclassified = matches.filter((row) => !row.assignment?.location).length;
  const [territoryError, setTerritoryError] = useState("");
  const [didList, setDidList] = useState(false);
  const [rangeOpen, setRangeOpen] = useState(false);
  const lastSearch = useRef<Search | null>(null);
  const visibleMatches = matches.filter((row) => !invoiceTerritory || key(row.assignment?.location || "") === key(invoiceTerritory));
  const [sheetName, setSheetName] = useState("");
  const [previewError, setPreviewError] = useState("");
  const preview = useRef<HTMLDialogElement>(null);
  const territories = catalogTerritories(entries);
  const invoiceTerritories = [...new Set([territory, ...territories, ...matches.map((row) => row.assignment?.location), invoiceTerritory]
    .filter((name): name is string => Boolean(name)))];
  const [range, setRange] = useState(trailingInvoiceWeek);
  const dragged = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState("");
  const [rows, setRows] = useState<RouteRow[]>([]);
  const [header, setHeader] = useState(() => ({ ...initialHeader, date: nextRouteDate() }));
  const [googleHeader, setGoogleHeader] = useState({ ...initialHeader, territory: "" });
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function consult(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (period === "range" && (!range.from || !range.to || range.from > range.to)) {
      setError("Selecciona un rango de fechas válido.");
      return;
    }
    const selected = customers.find(({ id }) => id === activeCustomer);
    setRangeOpen(false);
    await search(selected);
  }

  function refreshToday() {
    setQuery(""); setCustomers([]); setActiveCustomer(""); setPeriod("today"); setRangeOpen(false);
    void search(undefined, "today", "");
  }

  const loadToday = useEffectEvent(refreshToday);
  const loadedOnEntry = useRef(false);
  useEffect(() => {
    if (!active) {
      loadedOnEntry.current = false;
    } else if (!busy && !loadedOnEntry.current) {
      loadedOnEntry.current = true;
      loadToday();
    }
  }, [active, busy]);

  async function search(selected?: Choice, searchPeriod = period, input = query, previousDates?: DateRange) {
    const recent = trailingInvoiceWeek();
    const searchRange = previousDates ?? (searchPeriod === "today" ? { from: recent.to, to: recent.to }
      : searchPeriod === "week" ? recent : searchPeriod === "current-week" ? currentInvoiceWeek() : range);
    lastSearch.current = { selected, period: searchPeriod, input, dates: searchRange };
    setBusy(true); setError(""); setTerritoryError(""); setDidList(false); setNotice(""); setMatches([]); setOutsideRange(false);
    if (selected) setActiveCustomer(selected.id);
    try {
      const { invoice, customer } = billingQuery(input);
      const term = key(customer);
      const limited = searchPeriod !== "all";
      const listing = !selected && !invoice && !customer;
      const next = new Map<string, RouteRow>();
      let incomplete = false;
      let excludedByDate = 0;
      let reportAtPageLimit = false;

      function collect(record: Document, customer: string, assignment?: RouteRow["assignment"]) {
        const balance = amount(record.remaining);
        const unreadable = !Number.isFinite(balance);
        const noBalance = !unreadable && (record.credit ? balance === 0 : balance <= 0);
        if (!listing && (unreadable || noBalance)) {
          incomplete ||= unreadable;
          return;
        }
        const date = invoiceDate(record.date);
        if (limited && (!date || date < searchRange.from || date > searchRange.to)) {
          excludedByDate++;
          return;
        }
        const document = record.credit ? record.document.trim() : invoiceNumber(record.document);
        const rowKey = `${key(customer)}:${record.credit}:${document.toUpperCase()}`;
        next.set(rowKey, {
          key: rowKey, customer, date, assignment, document,
          invoiceId: record.invoiceId || next.get(rowKey)?.invoiceId, kind: record.credit ? "CREDIT" : "INVOICE",
          amount: unreadable ? 0 : record.credit ? -Math.abs(balance) : balance,
          unavailable: unreadable ? "Saldo no disponible" : noBalance ? "Sin saldo" : undefined, payment: "", check: "", received: "", comments: "",
        });
      }

      async function applicable(customer: Choice, invoiceFilter?: string) {
        let paymentRead = false;
        try {
          const result = await readNetSuite({ type: "eva-read-applicable", customerId: customer.id });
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
          const unresolved = [...next.values()].filter((row) =>
            row.customer === customer.name && row.kind === "INVOICE" && !row.invoiceId);
          if (next.size > before && unresolved.length === 0) return;
          if (next.size === before && excludedByDate > excludedBefore) return;
          if (unresolved.length) {
            try {
              const report = await readNetSuite({
                type: "eva-read-cad-invoices-range", customerId: customer.id, documentNumber: invoiceFilter,
                ...(limited ? searchRange : { from: "2000-01-01", to: "2099-12-31" }),
              });
              if ("invoices" in report) {
                for (const row of unresolved) {
                  const ids = new Set(report.invoices.filter((record) =>
                    customer.aliases.includes(key(record.customer)) && invoiceNumber(record.document) === row.document &&
                    row.date && invoiceDate(record.date) === row.date && record.invoiceId).map((record) => record.invoiceId));
                  if (ids.size === 1) row.invoiceId = [...ids][0];
                }
              }
            } catch {
              // The payment grid still provides the balance when the report cannot confirm a record ID.
            }
            return;
          }
        } catch {
          incomplete = true;
        }
        setNotice("Verificando el reporte de facturas de NetSuite…");
        const report = await readNetSuite({
          type: "eva-read-cad-invoices-range", customerId: customer.id, documentNumber: invoiceFilter,
          ...(limited ? searchRange : { from: "2000-01-01", to: "2099-12-31" }),
        });
        if (!("invoices" in report)) throw new Error("NetSuite no devolvió el reporte de facturas.");
        const verified = report.invoices.filter((record) =>
          customer.aliases.includes(key(record.customer)) &&
          (!invoiceFilter || invoiceNumber(record.document) === invoiceFilter));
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

      if (listing) {
        if (!limited) throw new Error("Selecciona un rango de fechas o escribe un cliente o número de factura.");
        const report = await readNetSuite({ type: "eva-read-cad-invoices-range", ...searchRange });
        if (!("invoices" in report)) throw new Error("NetSuite no devolvió el reporte de facturas.");
        reportAtPageLimit = report.invoices.length >= 50;
        const names = [...new Set(report.invoices.map(({ customer }) => customer))];
        const assignments = new Map<string, Assignment>();
        if (names.length) {
          const result = await supabase!.rpc("invoice_customer_assignments", {
            target_company: companyId, customer_names: names,
          });
          if (result.error) setTerritoryError("No se pudo verificar el territorio de las facturas. Puedes verlas en Todos los territorios.");
          else for (const item of result.data as CustomerAssignment[]) {
            assignments.set(item.customer_name, {
              location: item.customer_location || "", route: item.route || "", seller: item.seller || "",
            });
          }
        }
        for (const record of report.invoices) collect({ ...record, credit: false }, record.customer, assignments.get(record.customer));
      } else if (selected) {
        await applicable(selected, invoice || undefined);
      } else if (invoice && !customer) {
        let searchFailure: unknown;
        try {
          const result = await readNetSuite({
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
                route: fields["CAD Territory"] || "", seller: fields["Sales Rep"] || "", location: fields["Customer Location"] || "",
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
            if (days >= 1 && days <= 8) {
              const fallback = await Promise.allSettled(Array.from({ length: days }, (_, index) => {
                const date = new Date(first + index * 86400000).toISOString().slice(0, 10);
                return readNetSuite({ type: "eva-read-cad-invoices-range", from: date, to: date });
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
        if (!next.size && searchFailure && !recentCustomers.current.size && !excludedByDate) throw searchFailure;
      } else {
        const lookup = await supabase!.rpc("shared_customer_catalog", {
          target_company: companyId, query_text: customer, page_number: 0,
        });
        if (lookup.error) throw new Error(lookup.error.code === "57014"
          ? "El catálogo de clientes excedió el tiempo de espera." : lookup.error.message);
        const candidates: Choice[] = ((lookup.data ?? []) as Customer[])
          .filter(({ internal_id }) => /^\d{1,18}$/.test(internal_id))
          .map(({ internal_id, fields }) => ({
            id: internal_id, name: fields["Company Name"] || fields.Name || internal_id,
            assignment: { route: fields["CAD Territory"] || "", seller: fields["Sales Rep"] || "", location: fields["Customer Location"] || "" },
            aliases: [fields["Company Name"], fields.Name].map((value) => key(value || "")),
          }));
        const customerTerm = term;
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
      setDidList(true);
      setMatches([...next.values()]);
      setOutsideRange(!listing && excludedByDate > 0);
      if (listing) {
        const dates = searchRange.from === searchRange.to ? displayRouteDate(searchRange.to)
          : `${displayRouteDate(searchRange.from)} a ${displayRouteDate(searchRange.to)}`;
        const limit = reportAtPageLimit ? " NetSuite devolvió una página de resultados. Busca por cliente o factura para acotar." : "";
        setNotice(`${dates}.${limit}`);
      } else if (invoice && !next.size && !excludedByDate) {
        setNotice("El reporte no devolvió esa referencia. Si conoces el cliente, prueba INV369059 / HAMPTON en el mismo campo.");
      } else {
        setNotice(`${excludedByDate ? ` ${excludedByDate} quedaron fuera del rango o no tienen fecha legible.` : ""}${incomplete ? " Algunas filas o consultas no se pudieron leer." : ""}`);
      }
    } catch (reason) {
      setNotice("");
      setError(message(reason));
    } finally {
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
    if (row.unavailable) return;
    setRows((previous) => previous.some((item) => item.key === row.key) ? previous : [...previous, row]);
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
  const { locations, routes, sellers } = routeAssignments(rows.map((row) => row.assignment));
  const resourceTerritories = locations.length ? locations : invoiceTerritory ? [invoiceTerritory] : [];
  const visibleLabels = (kind: string) => [...new Set(entries
    .filter((entry) => entry.kind === kind && (!resourceTerritories.length ||
      resourceTerritories.some((location) => key(entry.territory || "") === key(location))))
    .map((entry) => entry.label))];
  const routeHeader = {
    ...header, territory: locations.join(", "), route: routes.join(", "), sellers: sellers.join(", "),
  };
  const missingFields = missingRouteFields(routeHeader);
  const missingGoogleFields = missingRouteFields(googleHeader);
  const payload = (exportHeader = routeHeader) => ({
    company_id: companyId, title: sheetName, header: exportHeader, rows: rows.map(exportRow),
  });

  async function publishGoogle() {
    if (exporting || missingGoogleFields.length || !sheetName.trim()) return;
    const sheetTab = window.open("about:blank", "_blank");
    if (sheetTab) sheetTab.opener = null;
    setExporting(true); setPreviewError(""); setGoogleSheet(undefined);
    try {
      const response = await fetch("/api/route-sheet/google", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload(googleHeader)),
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
      <label className="billing-query">Cliente o factura<input maxLength={160} value={query} placeholder="Ej. HAMPTON o INV369059"
        onChange={(event) => { setQuery(event.target.value); setCustomers([]); setActiveCustomer(""); }} disabled={busy} /></label>
      <label>Territorio<select value={invoiceTerritory} onChange={(event) => setInvoiceTerritory(event.target.value)}>
        <option value="">Todos los territorios</option>
        {invoiceTerritories.map((name) =>
          <option key={name} value={name}>{name}</option>)}
      </select></label>
      <button disabled={busy}><Icon name="search" />Buscar</button>
      <button type="button" className="secondary icon-button" aria-label="Recargar última búsqueda" title="Recargar última búsqueda"
        disabled={busy || !lastSearch.current} onClick={() => {
          const previous = lastSearch.current;
          if (!previous) return;
          setQuery(previous.input); setPeriod(previous.period); setRangeOpen(false);
          if (query !== previous.input) setCustomers([]);
          if (!previous.selected) setActiveCustomer("");
          if (previous.period === "range") setRange(previous.dates);
          void search(previous.selected, previous.period, previous.input, previous.dates);
        }}><Icon name="refresh" /></button>
      <div className="billing-toolbar">
        <button type="button" className="secondary" aria-pressed={period === "today"} onClick={refreshToday} disabled={busy}><Icon name="calendar" />Hoy</button>
        {([["week", "Últimos siete días"], ["current-week", "Semana actual"]] as const).map(([value, label]) =>
          <button type="button" key={value} className="secondary" aria-pressed={period === value} onClick={() => {
            setPeriod(value); setRangeOpen(false);
            void search(customers.find(({ id }) => id === activeCustomer), value);
          }} disabled={busy}><Icon name="calendar" />{label}</button>)}
        <button type="button" className="secondary" aria-expanded={rangeOpen} aria-controls="billing-range"
          onClick={() => { setPeriod("range"); setRangeOpen(!rangeOpen); }} disabled={busy}><Icon name="calendar" />Por rango</button>
      </div>
      <div id="billing-range" className={rangeOpen ? "row billing-range" : "billing-range"} hidden={!rangeOpen}>
        <label>Desde<input type="date" value={range.from} max={range.to}
          onChange={(event) => setRange({ ...range, from: event.target.value })} disabled={busy || !rangeOpen} /></label>
        <label>Hasta<input type="date" value={range.to} min={range.from}
          onChange={(event) => setRange({ ...range, to: event.target.value })} disabled={busy || !rangeOpen} /></label>
      </div>
    {customers.length > 1 && <label className="billing-customer-select">Cliente
      <select value={activeCustomer} disabled={busy} onChange={(event) => {
        const customer = customers.find(({ id }) => id === event.target.value);
        if (customer) void search(customer);
      }}>
        <option value="" disabled>Seleccionar cliente</option>
        {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
      </select>
    </label>}
    </form>
    {busy && <p role="status">Consultando NetSuite…</p>}
    {!busy && (didList || notice) && <p role="status">
      {didList && <>{visibleMatches.length} {visibleMatches.length === 1 ? "documento" : "documentos"}{invoiceTerritory && " en el territorio seleccionado"}. </>}
      {notice}
      {didList && invoiceTerritory && unclassified > 0 && !territoryError &&
        ` ${unclassified} sin territorio confirmado. Disponibles en Todos los territorios.`}
    </p>}
    {invoiceTerritory && territoryError && <p role="alert">{territoryError}</p>}
    {error && <p role="alert">{error}</p>}
    {error && activeCustomer && <p><a target="_blank" rel="noopener noreferrer"
      href={`https://5616726.app.netsuite.com/app/accounting/transactions/custpymt.nl?entity=${encodeURIComponent(activeCustomer)}`}>
      Ver facturas aplicables del cliente en NetSuite
    </a></p>}
    {outsideRange && <button type="button" className="secondary" disabled={busy} onClick={() => {
      setPeriod("all");
      void search(customers.find(({ id }) => id === activeCustomer), "all");
    }}>Ver todas las pendientes</button>}
    {visibleMatches.length > 0 && <div className="table-scroll">
      <table aria-label="Coincidencias de NetSuite">
        <thead><tr><th>Cliente</th><th>Documento</th><th>Fecha del documento</th><th>Saldo</th><th>Ruta</th><th>Vendedor</th><th>Acción</th></tr></thead>
        <tbody>{visibleMatches.map((row) => {
          const added = rows.some((entry) => entry.key === row.key || (row.kind !== "CREDIT" &&
            entry.kind !== "CREDIT" && entry.document === row.document));
          return <tr key={row.key}>
            <td>{row.customer}</td><td>{row.kind === "INVOICE" && row.invoiceId && /^[1-9]\d{0,17}$/.test(row.invoiceId)
              ? <a href={`https://5616726.app.netsuite.com/app/accounting/transactions/custinvc.nl?id=${row.invoiceId}`}
                  target="_blank" rel="noopener noreferrer">{row.document}</a>
              : row.document}</td><td>{displayRouteDate(row.date)}</td><td>{row.unavailable === "Saldo no disponible" ? "—" : money.format(row.amount)}</td>
            <td>{row.assignment?.route.trim() || "—"}</td>
            <td title={row.assignment?.seller}>{row.assignment?.seller.trim().split(/\s+/)[0] || "—"}</td>
            <td>{row.unavailable || <button type="button" className="secondary" disabled={added}
              aria-label={added ? "Agregada" : "Agregar a la hoja de ruta"} title={added ? "Agregada" : "Agregar a la hoja de ruta"}
              onClick={() => addToRoute(row)}><Icon name={added ? "done" : "plus"} /></button>}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
    <div className="catalog-block">
      <div className="billing-route-heading">
        <h3><Icon name="route" /> Hoja de ruta</h3>
        <CatalogAddDialog companyId={companyId} reload={reload} territories={territories} initialTerritory={invoiceTerritory} />
      </div>
      {catalogError && <p role="alert">No se pudo cargar el catálogo. Verifica la migración de rutas.</p>}
      <div className="row">
        <label>Fecha *<input required type="date" value={header.date}
          onChange={(event) => setHeader({ ...header, date: event.target.value })} /></label>
        {(["driver", "vehicle"] as const).map((kind) => <label key={kind}>{fields[kind]} *
          <select required value={header[kind]} onChange={(event) => setHeader({ ...header, [kind]: event.target.value })}>
            <option value="">Seleccionar</option>
            {[...new Set([...(header[kind] ? [header[kind]] : []), ...visibleLabels(kind)])].map((label) => <option key={label}>{label}</option>)}
          </select></label>)}
        {(["mileage", "fuel", "extras"] as const).map((field) => <label key={field}>
          {fields[field]}<input maxLength={120} value={header[field]}
            onChange={(event) => setHeader({ ...header, [field]: event.target.value })} /></label>)}
      </div>
    </div>
    {rows.length > 0 && <>
      <div className="catalog-block">
        <div className="row">
          <strong>Gran total {money.format(rows.reduce((sum, row) => sum + row.amount, 0))}</strong>
          <strong>Total recibido {money.format(rows.reduce((sum, row) => sum + (Number(row.received) || 0), 0))}</strong>
          <button type="button" onClick={() => void download()} disabled={busy || exporting || missingFields.length > 0}><Icon name="download" />{exporting ? "Generando…" : "Descargar Excel"}</button>
          <button type="button" className="secondary" onClick={() => {
            setGoogleHeader(routeHeader);
            setSheetName(defaultSheetTitle(header.date, routes)); setPreviewError(""); preview.current?.showModal();
          }} disabled={busy || exporting || !routeHeader.territory || !header.date}><Icon name="view" />Previsualizar Google Sheets</button>
          {googleSheet && <a href={googleSheet.url} target="_blank" rel="noopener noreferrer">{googleSheet.title}</a>}
          <button type="button" className="secondary" onClick={() => { setRows([]); setNotice(""); }} disabled={busy || exporting}>Vaciar hoja</button>
        </div>
      </div>
      {missingFields.length > 0 && <p role="status">Falta completar {missingFields.join(", ")}.
        {missingFields.some((field) => ["territorio", "rutas", "vendedor"].includes(field)) &&
          " Revisa las asignaciones de los clientes de las facturas agregadas."}</p>}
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
              onClick={() => setRows((previous) => previous.filter((item) => item.key !== row.key))}><Icon name="close" /></button>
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
        <dl className="customer-fields">
          <div><dt>{fields.territory}</dt><dd>{googleHeader.territory}</dd></div>
          <div><dt>{fields.date}</dt><dd>{displayRouteDate(googleHeader.date)}</dd></div>
        </dl>
        <div className="customer-fields">
          {previewFields.map((field) => <label key={field}>{field === "mileage" ? "Millas" : fields[field]}
            <input value={googleHeader[field]} maxLength={3000} disabled={exporting}
              required={field === "route" || field === "driver" || field === "vehicle" || field === "sellers"}
              onChange={(event) => setGoogleHeader((previous) => ({ ...previous, [field]: event.target.value }))} />
          </label>)}
        </div>
        <div className="table-scroll"><table className="route-sheet-table">
          <thead><tr>{columns.slice(0, -5).map((column) => <th key={column}>{column}</th>)}</tr></thead>
          <tbody>{rows.map((item) => {
            const row = exportRow(item);
            return <tr key={item.key}><td>{row.customer}</td><td data-kind={row.kind}>{row.kind}</td>
              <td>{row.document}</td><td>{displayRouteDate(item.date)}</td><td>{row.kind === "INVOICE" ? money.format(row.amount) : ""}</td>
            </tr>;
          })}</tbody>
        </table></div>
        {previewError && <p role="alert">{previewError}</p>}
        <button disabled={exporting || missingGoogleFields.length > 0 || !sheetName.trim()}>{exporting ? "Exportando…" : "Confirmar exportación"}</button>
      </form>
    </dialog>
  </div>;
}


function exportRow({ customer, document, kind, amount, payment, check, received, comments }: RouteRow) {
  return { customer, document: exportDocumentNumber(document), kind, amount, payment, check, received: received === "" ? null : Number(received), comments };
}

