"use client";

import { OpsLoader } from "./ops-loader";
import { DatePicker, DateRangePicker } from "./ui/date-picker";
import { WindowClose } from "./ui/window-close";
import { ActionTooltip } from "./ui/action-tooltip";
import { usePortalText } from "./account-menu";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { message, supabase } from "./client";
import type { Transaction } from "./transaction-csv";
import { catalogTerritories, useRouteCatalog } from "./route-catalog";
import { billingResourceOptions, groupBillingDrivers, type BillingResource } from "./billing-resource-options";
import { confirmOperation } from "./operation-feedback";
import { InternalTab } from "./internal-tab";
import { defaultSheetTitle, displayRouteDate, exportDocumentNumber, missingRouteFields, nextRouteDate, sheetDateSerial, routeAssignments, trailingInvoiceWeek } from "./route-export";
import { Icon } from "./eva-icon";
import { compareRouteZones, routeZoneKey } from "./route-zone";
import { appendRouteDocument, routeDocumentPlacement } from "./billing-route-documents";
import { exactDocumentDate, exactDocumentMoney, exactDocumentReference, findExactDocuments, type ExactDocument } from "./exact-documents";
import { creditAvailability } from "./credit-availability";

type Period = "today" | "tomorrow" | "range";
type RouteOrder = "name-asc" | "name-desc" | "price-asc" | "price-desc" |
  "amount-asc" | "amount-desc" | "zone-asc" | "zone-desc";
const routeCollator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
type Kind = "INVOICE" | "CREDIT" | "COBRO";
type RouteRow = {
  key: string; customer: string; date: string; assignment?: Assignment; document: string; kind: Kind;
  addedBy?: string; invoiceId?: string; amount: number; unavailable?: "Sin saldo" | "Saldo no disponible"; payment: string; check: string; received: string; comments: string;
  detail?: ExactDocument;
};
type Assignment = { route: string; seller: string; location: string };
type DateRange = { from: string; to: string };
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

