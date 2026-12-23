"use client";

import {findCreditItems,purchaseLabel} from "./credit-item-search";
import { fixedPrice as midwayPrice, midwayProduct, type MidwayProduct, type MidwayStatus } from "./midway";
import { createPortal } from "react-dom";
import { es, enUS } from "react-day-picker/locale";
import { Calendar } from "./ui/shadcn/calendar";
import { DatePicker } from "./ui/date-picker";
import { ActionTooltip } from "./ui/action-tooltip";
import { usePortalText } from "./account-menu";
import { CreditMonthlyReports, type MonthlyReportLine } from "./credit-monthly-reports";
import { MobileCreditProduct } from "./mobile-credit-product";
import { transactionLink } from "./document-links";
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { message, supabase } from "./client";
import { creditLine, creditMemoItem, editCreditPreview, defaultCreditPercentage, piecesInSaleUnit, type CreditPreviewEdits, type CreditPresentation, type CreditReason } from "./credit-pricing";
import { CreditProductCatalog } from "./credit-product-catalog";
import type { CreditProduct } from "./credit-product-csv";
import { Icon } from "./eva-icon";
import styles from "./credit-workspace.module.css";
import { requestNetSuite } from "./netsuite-bridge";

type Customer = { internal_id: string; fields: Record<string, string | undefined> };
type Sale = { customer: string; customerId?: string; code: string; invoice: string; salesPrice: string; description: string };
type Entry = { midwayBase?: number; id: number; code: string; quantity: string; presentation: CreditPresentation; reason: CreditReason; manual: string; unitRate?: string; description?: string; percentage?: string; previewEdits?: CreditPreviewEdits; expiry?: string; lot?: string; expiryMonth?: string; lotMonth?: string };
type History = Record<string, { sales: Sale[] } | { error: string }>;
type NetSuiteSubmission = { amountCents?: number | null; date: string; po: string; customerId: string; customerName: string };
type DraftDetails = { previouslySent?: boolean; submission?: NetSuiteSubmission; reportLines?: MonthlyReportLine[]; shops: Customer[]; entries: Entry[]; history?: History; products: Record<string, CreditProduct> };
type DraftStatus = "saved" | "consulted" | "sent";
const draftStatusLabel = { saved: "Guardado", consulted: "Consultado", sent: "Cargado al borrador en NetSuite" };
function creditStatusLabel(status: DraftStatus, documentNumber: string | null) {
  return documentNumber ? "Confirmado en NetSuite" : draftStatusLabel[status];
}

function CreditStatus({ status, documentNumber }: { status: DraftStatus; documentNumber: string | null }) {
  return <span className={styles.statusBadge} data-status={documentNumber ? "confirmed" : status}>
    {creditStatusLabel(status, documentNumber)}
  </span>;
}

type SavedCredit = { confirmed_amount?:number|null; confirmed_date?:string|null; candidates?:number|null; cm_id:string|null; match_state:string|null; workflow_status: DraftStatus; netsuite_document_number: string | null; id: string; credit_date: string; po: string; customer_name: string; updated_at: string };
const draftPageSize = 20;
const sections = [
  { id: "dashboard", icon: "grid", label: "Resumen", short: "Resumen" },
  { id: "draft", icon: "invoice", label: "Nuevo crédito", short: "Nuevo" },
  { id: "catalog", icon: "grid", label: "Catálogo de productos", short: "Catálogo" },
  { id: "saved", icon: "folder", label: "Créditos guardados", short: "Guardados" },
  { id: "reports", icon: "sales", label: "Reportes mensuales", short: "Reportes" },
] as const;
const blank = (id: number): Entry => ({ id, code: "", quantity: "1", presentation: "catalog", reason: "expired", manual: "" });
function formatItemCode(value: string, previous: string) {
  const digits = value.replace(/\D/g, "").slice(0, 6);
  if (digits.length < 2) return digits;
  // Deleting the generated separator also deletes the digit before it.
  if (previous === `${digits}-` && value === digits) return digits.slice(0, 1);
  return `${digits.slice(0, 2)}-${digits.slice(2)}`;
}

const catalogKey = (code: string) => code.trim().toUpperCase();
const customerName = (item: Customer) => item.fields.Name || item.fields["Company Name"] || item.internal_id;
const caseUnit = /^(?:CS|CASE|CAJA)(?:[ -]?\d+)?$/i;
function catalogPresentation(unit?: string | null) {
  return unit?.trim() || "Unidad del catálogo";
}
const presentations = { piece: "Unitario", "six-pack": "Six pack", dozen: "Docena", case: "Caja" };
const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

// The product editor uses showModal(). A body popover outside its top layer is inert.
function MobileCreditExpiry({ value, disabled, onChange }: {
  value: string; disabled: boolean; onChange: (day: string) => void;
}) {
  const t = usePortalText();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Date>();
  const selected = value ? new Date(value + "T12:00:00") : undefined;
  const label = t("Fecha de vencimiento", "Expiration date");
  const formatted = selected?.toLocaleDateString(t("es-US", "en-US"), { dateStyle: "medium" });
  function show() {
    setDraft(selected);
    setOpen(true);
  }
  useLayoutEffect(() => {
    const picker = dialog.current;
    if (!open || !picker) return;
    picker.showModal();
    return () => picker.close();
  }, [open]);
  return <>
    <input type="date" className="sr-only" aria-hidden="true" tabIndex={-1} required disabled={disabled}
      value={value} onChange={event => onChange(event.target.value)}
      onInvalid={event => { event.preventDefault(); show(); }} />
    <button type="button" className="secondary" disabled={disabled} aria-haspopup="dialog"
      aria-label={formatted ? label + " · " + formatted : label} onClick={show}>{formatted || label}</button>
    {open && createPortal(
      <dialog ref={dialog} aria-label={label} className="m-auto max-h-[calc(100dvh-1rem)] max-w-[calc(100vw-1rem)] overflow-auto rounded-xl border bg-background p-2 text-foreground backdrop:bg-black/50"
        onCancel={event => { event.preventDefault(); event.stopPropagation(); setOpen(false); }}>
        <h3 className="px-3 pt-2 font-semibold">{label}</h3>
        <Calendar mode="single" required locale={t("es", "en") === "es" ? es : enUS}
          selected={draft} defaultMonth={selected} onSelect={setDraft} />
        <div className="flex justify-between gap-2 p-1">
          <button type="button" className="secondary" aria-label={t("Cancelar fecha", "Cancel date")}
            onClick={() => setOpen(false)}>{t("Cancelar", "Cancel")}</button>
          <button type="button" disabled={!draft || disabled} aria-label={t("Confirmar fecha", "Confirm date")}
            onClick={() => {
              if (!draft) return;
              onChange([draft.getFullYear(), draft.getMonth()+1, draft.getDate()].map(n => String(n).padStart(2,"0")).join("-"));
              setOpen(false);
            }}>{t("Confirmar", "Confirm")}</button>
        </div>
      </dialog>, document.body)}
  </>;
}

