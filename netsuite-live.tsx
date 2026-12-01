"use client";

import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { api, message, supabase } from "./client";
import { requestNetSuite } from "./netsuite-bridge";
import { CatalogAddDialog, catalogTerritories, useRouteCatalog } from "./route-catalog";
import { billingQuery, creditNumber, invoiceDate, invoiceNumber } from "./invoice-number";
import { defaultSheetTitle, displayRouteDate, exportDocumentNumber, missingRouteFields, nextRouteDate, routeAssignments, trailingInvoiceWeek } from "./route-export";
import { Icon } from "./eva-icon";
import { currentInvoiceWeek } from "./invoice-week";

type Document = { document: string; date: string; credit: boolean; remaining: string; invoiceId?: string };
type Result = { rows: Document[]; incomplete: boolean };
type InvoiceSearch = {
  invoices: (Omit<Document, "credit"> & { customer: string; credit?: boolean })[];
  pages?: number;
  complete?: boolean;
};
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
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const columns = ["Nombre", "Tipo", "Número", "Fecha del documento", "Monto $$ Invoices", "Monto $$ Créditos/Cobros",
  "Tipo de pago", "No. cheque", "Monto recibido", "Comentarios"];
const fields = {
  territory: "Territorio", date: "Fecha", route: "Ruta", driver: "Chofer", vehicle: "Vehículo",
  sellers: "Vendedor(es)", mileage: "Millage", fuel: "$$ Gasolina", extras: "$$ Extras",
};
const previewFields = ["route", "driver", "vehicle", "sellers", "mileage", "fuel", "extras"] as const;
const initialHeader = { date: "", route: "", driver: "", vehicle: "", sellers: "", mileage: "", fuel: "", extras: "" };
type RouteHeader = typeof initialHeader;
type SheetDraft = { id: string; name: string; header: RouteHeader; rows: RouteRow[] };
type SavedSheet = {
  id: string; name: string; at: string; format: "Guardada" | "Excel" | "Google Sheets";
  header: RouteHeader & { territory: string }; rows: RouteRow[]; url?: string;
};
type RouteBook = { activeId: string; drafts: SheetDraft[]; history: SavedSheet[]; next: number };
type RouteFolder = { id: string; name: string; sheets: SheetDraft[]; updated_at: string };
function newDraft(id: string, name: string): SheetDraft {
  return { id, name, header: { ...initialHeader, date: nextRouteDate() }, rows: [] };
}


async function readNetSuite(payload: object) {
  const reply = await requestNetSuite<ExtensionResult>(payload);
  if (!("rows" in reply || "invoices" in reply)) throw new Error("NetSuite no devolvió documentos.");
  return reply;
}