function key(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function exactRouteRow(doc: ExactDocument): RouteRow {
  return {
    key: doc.kind + ":" + doc.id, document: doc.number, customer: doc.customer ?? "",
    date: exactDocumentDate(doc.date), invoiceId: doc.id, kind: doc.kind === "credit" ? "CREDIT" : "INVOICE",
    assignment: { location: doc.location ?? "", seller: doc.seller ?? "", route: doc.territory ?? "" },
    amount: doc.balance == null ? 0 : (doc.kind === "credit" ? -1 : 1) * Math.abs(doc.balance) / 100,
    unavailable: doc.balance == null ? "Saldo no disponible" : doc.balance === 0 ? "Sin saldo" : undefined,
    payment: "", check: "", received: "", comments: "", detail: doc,
  };
}

export function NetSuiteLive({ companyId, user, token, territory, active }: { companyId: string; user: string; token: string; territory?: string | null; active: boolean }) {
  const t = usePortalText();
  const [matches, setMatches] = useState<RouteRow[]>([]);
  const { entries, error: catalogError, loading: catalogLoading, resourceError, reload: reloadCatalog } = useRouteCatalog(companyId, true);
  const [period, setPeriod] = useState<Period>("today");
  const [documentType, setDocumentType] = useState("all");
  const [invoiceTerritory, setInvoiceTerritory] = useState(territory || "");
  const [sellerFilter, setSellerFilter] = useState("");
  const [routeFilter, setRouteFilter] = useState("");
  const [query, setQuery] = useState("");
  const [exactRows, setExactRows] = useState<RouteRow[]>();
  const [exactBusy, setExactBusy] = useState(false);
  const [exactError, setExactError] = useState("");
  const exactRequest = useRef<AbortController>(null);
  const [selected, setSelected] = useState<RouteRow>();
  const [pane, setPane] = useState<"inbox" | "routes">("inbox");
  const documentDialog = useRef<HTMLDialogElement>(null);
  const inboxHeading = useRef<HTMLHeadingElement>(null);
  const routeHeading = useRef<HTMLHeadingElement>(null);
  const normalizedQuery = key(query.trim());
  const filteredMatches = exactRows ?? matches.filter((row) =>
    (!normalizedQuery || key(`${row.customer} ${row.document}`).includes(normalizedQuery)) &&
    (!invoiceTerritory || key(row.assignment?.location || "") === key(invoiceTerritory)) &&
    (documentType === "all" || row.kind === documentType) &&
    (!sellerFilter || key(row.assignment?.seller || "") === key(sellerFilter)) &&
    (!routeFilter || key(row.assignment?.route || "") === key(routeFilter)));
  const resultSellers = [...new Set(matches.map((row) => row.assignment?.seller?.trim()).filter((v): v is string => Boolean(v)))].sort();
  const resultRoutes = [...new Set(matches.map((row) => row.assignment?.route?.trim()).filter((v): v is string => Boolean(v)))].sort();
  useEffect(() => {
    if (!active) return;
    function openDetail(event: Event) {
      const detail = (event as CustomEvent<{ companyId: string; document: ExactDocument }>).detail;
      if (detail.companyId !== companyId) return;
      event.preventDefault();
      setSelected(exactRouteRow(detail.document));
    }
    window.addEventListener("eva-billing-document-detail", openDetail);
    return () => {
      window.removeEventListener("eva-billing-document-detail", openDetail);
      exactRequest.current?.abort();
    };
  }, [companyId, active]);

  function changeSearch(value: string) {
    exactRequest.current?.abort();
    setExactBusy(false);
    setExactRows(undefined);
    setExactError("");
    setQuery(value);
  }

  async function lookupExact() {
    const reference = exactDocumentReference(query);
    if (!reference) {
      setExactError(t("Escribe el número completo de una factura o nota de crédito.", "Enter the full invoice or credit memo number."));
      return;
    }
    exactRequest.current?.abort();
    const request = new AbortController();
    exactRequest.current = request;
    setExactBusy(true);
    setExactRows([]);
    setExactError("");
    try {
      const result = await findExactDocuments(companyId, reference, "billing", request.signal);
      if (!request.signal.aborted) setExactRows(result.map(exactRouteRow));
    } catch {
      if (!request.signal.aborted) setExactError(t("No se pudo consultar el número de documento.", "The document number could not be retrieved."));
    } finally {
      if (!request.signal.aborted) setExactBusy(false);
    }
  }
  const [zoneMaps, setZoneMaps] = useState<Record<string, ReadonlyMap<string, string>>>({});
  const [routeOrder, setRouteOrder] = useState<RouteOrder>("zone-asc");
  const [sorting, setSorting] = useState(false);
  const [sortMessage, setSortMessage] = useState("");
  const [sortLocation, setSortLocation] = useState("");
  const [previousTerritory, setPreviousTerritory] = useState(territory);
  if (previousTerritory !== territory) {
    setPreviousTerritory(territory);
    setInvoiceTerritory(territory || "");
    setSortLocation("");
  }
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
  const [range, setRange] = useState(() => { const { to } = trailingInvoiceWeek(); return { from: to, to }; });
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
  const selectedLocation = sortLocation || invoiceTerritory || territory || routeLocations[0] || "";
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
  const routeSheets = [
    ...day.drafts.map((item) => ({ ...item, date: book.date })),
    ...Object.entries(book.days).filter(([date]) => date !== book.date)
      .flatMap(([date, group]) => group.drafts.map((item) => ({ ...item, date }))),
    ...folders.filter((folder) => folder.route_date !== book.date && (!folder.route_date || !book.days[folder.route_date]))
      .flatMap((folder) => folder.sheets.map((item) => ({ ...item, date: folder.route_date || item.header.date }))),
  ];
  const activeSheet = { id: draft.id, date: book.date };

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
  async function deleteDraft(id: string) {
    if (day.drafts.find((item) => item.id === id)?.rows.length && !await confirmOperation("Eliminar hoja de ruta",
      "Se quitará esta hoja con sus filas del borrador del día.", "Eliminar")) return;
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
  const [error, setError] = useState("");

  const today = trailingInvoiceWeek().to;
  const from = period === "range" ? range.from : today;
  const to = period === "range" ? range.to : period === "today" ? today
    : new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    function reloadDocuments(event: Event) {
      if ((event as CustomEvent<string>).detail === companyId) setRevision((value) => value + 1);
    }
    window.addEventListener("eva-sync-complete", reloadDocuments);
    return () => window.removeEventListener("eva-sync-complete", reloadDocuments);
  }, [companyId]);

  useEffect(() => {
    if (!active) return;
    if (!from || !to || from > to) {
      setMatches([]);
      setError("Selecciona un rango de fechas válido.");
      setBusy(false);
      return;
    }
    const controller = new AbortController();
    async function loadDocuments() {
      setBusy(true);
      setError("");
      setMatches([]);
      try {
        const results: { id: string; document: Transaction }[] = [];
        const pageSize = 250;
        for (let offset = 0; !controller.signal.aborted; offset += pageSize) {
          const page = await supabase!.rpc("read_eva_billing_documents", {
            target_company: companyId, first_day: from, last_day: to,
          }).range(offset, offset + pageSize - 1).abortSignal(controller.signal);
          if (page.error) throw new Error(page.error.message);
          results.push(...page.data);
          if (page.data.length < pageSize) break;
        }
        const names = [...new Set(results.filter(({ document }) => !document.customerId).map(({ document }) => document.customer).filter(Boolean))];
        const assignments = new Map<string, CustomerAssignment>();
        for (let i = 0; i < names.length && !controller.signal.aborted; i += 250) {
          const result = await supabase!.rpc("invoice_customer_assignments", {
            target_company: companyId, customer_names: names.slice(i, i + 250),
          }).abortSignal(controller.signal);
          if (result.error) throw new Error(result.error.message);
          for (const row of result.data as CustomerAssignment[]) assignments.set(row.customer_name, row);
        }
        if (controller.signal.aborted) return;
        setMatches(results.flatMap(({ id, document }) => {
          const saved = document.customerId ? undefined : assignments.get(document.customer);
          const assignment = { route: saved?.route || document.territory || "",
            seller: saved?.seller || document.seller || "", location: saved?.customer_location || document.location || "" };
          const credit = document.kind === "credit";
          return [{
            key: document.kind + ":" + id, customer: document.customer, date: document.date, assignment,
            document: document.number, invoiceId: document.id || id, kind: credit ? "CREDIT" : "INVOICE",
            amount: (credit ? -1 : 1) * Math.abs(document.balance ?? 0) / 100,
            unavailable: document.balance == null ? "Saldo no disponible" : document.balance === 0 ? "Sin saldo" : undefined,
            detail: {
              id: document.id || id, kind: credit ? "credit" : "invoice", number: document.number, date: document.date,
              due: document.due, customer: document.customer, amount: document.amount, balance: document.balance, status: document.status,
              currency: "USD", routeEligible: document.balance != null && document.balance !== 0,
            },
            payment: "", check: "", received: "", comments: "",
          }];
        }));
      } catch (reason) {
        if (!controller.signal.aborted) setError(message(reason));
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }
    void loadDocuments();
    return () => controller.abort();
  }, [active, companyId, from, to, revision]);

  function addToRoute(row: RouteRow) {
    if (addDisabled(row, false)) return;
    const { detail: _detail, ...routeFields } = row;
    const entry = { ...routeFields, key: crypto.randomUUID(), addedBy: user };
    setRows((previous) => appendRouteDocument(previous, entry));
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
  const groupLabels = [
    t("Conductores de esta locación", "Drivers at this location"),
    t("Conductores de otras locaciones", "Drivers at other locations"),
    t("Conductores sin locación", "Drivers without a location"),
  ];
  const driverGroups = groupBillingDrivers(entries, selectedLocation)
    .map(({priority, drivers}) => ({label: groupLabels[priority], drivers}));
  const resourceOptions = {
    driver: driverGroups.flatMap(group => group.drivers),
    vehicle: billingResourceOptions(entries, "vehicle", resourceTerritories),
  };
  const resourceName = (name: string, location: string | null) => `${name} — ${location?.trim() || t("Sin locación", "No location")}`;
  const resourceOption = (entry: BillingResource) =>
    <option key={entry.label} value={entry.label}>{resourceName(entry.display_name, entry.territory)}</option>;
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

  useEffect(() => {
    if (selected && !documentDialog.current?.open) documentDialog.current?.showModal();
  }, [selected]);

  function addReason(row: RouteRow, inCurrent: boolean) {
    if (inCurrent) return "Ya está en esta hoja";
    if (exporting) return "Exportación en curso";
    if (!readyToPersist) return "Cargando la hoja";
    if (row.unavailable) return row.unavailable;
    if (row.kind === "CREDIT") {
      const {state} = creditAvailability(row.detail ?? { date: row.date, balance: row.amount });
      if (state !== "available") return {expired:"Crédito vencido",applied:"Crédito aplicado",excluded:"Crédito excluido",unknown:"Disponibilidad sin verificar"}[state];
    }
    if (row.detail?.routeEligible === false) {
      if ("customerId" in row.detail && !row.detail.customerId) return "Cliente sin identificar";
      if (row.detail.currency && row.detail.currency !== "USD") return "Moneda distinta de USD";
      if (row.detail.status?.trim().toLowerCase() !== "open") return "Documento no abierto";
      return "Documento no autorizado para esta hoja";
    }
    return "";
  }

  function addDisabled(row: RouteRow, inCurrent: boolean) {
    return !!addReason(row, inCurrent);
  }

  function expiredCredit(row: RouteRow) {
    return row.kind === "CREDIT" && creditAvailability(row.detail ?? { date: row.date, balance: row.amount }).state === "expired";
  }

  function showPane(next: typeof pane) {
    setPane(next);
    if (window.matchMedia("(max-width: 899px)").matches) {
      const heading = next === "routes" ? routeHeading : inboxHeading;
      requestAnimationFrame(() => heading.current?.focus());
    }
  }

  return <div className="billing-workbench eva-billing-d" data-pane={pane}>
    <h2 id="billing-heading"><Icon name="invoice" /> {t("Facturación", "Billing")}</h2>
    <div className="eva-billing-switch eva-button-group" role="group" aria-label={t("Vista de facturación", "Billing view")}>
      <InternalTab aria-controls="eva-billing-inbox" active={pane === "inbox"} onClick={() => showPane("inbox")}>{t("Bandeja", "Inbox")}</InternalTab>
      <InternalTab aria-controls="billing-route-day" active={pane === "routes"} onClick={() => showPane("routes")}>{t("Hoja de ruta", "Route sheet")}</InternalTab>
    </div>
    <section id="eva-billing-inbox" className="billing-pane billing-compact eva-billing-inbox" aria-labelledby="eva-inbox-title">
    <h3 id="eva-inbox-title" ref={inboxHeading} tabIndex={-1}><Icon name="invoice" /> {t("Bandeja de documentos", "Document inbox")}</h3>
    <div className="billing-search">
      <div className="row billing-periods" role="group" aria-label={t("Período", "Period")}>
        <button type="button" className="secondary" aria-pressed={period === "today"} onClick={() => setPeriod("today")}>{t("Hoy", "Today")}</button>
        <button type="button" className="secondary" aria-pressed={period === "tomorrow"} onClick={() => setPeriod("tomorrow")}>{t("Hoy y mañana", "Today and tomorrow")}</button>
        <button type="button" className="secondary" aria-pressed={period === "range"} onClick={() => setPeriod("range")}>{t("Rango", "Date range")}</button>
      </div>
      {period === "range" && <div className="row billing-range">
        <DateRangePicker from={range.from} to={range.to} onApply={(from,to)=>setRange({from,to})} />
      </div>}
    </div>
    <details className="eva-billing-filters">
      <summary>{t("Filtros de documentos", "Document filters")}</summary>
      <div className="eva-billing-filter-grid">
        <label>{t("Tipo", "Type")}<select value={documentType} onChange={(event) => setDocumentType(event.target.value)}>
          <option value="all">{t("Facturas y créditos", "Invoices and credits")}</option>
          <option value="INVOICE">{t("Facturas", "Invoices")}</option>
          <option value="CREDIT">{t("Créditos", "Credits")}</option>
        </select></label>
        <label>{t("Territorio", "Territory")}<select value={invoiceTerritory} onChange={(event) => {
          setInvoiceTerritory(event.target.value);
          setSortLocation("");
        }}>
          <option value="">{t("Todos los territorios", "All territories")}</option>
          {invoiceTerritories.map((name) => <option key={name}>{name}</option>)}
        </select></label>
        <label>{t("Ruta", "Route")}<select value={routeFilter} onChange={(event) => setRouteFilter(event.target.value)}>
          <option value="">{t("Todas", "All")}</option>{resultRoutes.map((name) => <option key={name}>{name}</option>)}
        </select></label>
        <label>{t("Vendedor", "Sales rep")}<select value={sellerFilter} onChange={(event) => setSellerFilter(event.target.value)}>
          <option value="">{t("Todos", "All")}</option>{resultSellers.map((name) => <option key={name}>{name}</option>)}
        </select></label>
      </div>
    </details>
    <div className="row eva-billing-lookup">
      <label className="eva-billing-search">{t("Buscar cliente o documento", "Search customers or documents")}
        <input type="search" value={query} onChange={(event) => changeSearch(event.target.value)} />
      </label>
      <button className="secondary" type="button" disabled={exactBusy || !query.trim()} onClick={() => void lookupExact()}>
        {t("Búsqueda extensiva", "Search all dates")}
      </button>
      {exactRows && <button className="secondary" type="button" onClick={() => changeSearch("")}>{t("Limpiar", "Clear")}</button>}
    </div>
    <p role="status" className="muted">{(exactRows ? exactBusy : busy) ? t("Consultando…", "Loading…") :
      filteredMatches.length ? `${filteredMatches.length} ${t("documentos", "documents")}` : exactRows
        ? !exactError && t("Documento no disponible en EVA.", "Document unavailable in EVA.")
        : t("Sin documentos para estos filtros.", "No documents match these filters.")}</p>
    {(exactError || (!exactRows && error)) && <p className="eva-feedback" role="alert">{exactError || error}</p>}
    {filteredMatches.length > 0 && <ul className="eva-billing-list">
      {filteredMatches.map((row) => {
        const placement = routeDocumentPlacement(routeSheets, activeSheet, row);
        return <li className="eva-billing-document" key={row.key} data-placement={placement.status}>
          <div className="eva-billing-document-main">
            <strong>{row.customer}</strong>
            <b>{row.detail ? exactDocumentMoney(row.detail.balance, row.detail.currency) : row.unavailable === "Saldo no disponible" ? "—" : money.format(row.amount)}</b>
            <small>{row.document}</small><small>{displayRouteDate(row.date)}</small>
            {expiredCredit(row) && <small>{t("No disponible — Vencido","Unavailable — Expired")}</small>}
          </div>
          <div className="eva-billing-document-actions">
            <button className="secondary" type="button" aria-haspopup="dialog" aria-label={`${t("Detalle", "Details")} · ${row.document}`}
              onClick={() => setSelected(row)}><Icon name="view" />{t("Detalle", "Details")}</button>
            <button type="button" aria-label={`${t("Agregar", "Add")} ${row.document} · ${draft.name}`}
              disabled={addDisabled(row, placement.status === "current")} onClick={() => addToRoute(row)}>
              <Icon name="plus" />{t("Agregar", "Add")}
            </button>
            <small>{addReason(row, placement.status === "current")}</small>
          </div>
          {!!placement.sheets.length && <div className="eva-billing-document-sheets">
            {placement.sheets.map((sheet) => <small key={JSON.stringify([sheet.id, sheet.date])}>
              {t("Agregado a", "Added to")} {sheet.name}
            </small>)}
          </div>}
        </li>;
      })}
    </ul>}
    </section>
    {selected && <dialog ref={documentDialog} className="eva-profile-dialog eva-billing-detail" aria-labelledby="eva-document-title"
      onClose={() => setSelected(undefined)}>
      <header>
        <h2 id="eva-document-title">{t("Detalle del documento", "Document details")}</h2>
        <WindowClose label={t("Cerrar", "Close")}
          onClick={() => documentDialog.current?.close()} />
      </header>
        <h4>{selected.document}</h4>
        <dl className="eva-document-fields">
          <div><dt>{t("Cliente", "Customer")}</dt><dd>{selected.customer}</dd></div>
          <div><dt>{t("Fecha", "Date")}</dt><dd>{displayRouteDate(selected.date)}</dd></div>
          <div><dt>{t("Importe", "Amount")}</dt><dd>{exactDocumentMoney(selected.detail?.amount, selected.detail?.currency)}</dd></div>
          <div><dt>{t("Saldo", "Balance")}</dt><dd>{selected.detail ? exactDocumentMoney(selected.detail.balance, selected.detail.currency) : selected.unavailable === "Saldo no disponible" ? "—" : money.format(selected.amount)}</dd></div>
          {(selected.detail?.status || selected.unavailable) && <div><dt>{t("Estado", "Status")}</dt><dd>{selected.detail?.status || selected.unavailable}</dd></div>}
          <div><dt>{t("Ruta", "Route")}</dt><dd>{selected.assignment?.route.trim() || "—"}</dd></div>
          <div><dt>{t("Vendedor", "Sales rep")}</dt><dd>{selected.assignment?.seller.trim() || "—"}</dd></div>
          <div><dt>{t("Locación", "Location")}</dt><dd>{selected.assignment?.location.trim() || "—"}</dd></div>
          {selected.comments && <div><dt>{t("Comentarios", "Comments")}</dt><dd>{selected.comments}</dd></div>}
        </dl>
        {selected.invoiceId && /^[1-9]\d{0,17}$/.test(selected.invoiceId) &&
          <a href={`https://5616726.app.netsuite.com/app/accounting/transactions/${selected.kind === "CREDIT" ? "custcred" : "custinvc"}.nl?id=${selected.invoiceId}`}
            target="_blank" rel="noopener noreferrer">{t("Abrir en NetSuite", "Open in NetSuite")}</a>}
        <div className="eva-billing-assign">
          <small>{draft.name}</small>
          <button type="button" disabled={addDisabled(selected, routeDocumentPlacement(routeSheets, activeSheet, selected).status === "current")}
            onClick={() => addToRoute(selected)}><Icon name="plus" />{t("Agregar a la hoja de ruta", "Add to route sheet")}</button>
          <small>{addReason(selected, routeDocumentPlacement(routeSheets, activeSheet, selected).status === "current")}</small>
        </div>
    </dialog>}
    <section id="billing-route-day" className="billing-pane billing-compact" aria-labelledby="route-heading">
    <h3 id="route-heading" ref={routeHeading} tabIndex={-1}><Icon name="calendar" /> {t("Hoja de ruta", "Route sheet")}</h3>
    <div className="route-workbench-heading">
      <div className="row route-day-controls">
        <DatePicker label={t("Fecha de ruta","Route date")} value={book.date} disabled={exporting}
          onChange={(date)=>{if (sheetDateSerial(date)!==null) setBook((previous)=>({...previous,date}));}} />
        <strong className="route-month">{monthLabel(selectedMonth)}</strong>
        <details className="route-history-menu"><ActionTooltip label="Abrir archivo de rutas"><summary aria-label="Abrir archivo de rutas"><Icon name="folder" /></summary></ActionTooltip>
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
          <option value="">{catalogLoading
            ? (field === "driver" ? t("Cargando conductores…", "Loading drivers…") : t("Cargando vehículos…", "Loading vehicles…"))
            : resourceError ? t("Error al cargar el catálogo", "Could not load the catalog")
            : !resourceOptions[field].length
              ? (field === "driver" ? t("No existen conductores activos", "No active drivers") : t("No hay vehículos disponibles", "No vehicles available"))
              : t("Seleccionar", "Select")}</option>
          {header[field] && !resourceOptions[field].some(({label}) => label === header[field]) &&
            <option value={header[field]} disabled>{header[field]}</option>}
          {field === "vehicle" ? resourceOptions.vehicle.map(resourceOption) : driverGroups.map(({label, drivers}) =>
            drivers.length > 0 && <optgroup key={label} label={label}>{drivers.map(resourceOption)}</optgroup>)}
        </select>
      </label>)}
      {resourceError && <div role="alert">
        <span>{t("No se pudo cargar el catálogo de conductores y vehículos.", "Could not load drivers and vehicles.")}</span>
        <button type="button" onClick={() => void reloadCatalog()}>{t("Reintentar", "Retry")}</button>
      </div>}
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
            <ActionTooltip label="Arrastra o usa las flechas"><button type="button" className="secondary row-handle" draggable
              aria-label={`Mover ${row.document} con flecha arriba o abajo`}
              onDragStart={(event) => { dragged.current = row.key; event.dataTransfer.setData("text/plain", row.key); event.dataTransfer.effectAllowed = "move"; }}
              onDragEnd={() => { dragged.current = null; setDropTarget(""); }}
              onKeyDown={(event) => {
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                event.preventDefault();
                const target = rows[index + (event.key === "ArrowUp" ? -1 : 1)];
                if (target) moveRow(row.key, target.key);
              }}>⠿</button></ActionTooltip>
            <ActionTooltip label="Quitar"><button type="button" className="secondary row-remove" aria-label={`Quitar ${row.document}`}
              onClick={() => setRows((previous) => previous.filter((item) => item.key !== row.key))}><Icon name="close" /></button></ActionTooltip>
            {zoneMaps[draft.id]?.get(row.customer) && <ActionTooltip label="Abrir en Google Maps"><a className="route-map-link"
              aria-label={`Abrir en Google Maps: ${row.customer}`}
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(zoneMaps[draft.id].get(row.customer)!)}`}
              target="_blank" rel="noopener noreferrer"><Icon name="mapPin" /></a></ActionTooltip>}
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
      <tbody><tr><td colSpan={3}>{t("Agrega documentos desde la tabla de facturación.", "Add documents from the billing table.")}</td></tr></tbody>
    </table></div>}
      <div className="route-book-tabs" role="group" aria-label="Hojas del día">
        {day.drafts.map((item) => <div className="route-tab" key={item.id}>
          <InternalTab active={item.id === draft.id} disabled={exporting}
            onClick={() => setBook((previous) => ({ ...previous, days: { ...previous.days,
              [book.date]: { ...(previous.days[book.date] ?? day), activeId: item.id },
            } }))}>
            {item.name} · {item.rows.length}
          </InternalTab>
          <button type="button" className="secondary route-tab-delete" aria-label={`Eliminar ${item.name}`}
            disabled={exporting} onClick={() => deleteDraft(item.id)}><Icon name="close" /></button>
        </div>)}
        <ActionTooltip label="Nueva hoja de ruta"><button type="button" className="secondary icon-button" aria-label="Nueva hoja de ruta" disabled={exporting} onClick={addDraft}><Icon name="plus" /></button></ActionTooltip>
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
          <button type="button" className="secondary" onClick={() => { setRows([]); }} disabled={busy || exporting}>Vaciar hoja</button>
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
            {resourceOptions[kind].map((entry) => <option key={entry.label} value={entry.label} label={resourceName(entry.display_name, entry.territory)} />)}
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
        <button disabled={exporting || missingGoogleFields.length > 0 || !sheetName.trim()}>{exporting ? <OpsLoader>Exportando…</OpsLoader> : "Confirmar exportación"}</button>
      </form>
    </dialog>
  </div>;
}


function exportRow({ customer, document, kind, invoiceId, amount, payment, check, received, comments }: RouteRow) {
  return { customer, document: exportDocumentNumber(document), kind, invoice_id: invoiceId, amount, payment, check, received: received === "" ? null : Number(received), comments };
}
