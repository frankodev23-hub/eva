"use client";

import { usePortalText } from "./account-menu";
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { message, supabase } from "./client";
import { requestNetSuite } from "./netsuite-bridge";
import { CatalogAddDialog, catalogTerritories, useRouteCatalog } from "./route-catalog";
import { billingQuery, creditNumber, invoiceDate, invoiceNumber } from "./invoice-number";
import { defaultSheetTitle, displayRouteDate, exportDocumentNumber, missingRouteFields, nextRouteDate, sheetDateSerial, routeAssignments, trailingInvoiceWeek } from "./route-export";
import { Icon } from "./eva-icon";
import { currentInvoiceWeek } from "./invoice-week";
import { compareRouteZones, routeZoneKey } from "./route-zone";

type Document = { document: string; date: string; credit: boolean; remaining: string; comments?: string; invoiceId?: string };
type Result = { rows: Document[]; incomplete: boolean };
type InvoiceSearch = {
  invoices: (Omit<Document, "credit"> & { customer: string; credit?: boolean })[];
  pages?: number;
  complete?: boolean;
};
type ExtensionResult = Result | InvoiceSearch;
type Period = "today" | "week" | "current-week" | "range" | "all";
type RouteOrder = "name-asc" | "name-desc" | "price-asc" | "price-desc" |
  "amount-asc" | "amount-desc" | "zone-asc" | "zone-desc";