function key(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function sameDocument(a: RouteRow, b: RouteRow) {
  if (a.key === b.key) return true;
  if ((a.kind === "CREDIT") !== (b.kind === "CREDIT")) return false;
  if (a.invoiceId && b.invoiceId) return a.invoiceId === b.invoiceId;
  return a.document === b.document && (a.kind !== "CREDIT" || key(a.customer) === key(b.customer));
}

function amount(value: string) {
  const normalized = value.replace(/[$,\s]/g, "").replace(/^\((.*)\)$/, "-$1");
  return /^-?\d+(\.\d{1,2})?$/.test(normalized) ? Number(normalized) : NaN;
}

export function NetSuiteLive({ companyId, user, token, territory, active }: { companyId: string; user: string; token: string; territory?: string | null; active: boolean }) {
  const [query, setQuery] = useState("");
  const [customers, setCustomers] = useState<Choice[]>([]);
  const [activeCustomer, setActiveCustomer] = useState("");
  const [outsideRange, setOutsideRange] = useState(false);
  const recentCustomers = useRef(new Map<string, Choice>());
  const [matches, setMatches] = useState<RouteRow[]>([]);
  const { entries, reload, error: catalogError } = useRouteCatalog(companyId);
  const [period, setPeriod] = useState<Period>("week");
  const [documentType, setDocumentType] = useState("all");
  const [invoiceTerritory, setInvoiceTerritory] = useState(territory || "");
  const [sellerFilter, setSellerFilter] = useState("");
  const [routeFilter, setRouteFilter] = useState("");
  const [resultFrom, setResultFrom] = useState("");
  const [resultTo, setResultTo] = useState("");
  const unclassified = matches.filter((row) => !row.assignment?.location).length;
  const [territoryError, setTerritoryError] = useState("");
  const [didList, setDidList] = useState(false);
  const [rangeOpen, setRangeOpen] = useState(false);
  const lastSearch = useRef<Search | null>(null);
  const visibleMatches = matches.filter((row) =>
    (!invoiceTerritory || key(row.assignment?.location || "") === key(invoiceTerritory)) &&
    (documentType === "all" || row.kind === documentType) &&
    (!sellerFilter || key(row.assignment?.seller || "") === key(sellerFilter)) &&
    (!routeFilter || key(row.assignment?.route || "") === key(routeFilter)) &&
    (!resultFrom || row.date >= resultFrom) && (!resultTo || row.date <= resultTo));
  const resultSellers = [...new Set(matches.map((row) => row.assignment?.seller?.trim()).filter((v): v is string => Boolean(v)))].sort();
  const resultRoutes = [...new Set(matches.map((row) => row.assignment?.route?.trim()).filter((v): v is string => Boolean(v)))].sort();
  const [sheetName, setSheetName] = useState("");
  const [previewError, setPreviewError] = useState("");
  const preview = useRef<HTMLDialogElement>(null);
  const territories = catalogTerritories(entries);
  const invoiceTerritories = [...new Set([territory, ...territories, ...matches.map((row) => row.assignment?.location), invoiceTerritory]
    .filter((name): name is string => Boolean(name)))];
  const [range, setRange] = useState(trailingInvoiceWeek);
  const dragged = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState("");
  const storageKey = `eva:route-book:v1:${companyId}:${user}`;
  const [book, setBook] = useState<RouteBook>(() => ({
    activeId: "first", drafts: [newDraft("first", "Hoja 1")], history: [], next: 2,
  }));
  const [readyToPersist, setReadyToPersist] = useState(false);
  const [storageError, setStorageError] = useState("");
  const [savedSheet, setSavedSheet] = useState<SavedSheet>();
  const historyDialog = useRef<HTMLDialogElement>(null);
  const [folders, setFolders] = useState<RouteFolder[]>([]);
  const [activeFolder, setActiveFolder] = useState("");
  const [folderName, setFolderName] = useState("");
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderError, setFolderError] = useState("");

  useEffect(() => {
    let alive = true;
    void supabase!.from("billing_route_folders").select("id,name,sheets,updated_at")
      .eq("company_id", companyId).order("updated_at", { ascending: false })
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) setFolderError("No se pudieron cargar los grupos guardados. Aplica la nueva migración de facturación.");
        else setFolders((data ?? []) as RouteFolder[]);
      });
    return () => { alive = false; };
  }, [companyId]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const stored = JSON.parse(raw) as RouteBook;
        if (!Array.isArray(stored.drafts) || !Array.isArray(stored.history) ||
            !Number.isInteger(stored.next) || !stored.drafts.some((draft) => draft.id === stored.activeId)) {
          throw new Error("Libro inválido");
        }
        setBook(stored);
      }
      setReadyToPersist(true);
    } catch {
      setStorageError("No se pudieron recuperar las hojas guardadas en este navegador. Se conservará el registro existente.");
    }
  }, [storageKey]);

  useEffect(() => {
    if (!readyToPersist) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(book));
      setStorageError("");
    } catch {
      setStorageError("El navegador no pudo guardar las hojas. Mantén abierta esta página hasta exportarlas.");
    }
  }, [book, readyToPersist, storageKey]);

  const draft = book.drafts.find(({ id }) => id === book.activeId)!;
  const { rows, header } = draft;
  function updateDraft(update: (previous: SheetDraft) => SheetDraft) {
    setBook((previous) => ({ ...previous, drafts: previous.drafts.map((item) => item.id === draft.id ? update(item) : item) }));
  }
  function setRows(update: RouteRow[] | ((previous: RouteRow[]) => RouteRow[])) {
    updateDraft((previous) => ({ ...previous, rows: typeof update === "function" ? update(previous.rows) : update }));
  }
  function setHeader(update: RouteHeader) {
    updateDraft((previous) => ({ ...previous, header: update }));
  }
  function addDraft() {
    const id = crypto.randomUUID();
    setBook((previous) => ({
      ...previous, activeId: id, next: previous.next + 1,
      drafts: [...previous.drafts, newDraft(id, `Hoja ${previous.next}`)],
    }));
  }
  function deleteDraft(id: string) {
    setBook((previous) => {
      const drafts = previous.drafts.filter((item) => item.id !== id);
      if (!drafts.length) {
        const replacementId = crypto.randomUUID();
        const replacement = newDraft(replacementId, `Hoja ${previous.next}`);
        return { ...previous, drafts: [replacement], activeId: replacementId, next: previous.next + 1 };
      }
      return { ...previous, drafts, activeId: previous.activeId === id ? drafts[0].id : previous.activeId };
    });
  }

  async function createFolder() {
    const name = folderName.trim();
    if (!name || folderBusy) return;
    setFolderBusy(true); setFolderError("");
    try {
      const { data, error } = await supabase!.from("billing_route_folders")
        .insert({ company_id: companyId, name, sheets: [] }).select("id,name,sheets,updated_at").single();
      if (error || !data) throw error ?? new Error("No se pudo crear el grupo.");
      setFolders((previous) => [data as RouteFolder, ...previous]);
      setActiveFolder(data.id); setFolderName("");
    } catch (reason) { setFolderError(message(reason)); }
    finally { setFolderBusy(false); }
  }

  async function saveSheetToFolder() {
    const folder = folders.find((item) => item.id === activeFolder);
    if (!folder || folderBusy) return;
    setFolderBusy(true); setFolderError("");
    try {
      const sheets = [...folder.sheets.filter((item) => item.id !== draft.id), draft];
      const { data, error } = await supabase!.from("billing_route_folders")
        .update({ sheets, updated_at: new Date().toISOString() }).eq("id", folder.id).eq("company_id", companyId)
        .select("id,name,sheets,updated_at").single();
      if (error || !data) throw error ?? new Error("No se pudo guardar la hoja en el grupo.");
      setFolders((previous) => previous.map((item) => item.id === folder.id ? data as RouteFolder : item));
      setNotice(`Hoja “${draft.name}” guardada en ${folder.name}.`);
    } catch (reason) { setFolderError(message(reason)); }
    finally { setFolderBusy(false); }
  }

  function openFolder(folder: RouteFolder) {
    if (!folder.sheets.length) { setFolderError("Este grupo todavía no contiene hojas."); return; }
    setBook((previous) => ({ ...previous, drafts: folder.sheets, activeId: folder.sheets[0].id,
      next: Math.max(previous.next, folder.sheets.length + 1) }));
    setActiveFolder(folder.id); setFolderError("");
  }

  async function deleteFolder(folder: RouteFolder) {
    if (!window.confirm(`¿Eliminar el grupo “${folder.name}”? Las hojas guardadas en el grupo no se borrarán de la sesión actual.`)) return;
    const { error } = await supabase!.from("billing_route_folders").delete().eq("id", folder.id).eq("company_id", companyId);
    if (error) setFolderError(message(error));
    else { setFolders((previous) => previous.filter((item) => item.id !== folder.id)); if (activeFolder === folder.id) setActiveFolder(""); }
  }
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

  function refreshRecent() {
    setQuery(""); setCustomers([]); setActiveCustomer(""); setPeriod("week"); setRangeOpen(false);
    void search(undefined, "week", "");
  }

  const loadRecent = useEffectEvent(refreshRecent);
  const loadedOnEntry = useRef(false);
  useEffect(() => {
    if (!active) {
      loadedOnEntry.current = false;
    } else if (!busy && !loadedOnEntry.current) {
      loadedOnEntry.current = true;
      loadRecent();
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
      const rawReference = input.trim().split("/")[0].trim();
      const creditOnly = invoice?.startsWith("CM");
      const bareNumber = Boolean(invoice && /^\d+$/.test(rawReference));
      const matchesReference = (reference: string, credit?: boolean, filter = invoice) =>
        !filter || (credit ? (creditOnly || bareNumber) && creditNumber(reference) === filter.replace(/^INV/, "CM")
          : !creditOnly && invoiceNumber(reference) === filter);
      const limited = searchPeriod !== "all";
      const listing = !selected && !invoice && !customer;
      const next = new Map<string, RouteRow>();
      let incomplete = false;
      let excludedByDate = 0;
      let reportPages = 0;

      function collect(record: Document, customer: string, assignment?: RouteRow["assignment"]) {
        const balance = amount(record.remaining);
        const unreadable = !Number.isFinite(balance);
        const noBalance = !unreadable && (record.credit ? balance === 0 : balance <= 0);
        if (!listing && !record.credit && (unreadable || noBalance)) {
          incomplete ||= unreadable;
          return;
        }
        const date = invoiceDate(record.date);
        if (limited && (!date || date < searchRange.from || date > searchRange.to)) {
          excludedByDate++;
          return;
        }
        const document = record.credit ? creditNumber(record.document) : invoiceNumber(record.document);
        const rowKey = `${key(customer)}:${record.credit}:${document.toUpperCase()}`;
        next.set(rowKey, {
          key: rowKey, customer, date, assignment, document,
          invoiceId: record.invoiceId || next.get(rowKey)?.invoiceId, kind: record.credit ? "CREDIT" : "INVOICE",
          amount: unreadable ? 0 : record.credit ? -Math.abs(balance) : balance,
          unavailable: unreadable ? "Saldo no disponible" : noBalance ? "Sin saldo" : undefined, payment: "", check: "", received: "", comments: "",
        });
      }

      async function readReport(dates: DateRange, customerId?: string, reference?: string, creditsOnly = false) {
        const request = { type: "eva-read-cad-invoices-range", ...dates, customerId };
        const attempts = await Promise.allSettled([
          ...(!creditsOnly && !creditOnly ? [readNetSuite({ ...request, documentNumber: reference })] : []),
          ...(creditsOnly || !reference || creditOnly || bareNumber ? [
            readNetSuite({ ...request, credit: true, documentNumber: reference?.replace(/^INV/, "CM") }),
          ] : []),
        ]);
        const successful = attempts.flatMap((attempt) => attempt.status === "fulfilled" && "invoices" in attempt.value
          ? [attempt.value] : []);
        if (!successful.length) {
          const failed = attempts.find((attempt) => attempt.status === "rejected");
          throw failed?.reason ?? new Error("NetSuite no devolvió el reporte 2866.");
        }
        if (successful.length < attempts.length || successful.some((result) => result.complete === false)) incomplete = true;
        reportPages += successful.reduce((total, result) => total + (result.pages || 1), 0);
        return successful.flatMap((result) => result.invoices);
      }

      async function applicable(customer: Choice, invoiceFilter?: string) {
        const dates = limited ? searchRange : { from: "2000-01-01", to: "2099-12-31" };
        if (!invoiceFilter || creditOnly || bareNumber) {
          try {
            const credits = await readReport(dates, customer.id, invoiceFilter, true);
            for (const record of credits) {
              if (customer.aliases.includes(key(record.customer)) && matchesReference(record.document, record.credit)) {
                collect({ ...record, credit: record.credit === true }, customer.name, customer.assignment);
              }
            }
          } catch (reason) {
            if (creditOnly) throw reason;
            incomplete = true;
          }
        }
        if (creditOnly) return;
        let paymentRead = false;
        try {
          const result = await readNetSuite({ type: "eva-read-applicable", customerId: customer.id });
          if (!("rows" in result)) throw new Error("No se recibieron los documentos aplicables.");
          paymentRead = true;
          incomplete ||= result.incomplete;
          const before = next.size;
          const excludedBefore = excludedByDate;
          for (const record of result.rows) {
            if (matchesReference(record.document, record.credit)) {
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
          customer.aliases.includes(key(record.customer)) && matchesReference(record.document, record.credit));
        const before = next.size;
        const excludedBefore = excludedByDate;
        for (const record of verified) collect({ ...record, credit: record.credit === true }, customer.name, customer.assignment);
        if (next.size === before && excludedByDate === excludedBefore &&
            ![...next.values()].some((row) => row.customer === customer.name)) {
          const detail = paymentRead ? "La pantalla de cobro no devolvió documentos con saldo verificable." :
            "EVA no pudo leer la pantalla de cobro.";
          throw new Error(`${detail} El reporte 2866 tampoco confirmó facturas para esta búsqueda.`);
        }
        incomplete = true;
      }

      if (listing) {
        if (!limited) throw new Error("Selecciona un rango de fechas o escribe un cliente o número de factura.");
        const documents = await readReport(searchRange);
        const names = [...new Set(documents.map(({ customer }) => customer))];
        const assignments = new Map<string, Assignment>();
        if (names.length) {
          const result = await supabase!.rpc("invoice_customer_assignments", {
            target_company: companyId, customer_names: names,
          });
          if (result.error) setTerritoryError(
            result.error.code === "PGRST202" || result.error.code === "42883"
              ? "Falta instalar la función de territorios en Supabase. Aplica la migración 20261201060000."
              : "No se pudo verificar el territorio de los documentos recibidos.",
          );
          else for (const item of result.data as CustomerAssignment[]) {
            assignments.set(item.customer_name, {
              location: item.customer_location || "", route: item.route || "", seller: item.seller || "",
            });
          }
        }
        for (const record of documents) collect({ ...record, credit: record.credit === true }, record.customer, assignments.get(record.customer));
      } else if (selected) {
        await applicable(selected, invoice || undefined);
      } else if (invoice && !customer) {
        let searchFailure: unknown;
        try {
          const documents = await readReport(limited ? searchRange : { from: "2000-01-01", to: "2099-12-31" }, undefined, invoice);
          const exact = documents.filter((record) => matchesReference(record.document, record.credit));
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
              if (!record.credit && !Number.isFinite(amount(record.remaining)) && matches.length === 1 && assignment) {
                try {
                  await applicable({ id: matches[0].internal_id, name: record.customer,
                    aliases: [key(record.customer)], assignment }, invoice || undefined);
                  continue;
                } catch {
                  incomplete = true;
                }
              }
              collect({ ...record, credit: record.credit === true }, record.customer, assignment);
            }
          }
          await addExact(exact);
          if (!exact.length && limited) {
            const first = Date.parse(searchRange.from);
            const days = Math.round((Date.parse(searchRange.to) - first) / 86400000) + 1;
            if (days >= 1 && days <= 8) {
              const fallback = await Promise.allSettled(Array.from({ length: days }, (_, index) => {
                const date = new Date(first + index * 86400000).toISOString().slice(0, 10);
                return readReport({ from: date, to: date });
              }));
              incomplete ||= fallback.some((attempt) => attempt.status === "rejected");
              const found = fallback.flatMap((attempt) => attempt.status === "fulfilled"
                ? attempt.value.filter((record) => matchesReference(record.document, record.credit)) : []);
              await addExact(found);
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
      setMatches([...next.values()].sort((a, b) => b.date.localeCompare(a.date)));
      setOutsideRange(!listing && excludedByDate > 0);
      if (listing) {
        const dates = searchRange.from === searchRange.to ? displayRouteDate(searchRange.to)
          : `${displayRouteDate(searchRange.from)} a ${displayRouteDate(searchRange.to)}`;
        const pageSummary = reportPages ? ` ${reportPages} páginas de NetSuite procesadas.` : "";
        setNotice(`${dates}.${pageSummary}${incomplete ? " Una de las consultas de NetSuite falló; los resultados son parciales." : ""}`);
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
    setRows((previous) => previous.some((item) => sameDocument(item, row)) ? previous : [...previous, row]);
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

  function saveSheet(format: SavedSheet["format"], snapshot = routeHeader, name = draft.name, url?: string) {
    const item = { id: crypto.randomUUID(), name, at: new Date().toISOString(), format, header: snapshot, rows, url };
    setBook((previous) => ({ ...previous, history: [item, ...previous.history] }));
  }

  async function publishGoogle() {
    if (exporting || missingGoogleFields.length || !sheetName.trim()) return;
    const sheetTab = window.open("about:blank", "_blank");
    if (sheetTab) sheetTab.opener = null;
    setExporting(true); setPreviewError("");
    try {
      const response = await fetch("/api/route-sheet/google", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload(googleHeader)),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "No se pudo crear la pestaña.");
      saveSheet("Google Sheets", googleHeader, result.title || sheetName, result.url);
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
      saveSheet("Excel");
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(message(reason));
    } finally {
      setExporting(false);
    }
  }

  return <div className="catalog-block">
    <form className="row billing-search" onSubmit={(event) => void consult(event)}>
      <label className="billing-query">Cliente o factura<input maxLength={160} value={query} placeholder="Ej. HAMPTON, INV369059 o CM123"
        onChange={(event) => { setQuery(event.target.value); setCustomers([]); setActiveCustomer(""); }} disabled={busy} /></label>
      <label>Tipo<select value={documentType} onChange={(event) => setDocumentType(event.target.value)}>
        <option value="all">Facturas y créditos</option><option value="INVOICE">Facturas</option><option value="CREDIT">Créditos</option>
      </select></label>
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
      {didList && !(invoiceTerritory && territoryError) && <>{visibleMatches.length} {visibleMatches.length === 1 ? "documento" : "documentos"}{invoiceTerritory && " en el territorio seleccionado"}. </>}
      {notice}
      {didList && invoiceTerritory && unclassified > 0 && !territoryError &&
        ` ${unclassified} sin territorio confirmado. Disponibles en Todos los territorios.`}
    </p>}
    {invoiceTerritory && territoryError && <div role="alert" className="row">
      <span>{territoryError}</span>
      <button type="button" className="secondary" onClick={() => setInvoiceTerritory("")}>Ver todos los territorios</button>
    </div>}
    {error && <p role="alert">{error}</p>}
    {error && activeCustomer && <p><a target="_blank" rel="noopener noreferrer"
      href={`https://5616726.app.netsuite.com/app/accounting/transactions/custpymt.nl?entity=${encodeURIComponent(activeCustomer)}`}>
      Ver facturas aplicables del cliente en NetSuite
    </a></p>}
    {outsideRange && <button type="button" className="secondary" disabled={busy} onClick={() => {
      setPeriod("all");
      void search(customers.find(({ id }) => id === activeCustomer), "all");
    }}>Ver todas las pendientes</button>}
    {matches.length > 0 && <section className="billing-result-filters" aria-label="Filtros de resultados cargados">
      <div className="billing-filter-heading"><strong>Filtrar resultados cargados</strong>
        <button type="button" className="link" onClick={() => { setSellerFilter(""); setRouteFilter(""); setResultFrom(""); setResultTo(""); }}>Limpiar filtros</button>
      </div>
      <label>Vendedor<select value={sellerFilter} onChange={(event) => setSellerFilter(event.target.value)}>
        <option value="">Todos los vendedores</option>{resultSellers.map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <label>Ruta<select value={routeFilter} onChange={(event) => setRouteFilter(event.target.value)}>
        <option value="">Todas las rutas</option>{resultRoutes.map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <label>Desde<input type="date" value={resultFrom} max={resultTo || undefined} onChange={(event) => setResultFrom(event.target.value)} /></label>
      <label>Hasta<input type="date" value={resultTo} min={resultFrom || undefined} onChange={(event) => setResultTo(event.target.value)} /></label>
      <span className="muted">Mostrando {visibleMatches.length} de {matches.length}</span>
    </section>}
    {visibleMatches.length > 0 && <div className="table-scroll">
      <table aria-label="Coincidencias de NetSuite">
        <thead><tr><th>Cliente</th><th>Documento</th><th>Fecha del documento</th><th>Saldo</th><th>Ruta</th><th>Vendedor</th><th>Acción</th></tr></thead>
        <tbody>{visibleMatches.map((row) => {
          const added = rows.some((entry) => sameDocument(entry, row));
          return <tr key={row.key}>
            <td>{row.customer}</td><td>{row.invoiceId && /^[1-9]\d{0,17}$/.test(row.invoiceId)
              ? <a href={`https://5616726.app.netsuite.com/app/accounting/transactions/${row.kind === "CREDIT" ? "custcred" : "custinvc"}.nl?id=${row.invoiceId}`}
                  target="_blank" rel="noopener noreferrer">{row.document}</a>
              : row.document}</td><td>{displayRouteDate(row.date)}</td><td>{row.unavailable === "Saldo no disponible" ? "—" : money.format(row.amount)}</td>
            <td>{row.assignment?.route.trim() || "—"}</td>
            <td title={row.assignment?.seller}>{row.assignment?.seller.trim().split(/\s+/)[0] || "—"}</td>
            <td>{row.unavailable || <button type="button" className="secondary" disabled={added || exporting}
              aria-label={added ? "Agregada" : "Agregar a la hoja de ruta"} title={added ? "Agregada" : "Agregar a la hoja de ruta"}
              onClick={() => addToRoute(row)}><Icon name={added ? "done" : "plus"} /></button>}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
    <div className="catalog-block">
      <div className="route-workspace">
        <section className="route-workspace-main">
          <div className="route-book-tabs" role="group" aria-label="Hojas de ruta abiertas">
            {book.drafts.map((item) => <div className="route-tab" key={item.id}>
              <button type="button" className="secondary" aria-pressed={item.id === draft.id} disabled={exporting}
                onClick={() => setBook((previous) => ({ ...previous, activeId: item.id }))}>
                {item.name} · {item.rows.length}
              </button>
              <button type="button" className="secondary route-tab-delete" aria-label={`Eliminar ${item.name}`}
                title={`Eliminar ${item.name}`} disabled={exporting}
                onClick={() => deleteDraft(item.id)}><Icon name="close" /></button>
            </div>)}
            <button type="button" className="secondary icon-button" title="Nueva hoja de ruta"
              aria-label="Nueva hoja de ruta" disabled={exporting} onClick={addDraft}><Icon name="plus" /></button>
          </div>
        </section>
        <aside className="route-sidebar" aria-label="Grupos e historial">
          <h4>Grupos guardados</h4>
          <form className="folder-create" onSubmit={(event) => { event.preventDefault(); void createFolder(); }}>
            <input aria-label="Nombre del grupo" placeholder="Nombre del grupo" maxLength={80} value={folderName}
              onChange={(event) => setFolderName(event.target.value)} />
            <button className="secondary" disabled={folderBusy || !folderName.trim()}><Icon name="plus" />Crear</button>
          </form>
          <label>Guardar hoja en grupo<select value={activeFolder} onChange={(event) => setActiveFolder(event.target.value)}>
            <option value="">Seleccionar grupo</option>
            {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
          </select></label>
          <button className="secondary" type="button" onClick={() => void saveSheetToFolder()} disabled={!activeFolder || folderBusy || exporting}>
            <Icon name="save" />Guardar hoja actual
          </button>
          {folders.map((folder) => <div className="folder-item" key={folder.id}>
            <button className="link" type="button" onClick={() => openFolder(folder)}><Icon name="folder" /> {folder.name} ({folder.sheets.length})</button>
            <button className="link" type="button" aria-label={`Eliminar grupo ${folder.name}`} onClick={() => void deleteFolder(folder)}><Icon name="trash" /></button>
          </div>)}
          <details className="route-history-details">
            <summary>Historial de exportaciones ({book.history.length})</summary>
            {!book.history.length && <p className="muted">Aún no hay hojas guardadas ni exportadas.</p>}
            <ul>{book.history.map((item) => <li key={item.id}>
              <button className="link" type="button" disabled={exporting}
                onClick={() => { setSavedSheet(item); historyDialog.current?.showModal(); }}>{item.name}</button>
              <small>{item.format} · {new Date(item.at).toLocaleString("es")}</small>
            </li>)}</ul>
          </details>
          {folderError && <p role="alert">{folderError}</p>}
        </aside>
      </div>
      {storageError && <p role="alert">{storageError}</p>}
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
          <button type="button" className="secondary" onClick={() => saveSheet("Guardada")} disabled={exporting}>Guardar en historial</button>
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
    <dialog ref={historyDialog} className="customer-dialog route-preview" aria-labelledby="route-history-title">
      {savedSheet && <>
        <div className="dialog-title">
          <h2 id="route-history-title">{savedSheet.name}</h2>
          <button type="button" className="secondary" onClick={() => historyDialog.current?.close()}>Cerrar</button>
        </div>
        {savedSheet.url && <a href={savedSheet.url} target="_blank" rel="noopener noreferrer">Abrir en Google Sheets</a>}
        <dl className="customer-fields">{Object.entries(savedSheet.header).map(([field, value]) =>
          <div key={field}><dt>{fields[field as keyof typeof fields]}</dt>
            <dd>{field === "date" ? displayRouteDate(value) : value || "—"}</dd></div>)}</dl>
        <div className="table-scroll"><table className="route-sheet-table">
          <thead><tr>{columns.map((column) => <th scope="col" key={column}>{column}</th>)}</tr></thead>
          <tbody>{savedSheet.rows.map((item) => <tr key={item.key}>
            <td>{item.customer}</td><td>{item.kind}</td><td>{item.document}</td><td>{displayRouteDate(item.date)}</td>
            <td>{item.kind === "INVOICE" ? money.format(item.amount) : ""}</td>
            <td>{item.kind !== "INVOICE" ? money.format(item.amount) : ""}</td>
            <td>{item.payment}</td><td>{item.check}</td><td>{item.received}</td><td>{item.comments}</td>
          </tr>)}</tbody>
        </table></div>
      </>}
    </dialog>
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