export function CreditWorkspace({ companyId, token, userLocation }: { companyId: string; token: string; userLocation?: string | null }) {
  const t = usePortalText();
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<Customer[]>([]);
  const [shops, setShops] = useState<Customer[]>([]);
  const [entries, setEntries] = useState([blank(1)]);
  const [nextId, setNextId] = useState(2);
  const tabsId = useId();
  const [focusCode, setFocusCode] = useState<number>();
  const [codeLookup, setCodeLookup] = useState<{ id: number; code: string }>();
  const [editingSent, setEditingSent] = useState(false);
  const [previouslySent, setPreviouslySent] = useState(false);
  const [submission, setSubmission] = useState<NetSuiteSubmission>();
  const editorRef = useRef<HTMLDivElement>(null);
  const [date, setDate] = useState(() => new Date().toLocaleDateString("sv-SE"));
  const [po, setPo] = useState("");
  const [history, setHistory] = useState<History>();
  const [busy, setBusy] = useState(false);
  const [consulting, setConsulting] = useState(false);
  const [progress, setProgress] = useState("");
  const [descriptionSearch, setDescriptionSearch] = useState<{ id: number; term: string }>();
  const [matches, setMatches] = useState<CreditProduct[]>([]);
  const [descriptionStatus, setDescriptionStatus] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [section, setSection] = useState<(typeof sections)[number]["id"]>("dashboard");
  const [documentNumber,setDocumentNumber] = useState("");
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [midway,setMidway] = useState<MidwayProduct[]>([]);
  const [masterError,setMasterError] = useState("");
  const [midwayReady,setMidwayReady] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setMidwayReady(false); setMidway([]); setMasterError("");
    async function loadMidway() {
      const pageSize = 500;
      const products: typeof midway = [];
      for (let offset = 0; !controller.signal.aborted; offset += pageSize) {
        const {data, error} = await supabase!.from("credit_midway_products")
          .select("code,upc,description,price,category,fixed_report_price").eq("company_id", companyId)
          .order("upc").range(offset, offset + pageSize - 1).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error) { setMasterError(error.message); return; }
        products.push(...data);
        if (data.length < pageSize) break;
      }
      setMidway(products);
      setMidwayReady(true);
    }
    void loadMidway();
    return () => controller.abort();
  },[companyId,catalogVersion]);
  const [draftStatus, setDraftStatus] = useState<DraftStatus>("saved");
  const locked = draftStatus === "sent" && !editingSent;
  const [draftId, setDraftId] = useState<string>();
  const [saved, setSaved] = useState<SavedCredit[]>([]);
  const [savedStatus, setSavedStatus] = useState<DraftStatus | "confirmed" | "">("");
  const workflowDialog = useRef<HTMLDialogElement>(null);
  const [confirmation, setConfirmation] = useState<"edit" | "resend">();
  const [savedQuery, setSavedQuery] = useState("");
  const [savedPage, setSavedPage] = useState(0);
  const [moreSaved, setMoreSaved] = useState(false);
  const [savedProducts, setSavedProducts] = useState<Record<string, CreditProduct>>({});
  const [mobileEntry, setMobileEntry] = useState<Entry>();
  const [mobileProduct, setMobileProduct] = useState<CreditProduct>();
  const lineEntries = entries.filter((entry) => entry.code.trim());
  const [catalogProducts, setProducts] = useState<Record<string, CreditProduct>>({});
  const midwayProducts = Object.fromEntries(midway.filter(({code}) => code).map((item) => [item.code,
    { code: item.code, upc_code: item.upc, display_name: item.description, base_price: item.price == null ? null : String(item.price), sale_unit: "PCS", product_type: null, last_modified: null } satisfies CreditProduct]));
  const products = { ...midwayProducts, ...savedProducts, ...catalogProducts };
  for (const [code, product] of Object.entries(products)) {
    const official = midwayItem(code, product);
    if (official?.fixed_report_price) {
      products[code] = { ...product, display_name: official.description, base_price: official.price == null ? null : String(official.price), sale_unit: "PCS" };
    }
  }

  function focusQuantity(id: number) {
    const input = document.getElementById(`${tabsId}-quantity-${id}`) as HTMLInputElement | null;
    input?.focus();
    input?.select();
  }

  useLayoutEffect(() => {
    if (focusCode === undefined) return;
    document.getElementById(`${tabsId}-code-${focusCode}`)?.focus();
    setFocusCode(undefined);
  }, [focusCode, tabsId]);

  useEffect(() => {
    if (!codeLookup || !products[catalogKey(codeLookup.code)] || locked) return;
    const active = document.activeElement;
    if (active?.id === `${tabsId}-code-${codeLookup.id}`) {
      const input = document.getElementById(`${tabsId}-quantity-${codeLookup.id}`) as HTMLInputElement | null;
      input?.focus();
      input?.select();
    }
    setCodeLookup(undefined);
  }, [codeLookup, products, locked, tabsId]);

  function addLine(after?: Entry) {
    if (busy || locked) return;
    const following = after ? entries[entries.indexOf(after) + 1] : undefined;
    if (following) {
      setFocusCode(following.id);
      return;
    }
    if (entries.length >= 50) return;
    setEntries((previous) => [...previous, blank(nextId)]);
    setFocusCode(nextId);
    setNextId(nextId + 1);
  }

  function advanceLine(event: KeyboardEvent<HTMLTableRowElement>, entry: Entry) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.repeat ||
        !(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) return;
    const target = event.target;
    if (!products[catalogKey(entry.code)]) return;
    event.preventDefault();
    if (target.id === `${tabsId}-code-${entry.id}` || target.id === `${tabsId}-description-${entry.id}`) {
      focusQuantity(entry.id);
      return;
    }
    const row = target.closest("tr");
    const primaryRow = row?.dataset.metadata ? row.previousElementSibling : row;
    const quantity = document.getElementById(`${tabsId}-quantity-${entry.id}`) as HTMLInputElement | null;
    if (quantity && !quantity.reportValidity()) { quantity.focus(); return; }
    const metadata = primaryRow?.nextElementSibling as HTMLElement | null;
    if (metadata?.dataset.metadata) {
      const missing = [...metadata.querySelectorAll("input")].find((input) => !input.value.trim());
      if (missing) { missing.focus(); return; }
    }
    addLine(entry);
  }

  useEffect(() => {
    if (confirmation) workflowDialog.current?.showModal();
    else workflowDialog.current?.close();
  }, [confirmation]);

  function editDraft(confirmed = false) {
    if (locked && !confirmed) { setConfirmation("edit"); return; }
    if (locked) setEditingSent(true);
    setFocusCode(entries[0]?.id);
    editorRef.current?.scrollIntoView({ block: "nearest" });
  }

  function midwayItem(code: string, product = products[catalogKey(code)]) {
    return midwayProduct(midway,catalogKey(code),product?.upc_code);
  }

  function groupFor(entry: Entry, product = products[catalogKey(entry.code)]) {
    return midwayItem(entry.code, product)?.category ??
      (/^PH/i.test(product?.display_name?.trim() ?? "") ? "PH" : undefined);
  }
  function metadataTarget(entry: Entry, product = products[catalogKey(entry.code)]) {
    const category = groupFor(entry, product);
    const name = midwayItem(entry.code, product)?.description || product?.display_name;
    return category && name ? { id: entry.id, code: entry.code, category, product_name: name } : null;
  }

  const metadataMonth = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(0, 7) : "";
  const metadataTargets = JSON.stringify(locked || !midwayReady ? [] : [
    ...entries.flatMap((entry) => metadataTarget(entry) ?? []),
    ...(mobileEntry ? [metadataTarget(mobileEntry, mobileProduct)] : []),
  ].filter((target) => target !== null));

  const metadataRequestKey = useMemo(() => ({ companyId, draftId, metadataMonth, metadataTargets }),
    [companyId, draftId, metadataMonth, metadataTargets]);
  const [settledMetadataRequest, setSettledMetadataRequest] = useState<typeof metadataRequestKey>();
  const metadataLoading = Boolean(metadataMonth && metadataTargets !== "[]" && metadataRequestKey !== settledMetadataRequest);

  useEffect(() => {
    if (!metadataMonth || metadataTargets === "[]") return;
    const targets = JSON.parse(metadataTargets) as {
      id: number; code: string; category: string; product_name: string;
    }[];
    const controller = new AbortController();
    function clearPreviousMonth(entry: Entry): Entry {
      const expiryExpired = entry.expiryMonth && entry.expiryMonth !== metadataMonth;
      const lotExpired = entry.lotMonth && entry.lotMonth !== metadataMonth;
      return expiryExpired || lotExpired ? {
        ...entry, ...(expiryExpired ? { expiry: "", expiryMonth: undefined } : {}),
        ...(lotExpired ? { lot: "", lotMonth: undefined } : {}),
      } : entry;
    }
    setEntries((current) => current.map(clearPreviousMonth));
    setMobileEntry((current) => current && clearPreviousMonth(current));

    void Promise.resolve(supabase!.rpc("eva_credit_monthly_product_metadata", {
      target_company: companyId, target_month: metadataMonth + "-01", excluded_draft: draftId ?? null,
      products: [...new Map(targets.map(({ category, product_name }) =>
        [JSON.stringify([category, product_name]), { category, product_name }])).values()],
    }).abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]))).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error) throw error;
      type Metadata = { category: string; product_name: string; expiry: string | null; lot: string | null };
      const values = new Map<string, Metadata>(((data ?? []) as Metadata[]).map((row) => [JSON.stringify([row.category, row.product_name]), row] as const));
      function fill(entry: Entry): Entry {
        const target = targets.find(({ id, code }) => id === entry.id && code === entry.code);
        if (!target) return entry;
        const match = values.get(JSON.stringify([target.category, target.product_name]));
        if (!match) return entry;
        const sameLot = !entry.lot?.trim() || entry.lot.trim().toUpperCase() === match.lot?.trim().toUpperCase();
        const sameExpiry = !entry.expiry || entry.expiry === match.expiry;
        const expiry = !entry.expiry && (target.category === "PH" || sameLot) && match.expiry;
        const lot = target.category !== "PH" && !entry.lot?.trim() && sameExpiry && match.lot;
        return expiry || lot ? { ...entry,
          ...(expiry ? { expiry, expiryMonth: metadataMonth } : {}),
          ...(lot ? { lot, lotMonth: metadataMonth } : {}),
        } : entry;
      }
      setEntries((current) => current.map(fill));
      setMobileEntry((current) => current && fill(current));
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setError(`No se pudieron recuperar los lotes y vencimientos. Puedes ingresarlos manualmente. ${message(error)}`);
      }
    }).finally(() => {
      if (!controller.signal.aborted) setSettledMetadataRequest(metadataRequestKey);
    });
    return () => controller.abort();
  }, [companyId, draftId, metadataMonth, metadataRequestKey, metadataTargets]);

  function reportFields(entry: Entry, update: (changes: Partial<Entry>) => void, product?: CreditProduct, required = false, mobile = false) {
    const category = groupFor(entry,product);
    if (!category) return null;
    const waiting = metadataLoading && metadataTarget(entry, product) !== null;
    const loader = waiting ? <small className={styles.loading} role="status">
      <span aria-hidden="true" />{t("Buscando…", "Searching…")}
    </small> : null;
    const expiryProps = { value: entry.expiry ?? "", disabled: waiting,
      onChange: (expiry: string) => update({expiry,expiryMonth:undefined}) };
    return <div className={styles.reportFields}>
      <div><span>Fecha de vencimiento</span>{loader}{mobile
        ? <MobileCreditExpiry {...expiryProps} />
        : <DatePicker label="Fecha de vencimiento" {...expiryProps} required={required} clearable={!required} />}</div>
      {category !== "PH" && <label>Número de lote{loader}<input disabled={waiting} pattern={String.raw`.*\S.*`} title="Ingresa un número de lote" required={required} value={entry.lot ?? ""} maxLength={100}
        onChange={(event) => update({lot:event.target.value, lotMonth:undefined})} /></label>}
    </div>;
  }

  useEffect(() => {
    const refresh = (event: Event) => {
      if ((event as CustomEvent<string>).detail === companyId) {
        setCatalogVersion((version) => version + 1);
        setHistory(undefined);
      }
    };
    window.addEventListener("eva-sync-complete", refresh);
    return () => window.removeEventListener("eva-sync-complete", refresh);
  }, [companyId]);
  const codesKey = [...new Set(entries.map((entry) => catalogKey(entry.code)).filter(Boolean))].sort().join("\n");
  useEffect(() => {
    if (!codesKey) { setProducts({}); return; }
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try{
        const rows=await findCreditItems(companyId,shops.map(s=>s.internal_id),"",codesKey.split("\n"),controller.signal);
        if(!controller.signal.aborted) setProducts(Object.fromEntries(rows.flatMap(item=>item.code?[[item.code,item]]:[])));
      } catch {
        if(!controller.signal.aborted){setProducts({});setError("Historial no verificado. Intenta de nuevo.");}
      }
    },300);
    return ()=>{controller.abort();clearTimeout(timer);};
  }, [companyId,codesKey,catalogVersion,shops]);
  useEffect(() => {
    const term = descriptionSearch?.term.trim() ?? "";
    if (term.length < 2) return;
    let current = true;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await findCreditItems(companyId,shops.map(s=>s.internal_id),term,[],controller.signal);
        if (!current) return;
        const results=new Map((data as CreditProduct[]).map(product=>[product.code,product]));
        for(const item of midway) {
          if (!results.has(item.code) && [item.upc,item.code,item.description].some(value=>value.toLowerCase().includes(term.toLowerCase()))) {
            results.set(item.code,{code:item.code,upc_code:item.upc,display_name:item.description,base_price:item.price==null?null:String(item.price),sale_unit:"PCS",product_type:null,last_modified:null});
          }
        }
        setMatches([...results.values()]);
        setDescriptionStatus(results.size ? "" : "Sin coincidencias");
      } catch {
        if (current) setDescriptionStatus("No se pudo buscar en el catálogo");
      }
    }, 250);
    return () => { current = false; controller.abort(); clearTimeout(timer); };
  }, [shops, companyId, descriptionSearch, catalogVersion, midway]);
  useEffect(() => {
    if (section !== "saved") return;
    let current = true;
    const offset = savedPage * draftPageSize;
    let request = supabase!.from("eva_linked_credits").select("id,credit_date,po,customer_name,updated_at,workflow_status,netsuite_document_number,cm_id,match_state,confirmed_amount,confirmed_date,candidates").eq("company_id", companyId);
    const filter = savedQuery.trim().replace(/[(),"]/g, "").replace(/[%_\\]/g, "\\$&");
    if (savedStatus === "confirmed") request = request.not("netsuite_document_number", "is", null);
    else if (savedStatus) request = request.eq("workflow_status", savedStatus).is("netsuite_document_number", null);
    if (filter) request = request.or(`po.ilike.%${filter}%,customer_name.ilike.%${filter}%`);
    const page = request.order("updated_at", { ascending: false }).order("id", { ascending: false })
      .range(offset, offset + draftPageSize);
    let revision = 0;
    const loadSaved = () => {
      const latest = ++revision;
      void page.then(({ data, error }) => {
        if (!current || latest !== revision) return;
        if (error) setError("Error al actualizar créditos guardados. " + error.message);
        else { setSaved(data.slice(0, draftPageSize)); setMoreSaved(data.length > draftPageSize); }
      });
    };
    loadSaved();
    const poll=setInterval(()=>{if(!document.hidden)loadSaved()},60000);
    function refresh(event: Event) {
      if ((event as CustomEvent<string>).detail === companyId) loadSaved();
    }
    window.addEventListener("eva-sync-complete", refresh);
    return () => { current = false; clearInterval(poll);window.removeEventListener("eva-sync-complete", refresh); };
  }, [companyId, section, savedPage, savedQuery, savedStatus]);

  const primary = shops[0];
  const location = primary?.fields["Customer Location"] || "";

  const [customerPage, setCustomerPage] = useState(0);
  const [searchRevision, retrySearch] = useState(0);
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) return;
    const request = new AbortController();
    const timer = setTimeout(async () => {
      setFinding(true);
      setError("");
      setNotice("");
      try {
        const result = await supabase!.rpc("credit_customer_choices", {
          target_company: companyId, term, page_number: customerPage,
        }).abortSignal(request.signal);
        if (request.signal.aborted) return;
        if (result.error) throw new Error(result.error.message);
        setCandidates(result.data ?? []);
        if (!result.data?.length) setNotice("No se encontraron clientes.");
      } catch (reason) {
        if (!request.signal.aborted) setError(message(reason));
      } finally {
        if (!request.signal.aborted) setFinding(false);
      }
    }, 300);
    return () => { clearTimeout(timer); request.abort(); };
  }, [companyId, query, customerPage, searchRevision]);

  function change(id: number, changes: Partial<Entry>) {
    setEntries((previous) => previous.map((entry) => {
      if (entry.id !== id) return entry;
      const productChanged = changes.code !== undefined && changes.code !== entry.code;
      const metadataOnly = Object.keys(changes).every((key) => ["expiry","lot","expiryMonth","lotMonth"].includes(key));
      return { ...entry, ...(productChanged ? {manual:"",unitRate:undefined,percentage:undefined,midwayBase:undefined,expiry:"",lot:"",expiryMonth:undefined,lotMonth:undefined} : {}),
        ...(metadataOnly ? {} : {previewEdits:undefined}), ...changes };
    }));
    if ("code" in changes) setHistory(undefined);
  }

  async function persistDraft(status: "saved" | "consulted", snapshot: History | undefined) {
      if (!primary || !date || !po.trim() || !lineEntries.length) throw new Error("Indica la fecha, el PO, el cliente y al menos un producto.");
      if (locked) throw new Error("Este crédito ya se cargó a NetSuite.");
      const hasMidway=lineEntries.some(entry=>midwayItem(entry.code));
      const calculated = calculatePreview(snapshot);
      const fixedOnly = !snapshot && hasMidway ? calculatePreview({}) : undefined;
      if (!midwayReady) throw new Error("Espera a que cargue el catálogo Midway.");
      if (lineEntries.some(({code}) => !products[catalogKey(code)])) throw new Error("Selecciona todos los productos del catálogo antes de guardar.");
      let identities: MidwayStatus[]=[];
      if (hasMidway) {
        const check=await supabase!.rpc("eva_midway_status",{c:companyId,period_start:date.slice(0,7)+"-01",site:location||null});
        if (check.error) throw new Error(check.error.message);
        identities=check.data as MidwayStatus[];
      }
      const reportLines: MonthlyReportLine[] = [];
      for (const entry of lineEntries) {
        const item=midwayItem(entry.code);
        if (item===null) throw new Error("Código y UPC corresponden a productos distintos.");
        const category = groupFor(entry);
        if (!category) {
          if (entry.midwayBase!=null) throw new Error("Producto Midway ausente del catálogo. Revisa "+entry.code);
          continue;
        }
        if (item) {
          const identity=identities.find(row=>row.upc===item.upc);
          if (!identity || !identity.candidates) throw new Error("Producto sin sincronizar en NetSuite: "+entry.code);
          if (identity.candidates>1) throw new Error("Coincidencia ambigua de código o UPC en NetSuite: "+entry.code);
          if (identity.inactive==="Yes") throw new Error("Producto inactivo en NetSuite: "+entry.code);
          if (!identity.item_id) throw new Error("No se pudo confirmar el Internal ID. Revisa el código, UPC y descripción de "+entry.code);
          if (entry.midwayBase==null && identity.price!==midwayPrice(item)) throw new Error("El catálogo cambió. Actualiza antes de guardar "+entry.code);
          if (entry.midwayBase==null && midwayPrice(item)==null) throw new Error("Falta el precio fijo de "+entry.code);
        }
        if (!entry.expiry)
          throw new Error(`Indica el vencimiento de ${entry.code}.`);
        if (category !== "PH" && !entry.lot?.trim()) throw new Error(`Indica el lote de ${entry.code}.`);
        const preview = (item ? calculated ?? fixedOnly : calculated)?.find((row) => row.entry.id === entry.id)?.preview;
        if (item && (!preview || preview.needsReview)) throw new Error("Revisa la cantidad y el precio de "+entry.code);
        if (!preview || preview.needsReview) continue;
        const product = products[catalogKey(entry.code)];
        reportLines.push({key:`${entry.id}:${catalogKey(entry.code)}`,category,cells: category === "PH" ? [
          primary.fields["Sales Rep"] ?? "",date,"",customerName(primary),location,
          entry.reason === "expired" ? "Inventory Expired" : "Inventory Damaged",-preview.pieces,
          preview.description,entry.expiry ?? "",preview.rateCents / 100,-preview.totalCents / 100,
        ] : [item!.upc,
          (midwayItem(entry.code, product)?.fixed_report_price ? product?.display_name : null) || preview.description,preview.pieces,"PIEZAS",entry.lot!.trim(),entry.expiry ?? "",preview.rateCents / 100,location || null,preview.totalCents / 100]});
      }
      const details: DraftDetails = { previouslySent, submission, reportLines, shops, entries: lineEntries.map(entry=>{
          const price=entry.midwayBase ?? midwayPrice(midwayItem(entry.code));
          return price==null ? entry : {...entry,midwayBase:price};
        }), history: snapshot,
        products: Object.fromEntries(lineEntries.flatMap(({ code }) => products[catalogKey(code)] ? [[catalogKey(code), products[catalogKey(code)]]] : [])) };
      const values = { credit_date: date, po: po.trim(), customer_name: customerName(primary), details, workflow_status: status, updated_at: new Date().toISOString() };
      const table = supabase!.from("credit_drafts");
      const result = await (draftId ? table.update(values).eq("company_id", companyId).eq("id", draftId).eq("workflow_status", draftStatus)
        : table.insert({ ...values, company_id: companyId })).select("id").single();
      if (result.error) throw new Error(result.error.message);
      setDraftId(result.data.id);
      setDraftStatus(status);
      return { id: result.data.id as string, details };
  }

  async function saveDraft() {
    setBusy(true); setError(""); setNotice("");
    try {
      await persistDraft(history && !historyFailed ? "consulted" : "saved", historyFailed ? undefined : history);
      startDraft();
      setNotice("Crédito guardado. Puedes crear otro.");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  async function restoreDraft(id: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await supabase!.from("eva_linked_credits").select("credit_date,po,details,workflow_status,netsuite_document_number").eq("company_id", companyId).eq("id", id).single();
      if (result.error) throw new Error(result.error.message);
      const details = result.data.details as DraftDetails;
      setDocumentNumber(result.data.netsuite_document_number ?? "");
      setDraftStatus(result.data.workflow_status as DraftStatus); setEditingSent(false);
      setPreviouslySent(Boolean(details.previouslySent || result.data.workflow_status === "sent"));
      setSubmission(details.submission ?? (result.data.workflow_status === "sent" && details.shops[0] ? {
        date: result.data.credit_date, po: result.data.po, customerId: details.shops[0].internal_id, customerName: customerName(details.shops[0]),
      } : undefined));
      setDate(result.data.credit_date); setPo(result.data.po); setShops(details.shops);
      setEntries(details.entries.map(entry=>{
        if (entry.midwayBase!=null) return entry;
        const code=catalogKey(entry.code);
        const prior=details.reportLines?.find(row=>row.key===entry.id+":"+code && row.category!=="PH");
        const base=Number(details.products?.[code]?.base_price);
        return prior && base>0 ? {...entry,midwayBase:base} : entry;
      })); setNextId(Math.max(0, ...details.entries.map((entry) => entry.id)) + 1);
      setProducts({}); setSavedProducts(details.products); setHistory(details.history);
      setDraftId(id); setCandidates([]); setFinding(false); setQuery(""); setDescriptionSearch(undefined); setSection("draft");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  const deleteConfirmation = useRef<HTMLDialogElement>(null);
  const [pendingDeletion, setPendingDeletion] = useState<{ id: string; name: string }>();

  useEffect(() => {
    if (pendingDeletion) deleteConfirmation.current?.showModal();
    else deleteConfirmation.current?.close();
  }, [pendingDeletion]);

  async function deleteDraft(id: string) {
    if (busy) return;
    setPendingDeletion(undefined);
    setBusy(true); setError(""); setNotice("");
    try {
      const { data, error } = await supabase!.from("credit_drafts").delete()
        .eq("company_id", companyId).eq("id", id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("EVA no pudo eliminar este crédito.");
      if (draftId === id) startDraft();
      setSaved((previous) => previous.filter((item) => item.id !== id));
      if (savedPage > 0 && saved.length === 1) setSavedPage(savedPage - 1);
      window.dispatchEvent(new CustomEvent("eva-sync-complete", { detail: companyId }));
      setSection("saved");
      setNotice("Crédito eliminado de EVA.");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  function startDraft() {
    setDocumentNumber(""); setDraftStatus("saved"); setEditingSent(false); setPreviouslySent(false); setSubmission(undefined); setCodeLookup(undefined);
    setDraftId(undefined); setPo(""); setDate(new Date().toLocaleDateString("sv-SE"));
    setShops([]); setEntries([blank(1)]); setNextId(2); setProducts({}); setSavedProducts({});
    setHistory(undefined); setQuery(""); setCandidates([]); setDescriptionSearch(undefined);
    setNotice(""); setError(""); setSection("draft");
  }

  async function load() {
    setBusy(true); setConsulting(true); setProgress(""); setError(""); setNotice(""); setHistory(undefined);
    try {
      const results = new Map<string, { sales: Sale[] } | { error: string }>();
      const uniqueCodes = [...new Set(lineEntries.map((entry) => catalogKey(entry.code)))];
      const ids = shops.map(shop=>shop.internal_id);
      for(let index=0;index<uniqueCodes.length;index+=30){
        const codes=uniqueCodes.slice(index,index+30);
        setProgress("Verificando historial de compras…");
        const items=await findCreditItems(companyId,ids,"",codes);
        for(const code of codes){
          const fixed=midwayItem(code);
          const item=items.find(p=>p.code===code);
          if(item && !fixed?.fixed_report_price && (Number(item.base_price)!==Number(products[code]?.base_price) || (item.base_price==null)!=(products[code]?.base_price==null))) throw new Error("El catálogo cambió. Vuelve a seleccionar el producto.");
          if(fixed?.fixed_report_price && fixed.price!=null) results.set(code,{sales:[]});
          else if(!item || (!item.verified && !item.purchase) || (item.purchase && !item.sales?.length)) results.set(code,{error:"Historial no verificado"});
          else results.set(code,{sales:(item.sales??[]).map(row=>({
            customer:row.customer_id,customerId:row.customer_id,code,invoice:row.invoice,
            description:row.description??item.display_name??"",salesPrice:String(row.unit_price)
          }))});
        }
      }
      const snapshot = Object.fromEntries(results);
      setHistory(snapshot);
      if ([...results.values()].some((entry) => "error" in entry)) return;
      await persistDraft("consulted", snapshot);
      setNotice("Vista previa guardada. Puedes cargarla como borrador en NetSuite.");
    } catch (reason) { setError(message(reason)); setNotice(""); }
    finally { setConsulting(false); setBusy(false); }
  }

  const calculatePreview = (snapshot: History | undefined) => snapshot && lineEntries.map((entry) => {
    const catalogItem = midwayItem(entry.code);
    const fixedPrice = entry.midwayBase ?? midwayPrice(catalogItem);
    const lookup = fixedPrice == null ? snapshot[catalogKey(entry.code)] : undefined;
    if (lookup && "error" in lookup) {
      return { entry, result: { status: "history-error", error: lookup.error } as const, preview: null };
    }
    const matching = lookup?.sales ?? [];
    const product = locked ? savedProducts[catalogKey(entry.code)] ?? products[catalogKey(entry.code)] : products[catalogKey(entry.code)];
    const displayName = catalogItem?.fixed_report_price ? catalogItem.description : product?.display_name ?? "";
    const saleUnit = fixedPrice != null ? "PCS" : product?.sale_unit ?? "";
    const pieces = fixedPrice != null ? 1 : piecesInSaleUnit(saleUnit, displayName);
    const result = creditLine({
      code: catalogKey(entry.code), displayName, description: fixedPrice != null ? displayName : entry.description || displayName,
      reason: entry.reason, percentage: entry.percentage ? Number(entry.percentage) : undefined, quantity: Number(entry.quantity), presentation: entry.presentation === "catalog" && !saleUnit ? "piece" : entry.presentation,
      piecesPerPackage: entry.presentation === "catalog" || caseUnit.test(saleUnit) || !product?.sale_unit ? pieces ?? undefined : undefined,
      customerIds: shops.map((shop) => shop.internal_id), manualUnitPrice: catalogItem ? undefined : entry.manual,
      allowCatalogWithoutSales: (!!product && !!lookup) || fixedPrice != null,
      catalogPrice: String(fixedPrice ?? product?.base_price ?? ""), catalogPieces: pieces, catalogSoldByCase: caseUnit.test(saleUnit) || /^DISPLAY(?:[ -]?\d+)?$/i.test(saleUnit.trim()),
    }, matching.map((row) => ({
      ...row,
      customerId: row.customerId ?? shops.find((shop) => customerName(shop).localeCompare(row.customer, undefined, { sensitivity: "base" }) === 0)?.internal_id ?? row.customer,
      piecesPerSaleUnit: piecesInSaleUnit(saleUnit, displayName, row.description),
    })));
    const preview = result.status === "ready" ? editCreditPreview(result, fixedPrice != null
      ? { quantity: entry.previewEdits?.quantity }
      : { rate: entry.unitRate || undefined, ...entry.previewEdits }) : null;
    return { entry, result, preview };
  });
  const reviewed = calculatePreview(history);
  const prepared = reviewed?.flatMap(({ preview }) => preview ? [creditMemoItem(preview)] : []) ?? [];
  const historyFailed = reviewed?.some(({ result }) => result.status === "history-error") ?? false;
  const priceReviewPending = reviewed?.some(({ result, preview }) => result.status === "ready" && result.needsReview && (!preview || preview.needsReview)) ?? false;
  const canOpen = !priceReviewPending && !locked && !historyFailed && !!date && !!primary && !!location && !!po.trim() && prepared.length > 0;
  const omitted = (reviewed?.length ?? 0) - prepared.length;

  async function open(confirmNewDraft = false) {
    if (!canOpen || !primary) return;
    setBusy(true); setError(""); setNotice("");
    try {
      let confirmedNumber = documentNumber;
      if (previouslySent && !confirmedNumber && draftId) {
        const latest = await supabase!.from("eva_linked_credits").select("netsuite_document_number")
          .eq("company_id", companyId).eq("id", draftId).single();
        if (latest.error) throw latest.error;
        confirmedNumber = latest.data.netsuite_document_number ?? "";
        if (!confirmedNumber && !confirmNewDraft) { setConfirmation("resend"); return; }
      }
      const { id, details } = await persistDraft("consulted", history);
      const result = await requestNetSuite<{ inserted: number }>({ type: "eva-credit-draft-dated", draft: {
        customerId: primary.internal_id, location, date, po: po.trim(), lines: prepared,
        ...(confirmedNumber ? { documentNumber: confirmedNumber } : {}),
      } });
      if (result.inserted < 1) throw new Error("NetSuite no recibió líneas del borrador.");
      const savedState = await supabase!.from("credit_drafts")
        .update({ workflow_status: "sent", updated_at: new Date().toISOString(), details: {
          ...details, previouslySent: true,
          submission: { amountCents: result.inserted === prepared.length ? reviewed?.reduce((sum, line) => sum + (line.preview?.totalCents ?? 0), 0) : null, date, po: po.trim(), customerId: primary.internal_id, customerName: customerName(primary) },
        } })
        .eq("company_id", companyId).eq("id", id).eq("workflow_status", "consulted").select("id").single();
      if (savedState.error) throw new Error(`El borrador se abrió en NetSuite, pero EVA no confirmó el estado: ${savedState.error.message}`);
      startDraft();
      setNotice(`Se cargaron ${result.inserted} líneas en NetSuite. Revisa y guarda el crédito en esa pestaña.`);
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  return <section className={styles.workspace}>
    <div className={styles.workspaceHeading}>
      <h1><Icon name="invoice" />{t("Créditos y Retornos", "Credits and returns")}</h1>
      {section !== "draft" && <button type="button" disabled={busy} onClick={() => {
        if (section === "saved") startDraft(); else setSection("draft");
      }}><Icon name="plus" />{draftId && section !== "saved" ? t("Volver al crédito", "Return to credit") : t("Nuevo crédito", "New credit")}</button>}
    </div>
    <dialog ref={workflowDialog} className={`${styles.productDialog} ${styles.confirmation} ${styles.workflowConfirmation}`}
      aria-labelledby={`${tabsId}-workflow-title`} aria-describedby={`${tabsId}-workflow-description`}
      onCancel={() => setConfirmation(undefined)}>
      <header>
        <span className={styles.confirmationIcon} aria-hidden="true"><Icon name={confirmation === "edit" ? "edit" : "invoice"} /></span>
        <div>
          <h3 id={`${tabsId}-workflow-title`}>{confirmation === "edit" ? "Editar crédito enviado" : "Abrir otro borrador en NetSuite"}</h3>
          <small>{[primary && customerName(primary), documentNumber || (po && `PO ${po}`)].filter(Boolean).join(" · ")}</small>
        </div>
      </header>
      <p id={`${tabsId}-workflow-description`}>{confirmation === "edit"
        ? "Este crédito ya se envió a NetSuite. Puedes editarlo en EVA y reenviarlo cuando termines."
        : "EVA aún no tiene un CM vinculado. Si ya guardaste el crédito original en NetSuite, cancela y sincroniza Créditos antes de reenviar para evitar un duplicado."}</p>
      <div className={styles.rowActions}>
        <button type="button" className="secondary" autoFocus onClick={() => setConfirmation(undefined)}>Cancelar</button>
        <button type="button" onClick={() => {
          setConfirmation(undefined);
          workflowDialog.current?.close();
          if (confirmation === "edit") editDraft(true);
          else void open(true);
        }}>{confirmation === "edit" ? "Continuar editando" : "Abrir otro borrador"}</button>
      </div>
    </dialog>
    <dialog ref={deleteConfirmation} className={`${styles.productDialog} ${styles.confirmation}`}
      aria-labelledby={`${tabsId}-delete-title`} onCancel={() => setPendingDeletion(undefined)}>
      <h3 id={`${tabsId}-delete-title`}>Eliminar crédito</h3>
      <p>¿Eliminar el crédito de <strong>{pendingDeletion?.name}</strong> en EVA? El documento de NetSuite se conservará.</p>
      <div className={styles.rowActions}>
        <button type="button" className="secondary" autoFocus onClick={() => setPendingDeletion(undefined)}>Cancelar</button>
        <button type="button" className={`secondary ${styles.deleteCredit}`}
          onClick={() => { if (pendingDeletion) void deleteDraft(pendingDeletion.id); }}><Icon name="trash" />Eliminar crédito</button>
      </div>
    </dialog>
    <div role="tablist" aria-label={t("Créditos y Retornos", "Credits and returns")} className={styles.tabs}>
      {sections.map(({ id: tab, icon, label, short }, index) => <button key={tab} type="button" role="tab"
        id={`${tabsId}-${tab}`} aria-controls={`${tabsId}-panel`} aria-selected={section === tab}
        tabIndex={section === tab ? 0 : -1} className="secondary" disabled={busy} onClick={() => { if (tab === "draft" && section === "saved") startDraft(); else setSection(tab); }}
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const last = sections.length - 1;
          const next = sections[event.key === "Home" ? 0 : event.key === "End" ? last
            : (index + (event.key === "ArrowRight" ? 1 : last)) % sections.length].id;
          setSection(next);
          document.getElementById(`${tabsId}-${next}`)?.focus();
        }} aria-label={tab === "draft" && draftId ? "Editar crédito" : label}><Icon name={icon} /><span className={styles.fullTab}>{tab === "draft" && draftId ? "Editar crédito" : label}</span><span className={styles.shortTab}>{tab === "draft" && draftId ? "Editar" : short}</span></button>)}
    </div>
    <div className={styles.workspacePanel} role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${section}`}>
    {midwayReady && !midway.length && <p role="alert">Catálogo Midway vacío. No registres Mix ni GNA. <button type="button" onClick={()=>setCatalogVersion(v=>v+1)}>Recargar catálogo</button></p>}
    {masterError && <p role="alert">{masterError} <button type="button" onClick={()=>setCatalogVersion(v=>v+1)}>Reintentar catálogo</button></p>}
    {section === "dashboard" || section === "reports" ? <CreditMonthlyReports ready={midwayReady} products={midway} companyId={companyId} token={token} dashboard={section === "dashboard"} userLocation={userLocation} onOpenReports={() => setSection("reports")} onOpenSaved={() => setSection("saved")} /> : section === "catalog" ? <CreditProductCatalog key={catalogVersion} companyId={companyId} /> : section === "saved" ? <section className={styles.saved} aria-label="Créditos guardados">
      {error && <p role="alert">{error}</p>}
      <div className={styles.reportToolbar}>
      <label>Cliente o PO<input type="search" value={savedQuery} maxLength={100} onChange={(event) => { setSavedQuery(event.target.value); setSavedPage(0); }} /></label>
        <label>Estado<select value={savedStatus} onChange={(event) => {
          setSavedStatus(event.target.value as typeof savedStatus); setSavedPage(0); setError("");
        }}>
          <option value="">Todos los estados</option>
          <option value="saved">{draftStatusLabel.saved}</option>
          <option value="consulted">{draftStatusLabel.consulted}</option>
          <option value="sent">{draftStatusLabel.sent}</option>
          <option value="confirmed">Confirmado en NetSuite</option>
        </select></label>
      </div>
      {notice && <p role="status">{notice}</p>}
      {!saved.length ? <p>No hay créditos para esta búsqueda.</p> : <ul>{saved.map((item) => <li key={item.id}>
        <div className={styles.savedInformation}>
          <ActionTooltip label={item.customer_name}><strong>{item.customer_name}</strong></ActionTooltip>
          <div className={styles.savedMeta}><time dateTime={item.credit_date}>{item.credit_date}</time><span>PO {item.po || "—"}</span><span>{item.netsuite_document_number || (item.match_state==="ambiguous" ? "Coincidencia ambigua · " + (item.candidates ?? "—") + " CM" : item.match_state==="review" ? "CM pendiente de verificación documental" : item.workflow_status==="sent" ? (item.match_state==="pending" ? "Sin registro definitivo confirmado" : "Pendiente de sincronización") : null)}</span>
            {item.match_state==="confirmed" && item.confirmed_date && item.confirmed_amount != null && <span>CM sincronizado · {item.confirmed_date} · {money(Math.round(item.confirmed_amount*100))}</span>}</div>
          {item.cm_id&&item.netsuite_document_number&&<a href={transactionLink(item.netsuite_document_number,item.cm_id)} target="_blank" rel="noreferrer">Ver CM en NetSuite</a>}
          <CreditStatus status={item.workflow_status} documentNumber={item.netsuite_document_number} />
        </div>
        <div className={styles.rowActions}>
          <ActionTooltip label="Abrir crédito"><button type="button" className="secondary" disabled={busy} aria-label={`Abrir crédito de ${item.customer_name}`} onClick={() => void restoreDraft(item.id)}><Icon name="view" /></button></ActionTooltip>
          <ActionTooltip label="Eliminar crédito"><button type="button" className={`secondary ${styles.deleteCredit}`} disabled={busy || item.workflow_status === "sent"} aria-label={`Eliminar crédito de ${item.customer_name}`} onClick={() => setPendingDeletion({ id: item.id, name: item.customer_name })}><Icon name="trash" /></button></ActionTooltip>
        </div>
      </li>)}</ul>}
      <div className="row">
        <button type="button" className="secondary" disabled={!savedPage || busy} onClick={() => setSavedPage(savedPage - 1)}>Anterior</button>
        <button type="button" className="secondary" disabled={!moreSaved || busy} onClick={() => setSavedPage(savedPage + 1)}>Siguiente</button>
      </div>
    </section> : <>
    {draftId && <div className={styles.draftSummary}>
      <div className={styles.savedInformation}>
        <strong>{documentNumber || "CM pendiente"}</strong>
        {draftId && <CreditStatus status={draftStatus} documentNumber={documentNumber} />}
      </div>
      {draftId && <div className={styles.rowActions}>
        <ActionTooltip label="Crear otro crédito"><button type="button" className="secondary" disabled={busy || locked} aria-label="Crear otro crédito" onClick={startDraft}><Icon name="plus" /></button></ActionTooltip>
        <ActionTooltip label="Eliminar crédito"><button type="button" className={`secondary ${styles.deleteCredit}`} disabled={busy || locked} aria-label="Eliminar crédito" onClick={() => setPendingDeletion({ id: draftId, name: primary ? customerName(primary) : "este cliente" })}><Icon name="trash" /></button></ActionTooltip>
      </div>}
    </div>}
    <fieldset className={styles.draftFields} disabled={locked}>
    <div className={styles.header}>
      <div className={styles.fields}>
        <div><span>{t("Fecha","Date")}</span><DatePicker label={t("Fecha","Date")} value={date} onChange={setDate} required disabled={busy} /></div>
        <label><span><Icon name="invoice" /> PO #</span><input value={po} onChange={(event) => setPo(event.target.value)} maxLength={100} disabled={busy} /></label>
      </div>
      <div className={styles.customer}>
        <form className={styles.search} onSubmit={(event) => { event.preventDefault(); retrySearch(n => n+1); }}>
          <input aria-label={primary ? "Buscar sucursal" : "Buscar cliente principal"} placeholder={primary ? "Buscar sucursal" : "Buscar cliente principal"}
            value={query} onChange={(event) => { setNotice(""); setFinding(false); setCustomerPage(0); setQuery(event.target.value); setCandidates([]); }} maxLength={100} required />
          <button disabled={busy || finding || query.trim().length < 2}><Icon name="search" /> {t("Buscar", "Search")}</button>
        </form>
        <div className={styles.selected}>
        {shops.length > 0 && <ul className={styles.shops}>{shops.map((shop, index) => <li key={shop.internal_id}>
          <span><small>{index === 0 ? "Principal" : "Sucursal"}</small> <strong>{customerName(shop)}</strong></span>
          <button className="secondary" type="button" aria-label={`Quitar ${customerName(shop)}`} disabled={busy} onClick={() => {
            setShops((previous) => index === 0 ? [] : previous.filter((item) => item.internal_id !== shop.internal_id));
            setHistory(undefined);
          }}><Icon name="close" /></button>
        </li>)}</ul>}
        </div>
        {candidates.length > 0 && <ul className={styles.candidates}>{candidates.slice(0,25).map((item) => {
          const rawAddress = item.fields["Shipping Address"] || item.fields["Default Shipping Address"] ||
            [item.fields["Shipping Address 1"] || item.fields["Shipping Address1"] || item.fields["Ship Address 1"] || item.fields["Address"], item.fields["City"]].filter(Boolean).join(", ");
          const address = [customerName(item), item.fields["Company Name"]]
            .filter((name): name is string => Boolean(name?.trim()))
            .sort((a, b) => b.length - a.length)
            .reduce((value, name) => {
              const escaped = name.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
              return value.replace(new RegExp(`^${escaped}(?=$|[\\s,;:–—-])[\\s,;:–—-]*`, "i"), "");
            }, rawAddress.trim());
          const seller = item.fields["Sales Rep"] || "";
          return <li key={item.internal_id}>
          <button className="secondary" type="button" disabled={busy || shops.length >= 10 || shops.some((shop) => shop.internal_id === item.internal_id)}
            onClick={() => { setShops((previous) => [...previous, item]); setHistory(undefined); setCandidates([]); setQuery(""); }}>
            <div className={styles.candidateIdentity}><ActionTooltip label={customerName(item)}><strong>{customerName(item)}</strong></ActionTooltip><span>{seller || "Sin vendedor"}</span></div>
            <small>{address || "Sin dirección"}</small>
          </button>
        </li>; })}</ul>}
        {query.trim().length >= 2 && (customerPage > 0 || candidates.length > 25) && <nav>
          <button type="button" disabled={finding || !customerPage} onClick={() => { setCandidates([]); setCustomerPage(p=>p-1); }}>Anterior</button>
          <button type="button" disabled={finding || candidates.length <= 25} onClick={() => { setCandidates([]); setCustomerPage(p=>p+1); }}>Siguiente</button>
        </nav>}
      </div>
    </div>
    </fieldset>
    <div className={styles.columns}>
    <div className={styles.editor} ref={editorRef}>
    <fieldset className={styles.draftFields} disabled={locked}>
    <div className={styles.mobileItems}>
      {!lineEntries.length && <button className="secondary" type="button" aria-label="Agregar producto" disabled={busy}
        onClick={() => { setMobileProduct(undefined); setMobileEntry(blank(nextId)); }}><Icon name="plus" /></button>}
      {lineEntries.length > 0 && <ul>{lineEntries.map((entry) => <li key={entry.id}>
        <div className={styles.rowText}><ActionTooltip label={entry.description || products[catalogKey(entry.code)]?.display_name || entry.code}><strong>{entry.description || products[catalogKey(entry.code)]?.display_name || entry.code}</strong></ActionTooltip>
        <small>{entry.code} · {entry.quantity} · {entry.presentation === "catalog" ? catalogPresentation((savedProducts[catalogKey(entry.code)] ?? products[catalogKey(entry.code)])?.sale_unit) : entry.presentation === "other" ? "Otra" : presentations[entry.presentation]}</small></div>
        <div className={styles.rowActions}>
          {entry === lineEntries.at(-1) && <button type="button" className="secondary" disabled={busy || lineEntries.length >= 50}
            aria-label="Agregar producto" onClick={() => { setMobileProduct(undefined); setMobileEntry(blank(nextId)); }}><Icon name="plus" /></button>}
          <button type="button" className="secondary" disabled={busy} aria-label="Editar producto" onClick={() => {
            setMobileEntry(entry); setMobileProduct(savedProducts[catalogKey(entry.code)] ?? products[catalogKey(entry.code)]);
          }}><Icon name="edit" /></button>
          <button type="button" className="secondary" disabled={busy} aria-label={`Quitar ${entry.code}`} onClick={() => {
            setEntries((previous) => previous.length === 1 ? [blank(entry.id)] : previous.filter((item) => item.id !== entry.id));
            setHistory(undefined);
          }}><Icon name="trash" /></button>
        </div>
      </li>)}</ul>}
    </div>
    {mobileEntry && <MobileCreditProduct customerIds={shops.map(s=>s.internal_id)} key={mobileEntry.id} classificationReady={midwayReady && !metadataLoading} companyId={companyId} initial={mobileProduct} onSelect={(item) => {
      setMobileProduct(item);
      setMobileEntry({ ...mobileEntry, midwayBase: item?.code === mobileEntry.code ? mobileEntry.midwayBase : undefined, presentation: item?.code === mobileEntry.code ? mobileEntry.presentation : "catalog", code: item?.code || "", description: item?.display_name || "", unitRate: item?.code===mobileEntry.code ? mobileEntry.unitRate : undefined, manual:item?.code===mobileEntry.code?mobileEntry.manual:"", expiry: item?.code === mobileEntry.code ? mobileEntry.expiry : "", lot: item?.code === mobileEntry.code ? mobileEntry.lot : "", expiryMonth: item?.code === mobileEntry.code ? mobileEntry.expiryMonth : undefined, lotMonth: item?.code === mobileEntry.code ? mobileEntry.lotMonth : undefined, previewEdits: undefined });
    }} onClose={() => setMobileEntry(undefined)} onSave={(advance) => {
      if (!mobileProduct?.code || !midwayReady || metadataLoading) return;
      const category = groupFor(mobileEntry,mobileProduct);
      if (category && !mobileEntry.expiry) return;
      if (category && category !== "PH" && !mobileEntry.lot?.trim()) return;
      const code = catalogKey(mobileProduct.code);
      setSavedProducts((previous) => ({ ...previous, [code]: mobileProduct }));
      setEntries((previous) => previous.some((entry) => entry.id === mobileEntry.id)
        ? previous.map((entry) => entry.id === mobileEntry.id ? mobileEntry : entry)
        : [...previous.filter((entry) => entry.code), mobileEntry]);
      const isNew = !lineEntries.some(({ id }) => id === mobileEntry.id);
      const followingId = isNew ? nextId + 1 : nextId;
      if (isNew) setNextId(followingId);
      setHistory(undefined);
      setMobileEntry(advance && lineEntries.length + Number(isNew) < 50 ? blank(followingId) : undefined);
      setMobileProduct(undefined);
    }}>
<div className={styles.numericFields}>
      <label>Cantidad<input data-credit-quantity inputMode="numeric" enterKeyHint="next" required type="number" min="1" step="1" value={mobileEntry.quantity} onChange={(event) => setMobileEntry({ ...mobileEntry, quantity: event.target.value })} /></label>
      <label>Precio (%)<input inputMode="numeric" type="number" min="0" max="100" step="1" value={mobileEntry.percentage ?? defaultCreditPercentage(mobileProduct?.display_name ?? "", mobileEntry.reason)}
        onChange={(event) => setMobileEntry({ ...mobileEntry, percentage: event.target.value })} /></label>
      <label>P. unitario<input type="number" min="0" step="0.01" inputMode="decimal" value={mobileEntry.unitRate ?? ""} onChange={(event) => setMobileEntry({ ...mobileEntry, unitRate: event.target.value, previewEdits: undefined })} /></label>
</div>
<div className={styles.presentationFields}>
      <label>Presentación<select value={mobileEntry.presentation} onChange={(event) => setMobileEntry({ ...mobileEntry, presentation: event.target.value as CreditPresentation })}>
        <option value="catalog">{catalogPresentation(mobileProduct?.sale_unit)}</option>
        {Object.entries(presentations).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Motivo<select value={mobileEntry.reason} onChange={(event) => setMobileEntry({ ...mobileEntry, reason: event.target.value as CreditReason })}>
        <option value="expired">Vencido</option><option value="damage">Dañado</option>
      </select></label>
</div>
      {reportFields(mobileEntry, (changes) => setMobileEntry({ ...mobileEntry, ...changes }), mobileProduct, true, true)}
    </MobileCreditProduct>}
    <div className={`table-scroll ${styles.desktop}`}><table className={styles.items}>
      <colgroup><col className={styles.code} /><col /><col className={styles.quantity} /><col className={styles.presentation} />
        <col className={styles.reason} /><col className={styles.percent} /><col className={styles.action} /></colgroup>
      <thead><tr>{["Item", "Description", "Cantidad", "Presentación", "Motivo", "Precio (%)", "Acción"].map((name) => <th scope="col" key={name}>{name}</th>)}</tr></thead>
      <tbody>{entries.map((entry) => <Fragment key={entry.id}><tr onKeyDown={(event) => advanceLine(event, entry)}>
        <td><input id={`${tabsId}-code-${entry.id}`} aria-label="Código del producto" inputMode="numeric" autoComplete="off" disabled={busy} value={entry.code}
          onChange={(event) => {
            const code = formatItemCode(event.target.value, entry.code);
            setDescriptionSearch(undefined); setMatches([]);
            setCodeLookup({ id: entry.id, code });
            change(entry.id, { code });
          }} /></td>
        <td><input id={`${tabsId}-description-${entry.id}`} aria-label={`Buscar producto por descripción, línea ${entry.id}`}
          list={`${tabsId}-products-${entry.id}`} autoComplete="off" disabled={busy} placeholder="Nombre, código, UPC o Internal ID"
          value={descriptionSearch?.id === entry.id ? descriptionSearch.term : products[catalogKey(entry.code)]?.display_name ?? ""}
          onChange={(event) => {
            const term = event.target.value;
            const selected = matches.find((item) => term === `${item.display_name} · ${item.code}`);
            setMatches([]); setDescriptionStatus("");
            if (selected?.code) {
              const code = selected.code;
              setProducts((previous) => ({ ...previous, [code]: selected }));
              change(entry.id, { code, presentation: "catalog" }); setDescriptionSearch(undefined); focusQuantity(entry.id);
            } else {
              if (descriptionSearch?.id !== entry.id) change(entry.id, { code: "" });
              setDescriptionSearch({ id: entry.id, term });
            }
          }} />
          <datalist id={`${tabsId}-products-${entry.id}`}>
            {descriptionSearch?.id === entry.id && matches.map((item) =>
              <option key={item.code} label={purchaseLabel(item)} value={`${item.display_name} · ${item.code}`} />)}
          </datalist>
          {products[catalogKey(entry.code)] && <small>{purchaseLabel(products[catalogKey(entry.code)])}</small>}
          {descriptionSearch?.id === entry.id && descriptionStatus && <small role="status">{descriptionStatus}</small>}
        </td>
        <td><input id={`${tabsId}-quantity-${entry.id}`} aria-label={t("Cantidad", "Quantity")} type="number" inputMode="numeric" min="1" required disabled={busy} value={entry.quantity}
          onChange={(event) => change(entry.id, { quantity: event.target.value })} /></td>
        <td><select aria-label="Presentación" value={entry.presentation} disabled={busy} onChange={(event) => change(entry.id, { presentation: event.target.value as CreditPresentation })}>
          <option value="catalog">{catalogPresentation((savedProducts[catalogKey(entry.code)] ?? products[catalogKey(entry.code)])?.sale_unit)}</option>
          {Object.entries(presentations).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></td>
        <td><select aria-label="Motivo" value={entry.reason} disabled={busy} onChange={(event) => change(entry.id, { reason: event.target.value as CreditReason })}>
          <option value="expired">Vencido</option><option value="damage">Dañado</option>
        </select></td>
        <td><input aria-label={`Porcentaje del precio, línea ${entry.id}`} type="number" min="0" max="100" step="1" disabled={busy}
          value={entry.percentage ?? defaultCreditPercentage(products[catalogKey(entry.code)]?.display_name ?? "", entry.reason)}
          onChange={(event) => change(entry.id, { percentage: event.target.value })}
          onBlur={() => { if (entry.percentage === "") change(entry.id, { percentage: undefined }); }} /></td>
        <td><div className={styles.rowActions}>
          <ActionTooltip label="Quitar línea"><button className="secondary" type="button" disabled={busy || entries.length === 1} aria-label={`Quitar línea ${entry.id}`}
            onClick={() => setEntries((previous) => previous.filter((item) => item.id !== entry.id))}><Icon name="trash" /></button></ActionTooltip>
          {entry === entries.at(-1) && <ActionTooltip label="Agregar producto"><button className="secondary" type="button" disabled={busy || entries.length >= 50}
            aria-label="Agregar producto" onClick={() => addLine()}><Icon name="plus" /></button></ActionTooltip>}
        </div></td>
      </tr>
      {groupFor(entry) && <tr className={styles.metadataRow} data-metadata="true" onKeyDown={(event) => advanceLine(event, entry)}>
        <td colSpan={7}>{reportFields(entry, (changes) => change(entry.id, changes), undefined, true)}</td>
      </tr>}</Fragment>)}</tbody>
    </table></div>
    <div className={styles.creditActions}>
      <button type="button" className="secondary" disabled={busy || metadataLoading || historyFailed || !primary || !date || !po.trim() || !lineEntries.length}
        onClick={() => void saveDraft()}><Icon name="save" /> <span className={styles.fullTab}>Guardar crédito</span><span className={styles.shortTab}>Guardar</span></button>
      <button type="button" className="secondary" disabled={busy} onClick={() => {
        if (draftId) { startDraft(); setSection("saved"); }
        else startDraft();
      }}><Icon name="close" /> Cancelar</button>
      <button type="button" disabled={busy || metadataLoading || !primary || !date || !po.trim() || !lineEntries.length || lineEntries.some((entry) => !products[catalogKey(entry.code)])}
        onClick={() => void load()}><Icon name="view" /> <span className={styles.fullTab}>Consultar y previsualizar</span><span className={styles.shortTab}>Vista previa</span></button>
    </div>
    </fieldset>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    </div>
    <aside className={styles.preview} aria-label="Vista previa">
      <div className={styles.previewHeading}>
        <h3>Vista previa</h3>
        {draftId && <button type="button" className="secondary" disabled={busy || editingSent} onClick={() => editDraft()}><Icon name="edit" /> Editar</button>}
      </div>
      {consulting ? <p className={styles.loading} role="status"><span aria-hidden="true" />{progress || "Consultando historial en EVA…"}</p> : !reviewed ? <p>Consulta los productos para calcular el crédito.</p> : <>
        <div className="table-scroll"><table className={styles.previewTable}>
          <colgroup><col className={styles.previewCodeCol} /><col className={styles.previewQuantityCol} /><col />
            <col className={styles.previewRateCol} /><col className={styles.previewAmountCol} /></colgroup>
          <thead><tr>{["Código", "Cant.", "Descripción", "P. unit.", "Importe"].map((label) =>
            <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{reviewed.map(({ entry, result, preview }) => {
            if (result.status !== "ready") return null;
            const revise = (key: keyof CreditPreviewEdits, value: string) =>
              change(entry.id, { previewEdits: { ...entry.previewEdits, [key]: value } });
            const fixedMidway = midwayItem(entry.code)?.fixed_report_price === true;
            const needsReview = preview?.needsReview ?? result.needsReview;
            return <tr key={entry.id} className={needsReview ? styles.review : undefined}>
              <th scope="row">{entry.code}</th>
              <td><input className={styles.previewQuantity} aria-label={`Cantidad en piezas de ${entry.code}`}
                type="number" inputMode="numeric" min="1" step="1" disabled={busy || locked}
                value={entry.previewEdits?.quantity ?? result.pieces} onChange={(event) => revise("quantity", event.target.value)} /></td>
              <td><textarea className={styles.previewDescription} rows={1} aria-label={`Descripción de ${entry.code}`}
                maxLength={1000} disabled={busy || locked || fixedMidway}
                value={(fixedMidway ? undefined : entry.previewEdits?.description) ?? result.description.replace(/^\[REVISAR PRECIO Y UNIDAD\]\s*/, "")}
                onChange={(event) => revise("description", event.target.value)} />
                {needsReview && <small>Confirma la cantidad en piezas y escribe el precio unitario final.</small>}</td>
              <td><input className={styles.previewRate} aria-label={`Precio unitario de ${entry.code}`}
                inputMode="decimal" disabled={busy || locked || fixedMidway} value={fixedMidway ? (result.rateCents / 100).toFixed(2) : entry.previewEdits?.rate ?? (entry.unitRate || (result.rateCents / 100).toFixed(2))}
                onChange={(event) => revise("rate", event.target.value)} /></td>
              <td>{preview ? money(preview.totalCents) : <small>Revisa los valores</small>}</td>
            </tr>;
          })}</tbody>
        </table></div>
        {reviewed.filter(({ result }) => result.status !== "ready").map(({ entry, result }) => <p key={entry.id}>
          <strong>{entry.code}</strong> · {result.status === "manual-price-pending"
            ? <label>Precio unitario manual<input value={entry.manual} disabled={busy || locked}
                onChange={(event) => change(entry.id, { manual: event.target.value })} /></label>
            : result.status === "percentage-pending" ? "Ingresa un porcentaje entero entre 0 y 100."
            : result.status === "history-error" ? result.error
            : result.status === "not-added" ? "No figura como vendido al cliente ni a las sucursales seleccionadas."
            : result.status === "sale-unit-pending" ? "EVA no pudo determinar cuántas piezas contiene la unidad de venta del catálogo. Revisa Primary Sale Unit y la descripción."
            : "Revisa los datos del artículo, la cantidad o la unidad de venta."}
        </p>)}
        <div className={styles.total}>
          <span>{reviewed.some(({ preview }) => preview?.needsReview) ? "Total provisional" : "Total previsto"}</span>
          <strong>{money(reviewed.reduce((sum, { preview }) => sum + (preview?.totalCents ?? 0), 0))}</strong>
        </div>
        {priceReviewPending && <p role="status">No se pudo verificar la equivalencia del empaque a piezas. Confirma el precio por pieza en las líneas en naranja antes de cargar el borrador en NetSuite.</p>}
        {prepared.length > 0 && omitted > 0 && <p>{historyFailed ? "La vista previa está incompleta. Vuelve a consultar antes de cargar el borrador." : "El borrador incluirá únicamente las líneas con importe válido."}</p>}
        <button type="button" disabled={busy || metadataLoading || !canOpen} onClick={() => void open()}><Icon name="invoice" /> {previouslySent || documentNumber ? "Volver a enviar a NetSuite" : "Cargar borrador en NetSuite"}</button>
      </>}
    </aside>
    </div>
    </>}
    </div>
  </section>;
}