const routeCollator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
type Kind = "INVOICE" | "CREDIT" | "COBRO";
type RouteRow = {
  key: string; customer: string; date: string; assignment?: Assignment; document: string; kind: Kind;
  addedBy?: string; invoiceId?: string; amount: number; unavailable?: "Sin saldo" | "Saldo no disponible"; payment: string; check: string; received: string; comments: string;
};
type Customer = { internal_id: string; fields: Record<string, string | null> };
type Assignment = { route: string; seller: string; location: string };
type Choice = { id: string; name: string; aliases: string[]; assignment: Assignment };
type DateRange = { from: string; to: string };
type Search = { selected?: Choice; period: Period; input: string; dates: DateRange };
type CustomerAssignment = { customer_name: string; customer_location: string | null; route: string | null; seller: string | null };
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const columns = ["Nombre", "Tipo", "Número", "Fecha del documento", "Monto $$ Invoices", "Monto $$ Créditos/Cobros",
  "Comentarios"];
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
type RouteDay = { activeId: string; drafts: SheetDraft[]; next: number; revision?: string; dirty?: boolean };
type RouteBook = { date: string; days: Record<string, RouteDay>; history: SavedSheet[] };
type RouteFolder = { id: string; name: string; route_date: string | null; sheets: SheetDraft[]; updated_at: string };
function newDraft(id: string, name: string, date: string): SheetDraft {
  return { id, name, header: { ...initialHeader, date }, rows: [] };
}
function newDay(date: string): RouteDay {
  const id = date + ":first";
  return { activeId: id, drafts: [newDraft(id, "Hoja 1", date)], next: 2 };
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
  const t = usePortalText();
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
  const [advancedSearch, setAdvancedSearch] = useState(false);
  const rangeOpen = advancedSearch && period === "range" && !query.trim();
  const invoiceCustomers = useRef(new Map<string, Choice>());
  const lastSearch = useRef<Search | null>(null);
  const filteredMatches = matches.filter((row) =>
    (!invoiceTerritory || key(row.assignment?.location || "") === key(invoiceTerritory)) &&
    (documentType === "all" || row.kind === documentType) &&
    (!sellerFilter || key(row.assignment?.seller || "") === key(sellerFilter)) &&
    (!routeFilter || key(row.assignment?.route || "") === key(routeFilter)) &&
    (!resultFrom || row.date >= resultFrom) && (!resultTo || row.date <= resultTo));
  const resultSellers = [...new Set(matches.map((row) => row.assignment?.seller?.trim()).filter((v): v is string => Boolean(v)))].sort();
  const resultRoutes = [...new Set(matches.map((row) => row.assignment?.route?.trim()).filter((v): v is string => Boolean(v)))].sort();
  const [zoneMaps, setZoneMaps] = useState<Record<string, ReadonlyMap<string, string>>>({});
  const [routeOrder, setRouteOrder] = useState<RouteOrder>("zone-asc");
  const [sorting, setSorting] = useState(false);
  const [sortMessage, setSortMessage] = useState("");
  const [sortLocation, setSortLocation] = useState("");
  const zipStorageKey = `eva:route-zip:v1:${companyId}:${user}`;
  const [zipByLocation, setZipByLocation] = useState<Record<string, string>>({});
  const [zipInput, setZipInput] = useState("");
  const [zipError, setZipError] = useState("");
  const zipDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(zipStorageKey) || "{}");
      setZipByLocation(Object.fromEntries(Object.entries(saved).filter(([, value]) =>
        typeof value === "string" && /^\d{5}$/.test(value))) as Record<string, string>);
    } catch { setZipByLocation({}); }
  }, [zipStorageKey]);
  const [sortError, setSortError] = useState("");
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
  const [book, setBook] = useState<RouteBook>(() => {
    const date = nextRouteDate();
    return { date, days: {}, history: [] };
  });
  const [readyToPersist, setReadyToPersist] = useState(false);
  const [storageError, setStorageError] = useState("");
  const [savedSheet, setSavedSheet] = useState<SavedSheet>();
  const historyDialog = useRef<HTMLDialogElement>(null);
  const [folders, setFolders] = useState<RouteFolder[]>([]);
  const [folderReload, setFolderReload] = useState(0);
  const [foldersLoaded, setFoldersLoaded] = useState(false);
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderError, setFolderError] = useState("");

  useEffect(() => {
    let alive = true;
    void supabase!.from("billing_route_folders").select("id,name,route_date,sheets,updated_at")
      .eq("company_id", companyId).order("updated_at", { ascending: false })
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) setFolderError("No se pudieron cargar los grupos guardados. Aplica la nueva migración de facturación.");
        else { setFolders((data ?? []) as RouteFolder[]); setFoldersLoaded(true); }
      });
    return () => { alive = false; };
  }, [companyId, folderReload]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const stored = JSON.parse(raw) as RouteBook & Partial<RouteDay>;
        if (!Array.isArray(stored.history)) throw new Error("Libro inválido");
        if (stored.days && sheetDateSerial(stored.date) !== null) setBook({ ...stored, date: nextRouteDate() });
        else if (Array.isArray(stored.drafts)) {
          const drafts = stored.drafts;
          setBook((previous) => {
            const days: RouteBook["days"] = {};
            for (const item of drafts) {
              const date = sheetDateSerial(item.header.date) !== null ? item.header.date : previous.date;
              const group = days[date] ??= { activeId: item.id, drafts: [], next: stored.next ?? 2 };
              group.drafts.push({ ...item, header: { ...item.header, date } });
              if (item.id === stored.activeId) group.activeId = item.id;
            }
            return { ...previous, days, history: stored.history };
          });
        } else throw new Error("Libro inválido");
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

  const savedDay = folders.find((item) => item.route_date === book.date);
  const day = book.days[book.date] ?? (savedDay?.sheets.length ? {
    activeId: savedDay.sheets[0].id, next: savedDay.sheets.length + 1,
    drafts: savedDay.sheets, revision: savedDay.updated_at,
  } : { ...newDay(book.date), revision: savedDay?.updated_at });
  const draft = day.drafts.find(({ id }) => id === day.activeId) ?? day.drafts[0];
  const { rows, header } = draft;
  const routeLocations = [...new Set([...invoiceTerritories, ...rows.flatMap((row) =>
    row.assignment?.location ? [row.assignment.location] : [])])];
  const selectedLocation = sortLocation || territory || routeLocations[0] || "";
  const referenceZip = zipByLocation[key(selectedLocation)] ?? "";

  function saveReferenceZip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const zip = zipInput.trim();
    if (!selectedLocation || !/^\d{5}$/.test(zip)) return;
    const next = { ...zipByLocation, [key(selectedLocation)]: zip };
    try {
      localStorage.setItem(zipStorageKey, JSON.stringify(next));
      setZipByLocation(next);
      zipDialog.current?.close();
    } catch { setZipError("El navegador no pudo guardar el código ZIP."); }
  }

  const selectedMonth = book.date.slice(0, 7);
  const monthLabel = (month: string) => new Intl.DateTimeFormat("es", {
    month: "long", year: "numeric", timeZone: "UTC",
  }).format(new Date(month + "-01T00:00:00Z"));
  const savedDates = [...new Set([book.date, ...Object.keys(book.days), ...folders.flatMap((item) => item.route_date || [])])].sort().reverse();
  const months = [...new Set(savedDates.map((date) => date.slice(0, 7)))];
  const [archiveMonth, setArchiveMonth] = useState("");
  const assignedRows = [
    ...Object.values(book.days).flatMap((group) => group.drafts.flatMap((item) => item.rows)),
    ...folders.filter((folder) => !folder.route_date || !book.days[folder.route_date])
      .flatMap((folder) => folder.sheets.flatMap((item) => item.rows)),
    ...book.history.flatMap((item) => item.rows),
  ];

  function updateDay(update: (previous: RouteDay) => RouteDay) {
    setBook((previous) => ({ ...previous,
      days: { ...previous.days, [book.date]: { ...update(previous.days[book.date] ?? day), dirty: true } },
    }));
  }
  function updateDraft(update: (previous: SheetDraft) => SheetDraft) {
    updateDay((previous) => ({ ...previous, drafts: previous.drafts.map((item) => item.id === draft.id ? update(item) : item) }));
  }
  function setRows(update: RouteRow[] | ((previous: RouteRow[]) => RouteRow[])) {
    updateDraft((previous) => ({ ...previous, rows: typeof update === "function" ? update(previous.rows) : update }));
  }
  function setHeader(update: RouteHeader) {
    updateDraft((previous) => ({ ...previous, header: update }));
  }
  function addDraft() {
    const id = crypto.randomUUID();
    updateDay((previous) => ({
      ...previous, activeId: id, next: previous.next + 1,
      drafts: [...previous.drafts, newDraft(id, `Hoja ${previous.next}`, book.date)],
    }));
  }
  function deleteDraft(id: string) {
    if (day.drafts.find((item) => item.id === id)?.rows.length && !window.confirm("¿Eliminar esta hoja de ruta?")) return;
    updateDay((previous) => {
      const drafts = previous.drafts.filter((item) => item.id !== id);
      if (!drafts.length) return { ...newDay(book.date), revision: previous.revision };
      return { ...previous, drafts, activeId: previous.activeId === id ? drafts[0].id : previous.activeId };
    });
  }

  useEffect(() => {
    if (!readyToPersist || !foldersLoaded || folderBusy || folderError) return;
    const pending = Object.entries(book.days).find(([, item]) => item.dirty);
    if (!pending) return;
    const [date, snapshot] = pending;
    const timer = window.setTimeout(async () => {
      setFolderBusy(true);
      try {
        const table = supabase!.from("billing_route_folders");
        const write = snapshot.revision
          ? table.update({ sheets: snapshot.drafts, updated_at: new Date().toISOString() })
            .eq("company_id", companyId).eq("route_date", date).eq("updated_at", snapshot.revision)
          : table.insert({ company_id: companyId, name: date, route_date: date, sheets: snapshot.drafts });
        const { data, error } = await write.select("id,name,route_date,sheets,updated_at").maybeSingle();
        if (error && error.code !== "23505") throw error;
        if (!data) throw new Error("Otra sesión cambió este día. El borrador local sigue disponible.");
        const saved = data as RouteFolder;
        setFolders((previous) => [saved, ...previous.filter((item) => item.id !== saved.id)]);
        setBook((previous) => {
          const current = previous.days[date];
          if (!current) return previous;
          return { ...previous, days: { ...previous.days, [date]: {
            ...current, revision: saved.updated_at, dirty: current.drafts !== snapshot.drafts,
          } } };
        });
      } catch (reason) {
        setFolderError(message(reason) || "No se pudo sincronizar. El borrador sigue en este navegador.");
      } finally {
        setFolderBusy(false);
      }
    }, 650);
    return () => window.clearTimeout(timer);
  }, [book.days, companyId, folderBusy, folderError, foldersLoaded, readyToPersist]);

  function recoverFolder(folder: RouteFolder) {
    setBook((previous) => {
      const days = { ...previous.days };
      for (const item of folder.sheets) {
        const date = sheetDateSerial(item.header.date) !== null ? item.header.date : previous.date;
        const group = days[date] ?? { ...newDay(date), revision: folders.find((entry) => entry.route_date === date)?.updated_at };
        if (!days[date]) {
          const saved = folders.find((entry) => entry.route_date === date);
          if (saved?.sheets.length) { group.drafts = saved.sheets; group.activeId = saved.sheets[0].id; }
          else group.drafts = [];
        }
        const id = folder.id + ":" + item.id;
        if (group.drafts.some((entry) => entry.id === id)) continue;
        const recovered = { ...item, id, header: { ...item.header, date } };
        days[date] = { ...group, dirty: true, activeId: id, drafts: [...group.drafts, recovered], next: group.next + 1 };
      }
      const date = folder.sheets[0]?.header.date;
      return { ...previous, days, date: date && sheetDateSerial(date) !== null ? date : previous.date };
    });
  }

  const [googleHeader, setGoogleHeader] = useState({ ...initialHeader, territory: "" });
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function consult(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!query.trim() && rangeOpen && (!range.from || !range.to || range.from > range.to)) {
      setError("Selecciona un rango de fechas válido.");
      return;
    }
    const selected = customers.find(({ id }) => id === activeCustomer);
    await search(selected, advancedSearch ? period : "today");
  }

  function refreshToday() {
    setAdvancedSearch(false);
    setQuery(""); setCustomers([]); setActiveCustomer(""); setPeriod("today");
    void search(undefined, "today", "");
  }

  const loadRecent = useEffectEvent(refreshToday);
  const loadedOnEntry = useRef(false);
  useEffect(() => {
    if (!active) {
      loadedOnEntry.current = false;
    } else if (!busy && !loadedOnEntry.current) {
      loadedOnEntry.current = true;
      loadRecent();
    }
  }, [active, busy]);

  const reloadCurrentSearch = useEffectEvent(() => {
    const previous = lastSearch.current;
    if (active && !busy && previous) void search(previous.selected, previous.period, previous.input, previous.dates);
  });

  useEffect(() => {
    function onSync(event: Event) {
      if ((event as CustomEvent<string>).detail === companyId) reloadCurrentSearch();
    }
    window.addEventListener("eva-sync-complete", onSync);
    return () => window.removeEventListener("eva-sync-complete", onSync);
  }, [companyId]);

  async function search(selected?: Choice, searchPeriod = period, input = query, previousDates?: DateRange) {
    const recent = trailingInvoiceWeek();
    const searchRange = previousDates ?? (searchPeriod === "today" ? { from: recent.to, to: recent.to }
      : searchPeriod === "week" ? recent : searchPeriod === "current-week" ? currentInvoiceWeek() : range);
    lastSearch.current = { selected, period: searchPeriod, input, dates: searchRange };
    setBusy(true); setError(""); setTerritoryError(""); setDidList(false); setNotice(""); setMatches([]); setOutsideRange(false);
    if (selected) setActiveCustomer(selected.id);
    if (input.trim() || selected) {
      setResultFrom(""); setResultTo(""); setRouteFilter(""); setSellerFilter("");
      setInvoiceTerritory(""); setDocumentType("all");
    }
    try {
      const { invoice, customer } = billingQuery(input);
      const term = key(customer);
      const rawReference = input.trim().split("/")[0].trim();
      const creditOnly = invoice?.startsWith("CM");
      const bareNumber = Boolean(invoice && /^\d+$/.test(rawReference));
      const matchesReference = (reference: string, credit?: boolean, filter = invoice) =>
        !filter || (credit ? (creditOnly || bareNumber) && creditNumber(reference) === filter.replace(/^INV/, "CM")
          : !creditOnly && invoiceNumber(reference) === filter);
      const listing = !selected && !invoice && !customer;
      const limited = listing && searchPeriod !== "all";
      const monthStart = new Date(recent.to + "T00:00:00Z");
      const currentDay = monthStart.getUTCDate();
      monthStart.setUTCDate(1);
      monthStart.setUTCMonth(monthStart.getUTCMonth() - 1);
      const lastDay = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)).getUTCDate();
      monthStart.setUTCDate(Math.min(currentDay, lastDay));
      const recentMonth = { from: monthStart.toISOString().slice(0, 10), to: recent.to };
      const history = { from: "2000-01-01", to: "2099-12-31" };
      const next = new Map<string, RouteRow>();
      let incomplete = false;
      let excludedByDate = 0;
      let reportPages = 0;

      function collect(record: Document, customer: string, assignment?: RouteRow["assignment"]) {
        const balance = amount(record.remaining);
        const unreadable = !Number.isFinite(balance);
        const noBalance = !unreadable && (record.credit ? balance === 0 : balance <= 0);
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
          unavailable: unreadable ? "Saldo no disponible" : noBalance ? "Sin saldo" : undefined, payment: "", check: "", received: "", comments: record.comments?.trim().slice(0, 240) || next.get(rowKey)?.comments || "",
        });
      }

      async function readReport(dates: DateRange, customerId?: string, reference?: string, creditsOnly = false, locationId?: string) {
        const request = { type: "eva-read-cad-invoices-range", ...dates, customerId, ...(!listing && { locationId: locationId ?? "@ALL@" }) };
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
          throw failed?.reason ?? new Error("NetSuite no devolvió el reporte 2474.");
        }
        if (successful.length < attempts.length || successful.some((result) => result.complete === false)) incomplete = true;
        reportPages += successful.reduce((total, result) => total + (result.pages || 1), 0);
        return successful.flatMap((result) => result.invoices);
      }

      async function searchCustomer(choice: Choice, reference?: string) {
        for (const dates of [recentMonth, history]) {
          try {
            const results = await readReport(dates, choice.id, reference);
            for (const record of results) {
              if (choice.aliases.includes(key(record.customer)) && matchesReference(record.document, record.credit)) {
                collect({ ...record, credit: record.credit === true }, choice.name, choice.assignment);
              }
            }
            if (reference && [...next.values()].some((row) => row.customer === choice.name && row.unavailable !== "Saldo no disponible")) return;
          } catch {
            incomplete = true;
          }
        }
        if (!reference || ![...next.values()].some((row) => row.customer === choice.name && row.unavailable !== "Saldo no disponible")) {
          try { await applicable(choice, reference); } catch { incomplete = true; }
        }
      }

      async function applicable(customer: Choice, invoiceFilter?: string) {
        const dates = limited ? searchRange : { from: "2000-01-01", to: "2099-12-31" };
        const records = await readReport(dates, customer.id, invoiceFilter);
        for (const record of records) {
          if (customer.aliases.includes(key(record.customer)) && matchesReference(record.document, record.credit)) {
            collect({ ...record, credit: record.credit === true }, customer.name, customer.assignment);
          }
        }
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
        await searchCustomer(selected, invoice || undefined);
      } else if (invoice && !customer) {
        let searchFailure: unknown;
        const knownCustomer = invoiceCustomers.current.get(invoice);
        type ReportRows = Awaited<ReturnType<typeof readReport>>;
        async function addExact(records: ReportRows) {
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
                  aliases: [key(record.customer)], assignment }, invoice ?? undefined);
                if ([...next.values()].some((row) => row.customer === record.customer && row.document === invoice &&
                    row.unavailable !== "Saldo no disponible")) continue;
              } catch {
                incomplete = true;
              }
            }
            collect({ ...record, credit: record.credit === true }, record.customer, assignment);
          }
        }
        const openHistory = { from: "1900-01-01", to: "" };
        const strategies = [
          { dates: openHistory, location: "31" },
          { dates: openHistory, location: "@ALL@" },
        ];
        for (const { dates, location } of strategies) {
          try {
            const results = await readReport(dates, undefined, invoice, creditOnly, location);
            await addExact(results.filter((record) => matchesReference(record.document, record.credit)));
            searchFailure = undefined;
            if ([...next.values()].some((row) => row.unavailable !== "Saldo no disponible")) break;
          } catch (reason) {
            incomplete = true;
            searchFailure ??= reason;
          }
        }
        if (!next.size && knownCustomer) await searchCustomer(knownCustomer, invoice);
        if (!next.size && !excludedByDate) {
          const fallback = await Promise.allSettled(
            [...recentCustomers.current.values()].filter(({ id }) => id !== knownCustomer?.id)
              .map((customer) => applicable(customer, invoice)),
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
        await searchCustomer(options[0], invoice || undefined);
        remember(options[0]);
      }
      if (selected) remember(selected);
      for (const row of next.values()) {
        const related = [...recentCustomers.current.values()].filter((item) => item.aliases.includes(key(row.customer)));
        if (related.length === 1 && row.document) invoiceCustomers.current.set(row.document, related[0]);
      }
      while (invoiceCustomers.current.size > 500) {
        const oldest = invoiceCustomers.current.keys().next().value;
        if (oldest === undefined) break;
        invoiceCustomers.current.delete(oldest);
      }
      setDidList(true);
      setMatches([...next.values()].sort((a, b) => b.date.localeCompare(a.date)));
      setOutsideRange(!listing && excludedByDate > 0);
      if (listing) {
        const dates = searchRange.from === searchRange.to ? displayRouteDate(searchRange.to)
          : `${displayRouteDate(searchRange.from)} a ${displayRouteDate(searchRange.to)}`;
        const pageSummary = reportPages ? ` ${reportPages} páginas de NetSuite procesadas.` : "";
        setNotice(`${dates}.${pageSummary}${incomplete ? " Una de las consultas de NetSuite falló; los resultados son parciales." : ""}`);
      } else if (invoice && !next.size && !excludedByDate) {
        setNotice("NetSuite no devolvió esa referencia con el filtro Document Number/ID.");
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
    if (row.unavailable === "Saldo no disponible" || !readyToPersist || exporting) return;
    const entry = { ...row, key: crypto.randomUUID(), addedBy: user };
    setRows((previous) => [...previous, entry]);
  }

  async function sortRoute() {
    if (sorting || !rows.length) return;
    setSorting(true);
    setSortMessage("");
    setSortError("");
    const [criterion, direction] = routeOrder.split("-");
    const descending = direction === "desc";
    const customers = [...new Set(rows.map((row) => row.customer))];
    const values = new Map<string, number | string>();
    const addresses = new Map<string, string>();
    try {
      const byZone = criterion === "zone";
      const external = byZone || criterion === "price";
      if (external) {
        const result = await supabase!.rpc("billing_route_customer_details", {
          target_company: companyId, customer_names: customers,
        });
        if (result.error) throw new Error("No se pudieron leer los datos del catálogo de clientes.");
        for (const item of result.data as { customer_name: string; address: string | null; price_level: string | null }[]) {
          const value = byZone ? routeZoneKey(item.address) : item.price_level;
          if (value) values.set(item.customer_name, value);
          if (byZone && item.address?.trim()) addresses.set(item.customer_name, item.address.trim());
        }
      }
      setZoneMaps((previous) => ({ ...previous, [draft.id]: addresses }));
      if (external && !values.size) throw new Error(byZone
        ? "Agrega direcciones con estado y código postal al catálogo de clientes."
        : "Los clientes de esta hoja no tienen un nivel de precio en el catálogo.");
      setRows((previous) => [...previous].sort((a, b) => {
        const left = external ? values.get(a.customer) : criterion === "amount" ? Math.abs(a.amount) : a.customer;
        const right = external ? values.get(b.customer) : criterion === "amount" ? Math.abs(b.amount) : b.customer;
        if (left === undefined) return right === undefined ? 0 : 1;
        if (right === undefined) return -1;
        if (byZone && typeof left === "string" && typeof right === "string") {
          return compareRouteZones(left, right, key(a.assignment?.location ?? ""), key(b.assignment?.location ?? ""),
            key(selectedLocation), referenceZip, descending, routeCollator);
        }
        const order = typeof left === "number" && typeof right === "number"
          ? left - right : routeCollator.compare(String(left), String(right));
        return descending ? -order : order;
      }));
      const missing = external ? customers.filter((name) => !values.has(name)).length : 0;
      if (missing) setSortMessage(`${missing} clientes ${byZone ? "sin dirección con estado y código postal" : "sin nivel de precio"} quedaron al final.`);
    } catch (reason) {
      setSortError(message(reason));
    } finally {
      setSorting(false);
    }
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
    ...header, territory: locations.join(", "), route: header.route || routes.join(", "), sellers: header.sellers || sellers.join(", "),
  };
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
      const editedValues = Object.fromEntries(previewFields.map((field) => [field, googleHeader[field]]));
      setHeader({ ...header, ...editedValues });
      saveSheet("Google Sheets", googleHeader, result.title || sheetName, result.url);
      preview.current?.close();
      if (sheetTab && !sheetTab.closed) sheetTab.location.replace(result.url);
      else window.location.assign(result.url);
    } catch (reason) { sheetTab?.close(); setPreviewError(message(reason)); }
    finally { setExporting(false); }
  }

  return <div className="billing-split billing-workbench">
    <h2 id="billing-heading"><Icon name="invoice" /> {t("Facturación", "Billing")}</h2>
    <h2 id="route-heading"><Icon name="calendar" /> {t("Hojas de ruta", "Route sheets")}</h2>
    <section className="billing-pane billing-results billing-compact" aria-label="Buscar documentos">
    <form className="row billing-search" onSubmit={(event) => void consult(event)}>
      <label className="billing-query"><input aria-label="Cliente o factura" maxLength={160} value={query} placeholder={t("Nombre, factura o nota de crédito", "Customer, invoice or credit memo")}
        onChange={(event) => { setQuery(event.target.value); setCustomers([]); setActiveCustomer(""); }} disabled={busy} /></label>
      <button type="button" className="secondary" disabled={busy} onClick={refreshToday}>{t("Hoy", "Today")}</button>
      <button type="button" className="secondary" aria-expanded={advancedSearch} disabled={busy} onClick={() => {
        setAdvancedSearch(!advancedSearch);
        if (!advancedSearch && period === "today") setPeriod("week");
      }}>{t("Búsqueda avanzada", "Advanced search")}</button>
      {advancedSearch && <select aria-label="Periodo de búsqueda" value={period === "today" ? "week" : period} disabled={busy}
        onChange={(event) => setPeriod(event.target.value as Period)}>
        <option value="week">Últimos siete días</option>
        <option value="current-week">Semana actual</option><option value="range">Por rango</option>
        {period === "all" && <option value="all">Todas las pendientes</option>}
      </select>}
      <button disabled={busy} aria-label={t("Buscar", "Search")} title={t("Buscar", "Search")}><Icon name="search" /></button>
      <button type="button" className="secondary icon-button" aria-label="Recargar última búsqueda" title="Recargar última búsqueda"
        disabled={busy || !lastSearch.current} onClick={() => {
          const previous = lastSearch.current;
          if (!previous) return;
          setQuery(previous.input); setPeriod(previous.period);
          if (previous.period !== "today") setAdvancedSearch(true);
          if (query !== previous.input) setCustomers([]);
          if (!previous.selected) setActiveCustomer("");
          if (previous.period === "range") setRange(previous.dates);
          void search(previous.selected, previous.period, previous.input, previous.dates);
        }}><Icon name="refresh" /></button>
      <div id="billing-range" className={rangeOpen ? "row billing-range" : "billing-range"} hidden={!rangeOpen}>
        <label>{t("Desde", "From")}<input type="date" value={range.from} max={range.to}
          onChange={(event) => setRange({ ...range, from: event.target.value })} disabled={busy || !rangeOpen} /></label>
        <label>{t("Hasta", "To")}<input type="date" value={range.to} min={range.from}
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
    <div className="table-scroll">
      <table aria-label="Coincidencias de NetSuite">
        <thead><tr><th colSpan={8}><div className="billing-head-filters">
      <label>{t("Tipo", "Type")}<select value={documentType} onChange={(event) => setDocumentType(event.target.value)}>
        <option value="all">{t("Facturas y créditos", "Invoices and credits")}</option><option value="INVOICE">{t("Facturas", "Invoices")}</option><option value="CREDIT">{t("Créditos", "Credits")}</option>
      </select></label>
      <label>{t("Territorio", "Territory")}<select value={invoiceTerritory} onChange={(event) => setInvoiceTerritory(event.target.value)}>
        <option value="">{t("Todos los territorios", "All territories")}</option>
        {invoiceTerritories.map((name) =>
          <option key={name} value={name}>{name}</option>)}
      </select></label>
        </div></th></tr><tr><th>{t("Acción", "Action")}</th><th>{t("Cliente", "Customer")}</th><th>{t("Documento", "Document")}</th>
          <th>{t("Fecha", "Date")}<details><summary aria-label={t("Filtrar fecha", "Filter date")}>{t("Filtrar", "Filter")}</summary>
            <input aria-label={t("Desde", "From")} type="date" value={resultFrom} max={resultTo || undefined} onChange={(event) => setResultFrom(event.target.value)} />
            <input aria-label={t("Hasta", "To")} type="date" value={resultTo} min={resultFrom || undefined} onChange={(event) => setResultTo(event.target.value)} />
          </details></th><th>{t("Saldo", "Balance")}</th>
          <th>{t("Ruta", "Route")}<select aria-label={t("Filtrar ruta", "Filter route")} value={routeFilter} onChange={(event) => setRouteFilter(event.target.value)}>
            <option value="">{t("Todas", "All")}</option>{resultRoutes.map((name) => <option key={name}>{name}</option>)}
          </select></th>
          <th>{t("Vendedor", "Sales rep")}<select aria-label={t("Filtrar vendedor", "Filter sales rep")} value={sellerFilter} onChange={(event) => setSellerFilter(event.target.value)}>
            <option value="">{t("Todos", "All")}</option>{resultSellers.map((name) => <option key={name}>{name}</option>)}
          </select></th><th>{t("Comentarios", "Comments")}</th></tr></thead>
        <tbody>{filteredMatches.map((row) => {
          const added = assignedRows.some((entry) => entry.addedBy === user && sameDocument(entry, row));
          return <tr key={row.key} data-route-added={added || undefined}>
            <td><button type="button" className="secondary"
              disabled={exporting || !readyToPersist || row.unavailable === "Saldo no disponible"}
              aria-label={`Agregar ${row.document} a ${draft.name}`} title={t("Agregar a la hoja de ruta", "Add to route sheet")}
              onClick={() => addToRoute(row)}><Icon name="plus" /></button>
              {added && <span className="billing-added-label">{t("Agregado", "Added")}</span>}</td>
            <td>{row.customer}</td><td>{row.invoiceId && /^[1-9]\d{0,17}$/.test(row.invoiceId)
              ? <a href={`https://5616726.app.netsuite.com/app/accounting/transactions/${row.kind === "CREDIT" ? "custcred" : "custinvc"}.nl?id=${row.invoiceId}`}
                  target="_blank" rel="noopener noreferrer">{row.document}</a>
              : row.document}</td><td>{displayRouteDate(row.date)}</td><td>{row.unavailable === "Saldo no disponible" ? "—" : money.format(row.amount)}
              {row.unavailable && <small className="billing-balance-label">{row.unavailable}</small>}</td>
            <td>{row.assignment?.route.trim() || "—"}</td>
            <td title={row.assignment?.seller}>{row.assignment?.seller.trim().split(/\s+/)[0] || "—"}</td>
            <td>{row.comments || "—"}</td>
          </tr>;
        })}
        {!filteredMatches.length && <tr><td colSpan={8}>{busy ? "Consultando…" : "Sin documentos disponibles."}</td></tr>}
        </tbody>
      </table>
    </div>
    {busy && <p role="status">Consultando NetSuite…</p>}
    {!busy && (didList || notice) && <p role="status">
      {didList && !(invoiceTerritory && territoryError) && <>{filteredMatches.length} {filteredMatches.length === 1 ? "documento" : "documentos"}{invoiceTerritory && " en el territorio seleccionado"}. </>}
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
    </section>
    <section id="billing-route-day" className="billing-pane billing-compact" aria-labelledby="route-heading">
    <div className="route-workbench-heading">
      <div className="row route-day-controls">
        <label><input aria-label="Fecha de ruta" title="Fecha de ruta" type="date" value={book.date} disabled={exporting}
          onChange={(event) => {
            const date = event.target.value;
            if (sheetDateSerial(date) !== null) setBook((previous) => ({ ...previous, date }));
          }} /></label>
        <strong className="route-month">{monthLabel(selectedMonth)}</strong>
        <details className="route-history-menu"><summary title="Abrir archivo de rutas" aria-label="Abrir archivo de rutas"><Icon name="folder" /></summary>
          <div className="route-history-popover">
            <label>Mes<select value={archiveMonth || selectedMonth} onChange={(event) => setArchiveMonth(event.target.value)}>
              {months.map((month) => <option key={month} value={month}>{monthLabel(month)}</option>)}
            </select></label>
            <label>Día<select value="" onChange={(event) => {
              const date = event.target.value;
              if (date) setBook((previous) => ({ ...previous, date }));
            }}>
              <option value="">Abrir día</option>
              {savedDates.filter((date) => date.startsWith(archiveMonth || selectedMonth)).map((date) =>
                <option key={date} value={date}>{displayRouteDate(date)}</option>)}
            </select></label>
            {folders.filter((item) => !item.route_date && item.sheets.length).map((item) =>
              <button key={item.id} type="button" className="link" onClick={() => recoverFolder(item)}>Recuperar {item.name}</button>)}
          </div>
        </details>
      </div>
    <div className="route-crew">
      {(["driver", "vehicle"] as const).map((field) => <label key={field}>
        {fields[field]}
        <select value={header[field]} disabled={exporting || !readyToPersist}
          onChange={(event) => setHeader({ ...header, [field]: event.target.value })}>
          <option value="">{t("Seleccionar", "Select")}</option>
          {[...new Set([header[field], ...visibleLabels(field)])].filter(Boolean).map((name) =>
            <option key={name} value={name}>{name}</option>)}
        </select>
      </label>)}
    </div>
    </div>
      {storageError && <p role="alert">{storageError}</p>}
    {sortMessage && <p className="route-save-state" role="status">{sortMessage}</p>}
    <dialog ref={zipDialog} className="route-zip-dialog" aria-labelledby="route-zip-title">
      <form onSubmit={saveReferenceZip}>
        <h3 id="route-zip-title">ZIP de referencia</h3>
        <p>{selectedLocation}</p>
        <label>Código ZIP<input value={zipInput} onChange={(event) => setZipInput(event.target.value)}
          inputMode="numeric" autoComplete="postal-code" pattern="[0-9]{5}" maxLength={5} required /></label>
        <small>Orden por numeración postal. La locación seleccionada queda primero.</small>
        {zipError && <p role="alert">{zipError}</p>}
        <div className="row"><button type="submit">Guardar ZIP</button>
          <button type="button" className="secondary" onClick={() => zipDialog.current?.close()}>{t("Cancelar", "Cancel")}</button></div>
      </form>
    </dialog>
    {sortError && <p className="route-save-state" role="alert">{sortError}</p>}
    {rows.length > 0 && <>
      <div className="table-scroll"><table className="route-sheet-table">
        <thead>{rows.length > 0 && <tr><th colSpan={columns.length + 1}><div className="route-sort">
      <select aria-label="Orden de la hoja de ruta" value={routeOrder} disabled={sorting || exporting}
        onChange={(event) => { setRouteOrder(event.target.value as RouteOrder); setSortMessage(""); setSortError(""); }}>
        <option value="zone-asc">Zona · ascendente</option>
        <option value="zone-desc">Zona · descendente</option>
        <option value="price-asc">Nivel de precio · ascendente</option>
        <option value="price-desc">Nivel de precio · descendente</option>
        <option value="amount-desc">Importe · mayor primero</option>
        <option value="amount-asc">Importe · menor primero</option>
        <option value="name-asc">Cliente · A–Z</option>
        <option value="name-desc">Cliente · Z–A</option>
      </select>
      <button type="button" className="secondary" disabled={sorting || exporting} onClick={() => void sortRoute()}>
        {sorting ? "Ordenando…" : "Ordenar"}
      </button>
      {routeOrder.startsWith("zone-") && <>
        <select aria-label="Locación de referencia" value={selectedLocation} disabled={sorting || exporting}
          onChange={(event) => setSortLocation(event.target.value)}>
          {!routeLocations.length && <option value="">Sin locaciones</option>}
          {routeLocations.map((location) => <option value={location} key={location}>{location}</option>)}
        </select>
        <button type="button" className="secondary" disabled={!selectedLocation || sorting || exporting} onClick={() => {
          setZipInput(referenceZip); setZipError(""); zipDialog.current?.showModal();
        }}>{referenceZip ? `ZIP ${referenceZip}` : "Configurar ZIP"}</button>
      </>}
    </div></th></tr>}<tr><th scope="col" aria-label="Acciones de fila" />{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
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
            {zoneMaps[draft.id]?.get(row.customer) && <a className="route-map-link"
              aria-label={`Abrir en Google Maps: ${row.customer}`} title="Abrir en Google Maps"
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(zoneMaps[draft.id].get(row.customer)!)}`}
              target="_blank" rel="noopener noreferrer"><Icon name="mapPin" /></a>}
          </div></td>
          <td>{row.customer}</td>
          <td data-kind={row.kind}>{row.kind === "CREDIT" ? row.kind : <select aria-label={`Tipo ${row.document}`} value={row.kind}
            onChange={(event) => update(row.key, { kind: event.target.value as Kind })}>
            <option>INVOICE</option><option>COBRO</option>
          </select>}</td>
          <td>{exportDocumentNumber(row.document)}</td><td>{displayRouteDate(row.date)}</td>
          <td>{row.kind === "INVOICE" ? money.format(row.amount) : ""}</td>
          <td>{row.kind !== "INVOICE" ? money.format(row.amount) : ""}</td>
          <td><input aria-label={`Comentarios ${row.document}`} value={row.comments} maxLength={240} onChange={(event) => update(row.key, { comments: event.target.value })} /></td>
        </tr>)}</tbody>
      </table></div>
    </>}
    {!rows.length && <div className="table-scroll"><table aria-label="Hoja de ruta vacía">
      <thead><tr><th>{t("Cliente", "Customer")}</th><th>{t("Documento", "Document")}</th><th>{t("Monto", "Amount")}</th></tr></thead>
      <tbody><tr><td colSpan={3}>{t("Agrega documentos desde la búsqueda.", "Add documents from the search results.")}</td></tr></tbody>
    </table></div>}
      <div className="route-book-tabs" role="group" aria-label="Hojas del día">
        {day.drafts.map((item) => <div className="route-tab" key={item.id}>
          <button type="button" className="secondary" aria-pressed={item.id === draft.id} disabled={exporting}
            onClick={() => setBook((previous) => ({ ...previous, days: { ...previous.days,
              [book.date]: { ...(previous.days[book.date] ?? day), activeId: item.id },
            } }))}>
            {item.name} · {item.rows.length}
          </button>
          <button type="button" className="secondary route-tab-delete" aria-label={`Eliminar ${item.name}`}
            disabled={exporting} onClick={() => deleteDraft(item.id)}><Icon name="close" /></button>
        </div>)}
        <button type="button" className="secondary icon-button" aria-label="Nueva hoja de ruta"
          title="Nueva hoja de ruta" disabled={exporting} onClick={addDraft}><Icon name="plus" /></button>
      </div>
    <div className="route-save-state" aria-live="polite">
      {folderBusy ? "Guardando…" : folderError ? <>
        {folderError} <button type="button" className="link" onClick={() => { setFolderError(""); if (!foldersLoaded) setFolderReload((value) => value + 1); }}>Reintentar</button>
      </> : Object.values(book.days).some((item) => item.dirty) ? "Cambios en borrador" : day.revision ? "Guardado" : ""}
    </div>
    {rows.length > 0 && <>
      <div className="catalog-block">
        <div className="row">
          <strong>Gran total {money.format(rows.reduce((sum, row) => sum + row.amount, 0))}</strong>
          <button type="button" className="secondary" onClick={() => {
            setGoogleHeader(routeHeader);
            setSheetName(defaultSheetTitle(header.date, routeHeader.route.split(",").map((value) => value.trim()).filter(Boolean))); setPreviewError(""); preview.current?.showModal();
          }} disabled={busy || exporting || sorting || !routeHeader.territory || !header.date}><Icon name="view" />Previsualizar Google Sheets</button>
          <button type="button" className="secondary" onClick={() => saveSheet("Guardada")} disabled={exporting}>Guardar en historial</button>
          <button type="button" className="secondary" onClick={() => { setRows([]); setNotice(""); }} disabled={busy || exporting}>Vaciar hoja</button>
        </div>
      </div>

    </>}
          <details className="route-history-details">
            <summary>Historial de exportaciones ({book.history.length})</summary>
            {!book.history.length && <p className="muted">Aún no hay hojas guardadas ni exportadas.</p>}
            <ul>{book.history.map((item) => <li key={item.id}>
              <button className="link" type="button" disabled={exporting}
                onClick={() => { setSavedSheet(item); historyDialog.current?.showModal(); }}>{item.name}</button>
              <small>{item.format} · {new Date(item.at).toLocaleString("es")}</small>
            </li>)}</ul>
          </details>
    </section>
    <dialog ref={historyDialog} className="customer-dialog route-preview" aria-labelledby="route-history-title">
      {savedSheet && <>
        <div className="dialog-title">
          <h2 id="route-history-title">{savedSheet.name}</h2>
          <button type="button" className="secondary" onClick={() => historyDialog.current?.close()}>{t("Cerrar", "Close")}</button>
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
            <td>{item.comments}</td>
          </tr>)}</tbody>
        </table></div>
      </>}
    </dialog>
    <dialog ref={preview} className="customer-dialog route-preview" aria-labelledby="route-preview-title"
      onCancel={(event) => { if (exporting) event.preventDefault(); }}>
      <div className="dialog-title"><h2 id="route-preview-title">Vista previa de Google Sheets</h2>
        <div className="row">
          {!exporting && <CatalogAddDialog companyId={companyId} reload={reload} territories={territories} initialTerritory={invoiceTerritory} />}
          <button type="button" className="secondary" disabled={exporting} onClick={() => preview.current?.close()}>{t("Cerrar", "Close")}</button>
        </div>
      </div>
      <form className="stack" onSubmit={(event) => { event.preventDefault(); void publishGoogle(); }}>
        <label>Nombre de la pestaña<input required maxLength={100} value={sheetName} disabled={exporting}
          onChange={(event) => setSheetName(event.target.value)} /></label>
        <dl className="customer-fields">
          <div><dt>{fields.territory}</dt><dd>{googleHeader.territory}</dd></div>
          <div><dt>{fields.date}</dt><dd>{displayRouteDate(googleHeader.date)}</dd></div>
        </dl>
        <div className="customer-fields">
          {(["driver", "vehicle"] as const).map((kind) => <datalist key={kind} id={`route-preview-${kind}`}>
            {visibleLabels(kind).map((label) => <option key={label} value={label} />)}
          </datalist>)}
          {catalogError && <p role="alert">No se pudo cargar el catálogo de rutas.</p>}
          {previewFields.map((field) => <label key={field}>{field === "mileage" ? "Millas" : fields[field]}
            <input value={googleHeader[field]} maxLength={3000} disabled={exporting}
              list={field === "driver" || field === "vehicle" ? `route-preview-${field}` : undefined}
              required={field === "route" || field === "driver" || field === "vehicle" || field === "sellers"}
              onChange={(event) => setGoogleHeader((previous) => ({ ...previous, [field]: event.target.value }))} />
          </label>)}
        </div>
        <div className="table-scroll"><table className="route-sheet-table">
          <thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
          <tbody>{rows.map((item) => {
            const row = exportRow(item);
            return <tr key={item.key}><td>{row.customer}</td><td data-kind={row.kind}>{row.kind}</td>
              <td>{row.document}</td><td>{displayRouteDate(item.date)}</td><td>{row.kind === "INVOICE" ? money.format(row.amount) : ""}</td>
              <td>{row.kind !== "INVOICE" ? money.format(row.amount) : ""}</td><td>{row.comments}</td>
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

