"use client";

import { usePortalText } from "./account-menu";
import { ProductSalesImport } from "./customer-product-sales";
import { MobileCreditProduct } from "./mobile-credit-product";
import { useEffect, useId, useState, type FormEvent } from "react";
import { message, supabase } from "./client";
import { creditLine, creditMemoItem, editCreditPreview, defaultCreditPercentage, piecesInSaleUnit, type CreditPreviewEdits, type CreditPresentation, type CreditReason } from "./credit-pricing";
import { CreditProductCatalog } from "./credit-product-catalog";
import type { CreditProduct } from "./credit-product-csv";
import { Icon } from "./eva-icon";
import styles from "./credit-workspace.module.css";
import { requestNetSuite } from "./netsuite-bridge";

type Customer = { internal_id: string; fields: Record<string, string | undefined> };
type Sale = { customer: string; customerId?: string; code: string; invoice: string; salesPrice: string; description: string };
type Entry = { id: number; code: string; quantity: string; presentation: CreditPresentation; reason: CreditReason; manual: string; unitRate?: string; description?: string; percentage?: string; previewEdits?: CreditPreviewEdits };
type History = Record<string, { sales: Sale[] } | { error: string }>;
type DraftDetails = { shops: Customer[]; entries: Entry[]; history?: History; products: Record<string, CreditProduct> };
type SavedCredit = { id: string; credit_date: string; po: string; customer_name: string; updated_at: string };
const draftPageSize = 20;
const sections = [
  { id: "draft", icon: "invoice", label: "Nuevo crédito", short: "Nuevo" },
  { id: "catalog", icon: "grid", label: "Catálogo de productos", short: "Catálogo" },
  { id: "saved", icon: "folder", label: "Créditos guardados", short: "Guardados" },
  { id: "history", icon: "sales", label: "Importar historial", short: "Historial" },
] as const;
const blank = (id: number): Entry => ({ id, code: "", quantity: "1", presentation: "piece", reason: "expired", manual: "" });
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
const presentations = { piece: "Unitario", "six-pack": "Six pack", dozen: "Docena", case: "Caja" };
const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const transactionReport = "https://5616726.app.netsuite.com/app/common/search/searchresults.nl?searchid=2474&whence=";
const report = "https://5616726.app.netsuite.com/app/common/search/adhocsearchresults.nl?searchtype=Transaction&searchid=2869&scrollid=2869";

export function CreditWorkspace({ companyId }: { companyId: string }) {
  const t = usePortalText();
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<Customer[]>([]);
  const [shops, setShops] = useState<Customer[]>([]);
  const [entries, setEntries] = useState([blank(1)]);
  const [nextId, setNextId] = useState(2);
  const tabsId = useId();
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
  const [section, setSection] = useState<(typeof sections)[number]["id"]>("draft");
  const [draftId, setDraftId] = useState<string>();
  const [saved, setSaved] = useState<SavedCredit[]>([]);
  const [savedQuery, setSavedQuery] = useState("");
  const [savedPage, setSavedPage] = useState(0);
  const [moreSaved, setMoreSaved] = useState(false);
  const [savedProducts, setSavedProducts] = useState<Record<string, CreditProduct>>({});
  const [mobileEntry, setMobileEntry] = useState<Entry>();
  const [mobileProduct, setMobileProduct] = useState<CreditProduct>();
  const lineEntries = entries.filter((entry) => entry.code.trim());
  const [catalogProducts, setProducts] = useState<Record<string, CreditProduct>>({});
  const products = { ...savedProducts, ...catalogProducts };
  const [catalogVersion, setCatalogVersion] = useState(0);
  const codesKey = [...new Set(entries.map((entry) => catalogKey(entry.code)).filter(Boolean))].sort().join("\n");
  useEffect(() => {
    let active = true;
    if (!codesKey) { setProducts({}); return; }
    const timer = setTimeout(() => {
      void supabase!.from("credit_products").select("code,display_name,sale_unit,base_price")
        .eq("company_id", companyId).in("code", codesKey.split("\n")).then((result) => {
          if (!active) return;
          if (result.error) { setError(result.error.message); setProducts({}); }
          else setProducts(Object.fromEntries((result.data as CreditProduct[]).flatMap((product) => product.code ? [[product.code, product]] : [])));
        });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [companyId, codesKey, catalogVersion]);
  useEffect(() => {
    const term = descriptionSearch?.term.trim() ?? "";
    if (term.length < 2) return;
    let current = true;
    const timer = setTimeout(async () => {
      const pattern = term.replace(/[%_\\]/g, "\\$&");
      try {
        const { data, error } = await supabase!.from("credit_products")
          .select("code,display_name,sale_unit,base_price").eq("company_id", companyId)
          .not("code", "is", null).ilike("display_name", `%${pattern}%`)
          .order("display_name").order("code").limit(30);
        if (error) throw error;
        if (!current) return;
        setMatches(data as CreditProduct[]);
        setDescriptionStatus(data.length ? "" : "Sin coincidencias");
      } catch {
        if (current) setDescriptionStatus("No se pudo buscar en el catálogo");
      }
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [companyId, descriptionSearch, catalogVersion]);
  useEffect(() => {
    if (section !== "saved") return;
    let current = true;
    const offset = savedPage * draftPageSize;
    let request = supabase!.from("credit_drafts").select("id,credit_date,po,customer_name,updated_at").eq("company_id", companyId);
    const filter = savedQuery.trim().replace(/[(),"]/g, "").replace(/[%_\\]/g, "\\$&");
    if (filter) request = request.or(`po.ilike.%${filter}%,customer_name.ilike.%${filter}%`);
    void request.order("updated_at", { ascending: false }).order("id", { ascending: false })
      .range(offset, offset + draftPageSize).then(({ data, error }) => {
        if (!current) return;
        if (error) setError(error.message);
        else { setSaved(data.slice(0, draftPageSize)); setMoreSaved(data.length > draftPageSize); }
      });
    return () => { current = false; };
  }, [companyId, section, savedPage, savedQuery]);

  const primary = shops[0];
  const location = primary?.fields["Customer Location"] || "";

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const result = await supabase!.rpc("credit_customer_choices", { target_company: companyId, term: query.trim() });
      if (result.error) throw new Error(result.error.message);
      setCandidates((result.data ?? []) as Customer[]);
      setNotice(result.data?.length ? "" : "No se encontraron clientes.");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  function change(id: number, changes: Partial<Entry>) {
    setEntries((previous) => previous.map((entry) => {
      if (entry.id !== id) return entry;
      return { ...entry, previewEdits: undefined, ...changes };
    }));
    if ("code" in changes) setHistory(undefined);
  }

  async function saveDraft() {
    if (!primary || !date || !po.trim() || !lineEntries.length) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const details: DraftDetails = { shops, entries: lineEntries, history,
        products: Object.fromEntries(lineEntries.flatMap(({ code }) => products[catalogKey(code)] ? [[catalogKey(code), products[catalogKey(code)]]] : [])) };
      const values = { credit_date: date, po: po.trim(), customer_name: customerName(primary), details, updated_at: new Date().toISOString() };
      const table = supabase!.from("credit_drafts");
      const result = await (draftId ? table.update(values).eq("company_id", companyId).eq("id", draftId)
        : table.insert({ ...values, company_id: companyId })).select("id").single();
      if (result.error) throw new Error(result.error.message);
      setDraftId(result.data.id);
      setNotice("Crédito guardado.");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  async function restoreDraft(id: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await supabase!.from("credit_drafts").select("credit_date,po,details").eq("company_id", companyId).eq("id", id).single();
      if (result.error) throw new Error(result.error.message);
      const details = result.data.details as DraftDetails;
      setDate(result.data.credit_date); setPo(result.data.po); setShops(details.shops);
      setEntries(details.entries); setNextId(Math.max(0, ...details.entries.map((entry) => entry.id)) + 1);
      setProducts({}); setSavedProducts(details.products); setHistory(details.history);
      setDraftId(id); setCandidates([]); setQuery(""); setDescriptionSearch(undefined); setSection("draft");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  function startDraft() {
    setDraftId(undefined); setPo(""); setDate(new Date().toLocaleDateString("sv-SE"));
    setShops([]); setEntries([blank(1)]); setNextId(2); setProducts({}); setSavedProducts({});
    setHistory(undefined); setQuery(""); setCandidates([]); setDescriptionSearch(undefined);
    setNotice(""); setError(""); setSection("draft");
  }

  async function load() {
    setBusy(true); setConsulting(true); setProgress(""); setError(""); setNotice(""); setHistory(undefined);
    try {
      const lookup = async (customerIds: string[] | null, code: string) => {
        const sales: Sale[] = [];
        for (let offset = 0; ; offset += 250) {
          const { data, error } = await supabase!.rpc("read_eva_credit_product_sales", {
            target_company: companyId, product_code: code, customer_ids: customerIds, page_offset: offset,
          });
          if (error) throw new Error(error.message);
          sales.push(...data.map((row: { customer: string; customer_id: string; code: string; invoice: string; description: string; sales_price: string | number }) => ({
            customer: row.customer, customerId: row.customer_id, code: row.code, invoice: row.invoice,
            description: row.description, salesPrice: String(row.sales_price),
          })));
          if (data.length < 250) return sales;
        }
      };
      const results = new Map<string, { sales: Sale[] } | { error: string }>();
      const uniqueCodes = [...new Set(lineEntries.map((entry) => catalogKey(entry.code)))];
      for (const [index, code] of uniqueCodes.entries()) {
        setProgress(`Consultando ${code} (${index + 1}/${uniqueCodes.length})…`);
        try {
          const found = await lookup(shops.map((shop) => shop.internal_id), code);
          const isPH = products[code]?.display_name?.trimStart().startsWith("PH");
          results.set(code, { sales: found.length || !isPH ? found : await lookup(null, code) });
        } catch (reason) {
          results.set(code, { error: message(reason) });
        }
      }
      setHistory(Object.fromEntries(results));
      setNotice("");
    } catch (reason) { setError(message(reason)); setNotice(""); }
    finally { setConsulting(false); setBusy(false); }
  }

  const reviewed = history && lineEntries.map((entry) => {
    const lookup = history[catalogKey(entry.code)];
    if (lookup && "error" in lookup) {
      return { entry, result: { status: "history-error", error: lookup.error } as const, preview: null };
    }
    const matching = lookup?.sales ?? [];
    const product = draftId ? savedProducts[catalogKey(entry.code)] ?? products[catalogKey(entry.code)] : products[catalogKey(entry.code)];
    const displayName = product?.display_name ?? "";
    const saleUnit = product?.sale_unit ?? "";
    const pieces = piecesInSaleUnit(saleUnit, displayName);
    const result = creditLine({
      code: catalogKey(entry.code), displayName, description: entry.description || displayName,
      reason: entry.reason, percentage: entry.percentage ? Number(entry.percentage) : undefined, quantity: Number(entry.quantity), presentation: entry.presentation,
      piecesPerPackage: caseUnit.test(saleUnit) || !product?.sale_unit ? pieces ?? undefined : undefined,
      customerIds: shops.map((shop) => shop.internal_id), manualUnitPrice: entry.manual,
      catalogPrice: product?.base_price == null ? undefined : String(product.base_price), catalogPieces: pieces, catalogSoldByCase: caseUnit.test(saleUnit),
    }, matching.map((row) => ({
      ...row,
      customerId: row.customerId ?? shops.find((shop) => customerName(shop).localeCompare(row.customer, undefined, { sensitivity: "base" }) === 0)?.internal_id ?? row.customer,
      piecesPerSaleUnit: piecesInSaleUnit(saleUnit, displayName, row.description),
    })));
    const preview = result.status === "ready" ? editCreditPreview(result, { rate: entry.unitRate || undefined, ...entry.previewEdits }) : null;
    return { entry, result, preview };
  });
  const prepared = reviewed?.flatMap(({ preview }) => preview ? [creditMemoItem(preview)] : []) ?? [];
  const canOpen = !!date && !!primary && !!location && !!po.trim() && prepared.length > 0;
  const omitted = (reviewed?.length ?? 0) - prepared.length;

  async function open() {
    if (!canOpen || !primary) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await requestNetSuite<{ inserted: number }>({ type: "eva-credit-draft-dated", draft: {
        customerId: primary.internal_id, location, date, po: po.trim(), lines: prepared,
      } });
      setNotice(`Se cargaron ${result.inserted} líneas.${omitted ? ` Quedaron fuera ${omitted} líneas sin datos válidos.` : ""} Revisa el formulario en NetSuite antes de guardarlo.`);
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  return <section className="card">
    <h2>{t("Créditos y Retornos", "Credits and returns")}</h2>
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
        }} aria-label={label}><Icon name={icon} /><span className={styles.fullTab}>{label}</span><span className={styles.shortTab}>{short}</span></button>)}
    </div>
    <div role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${section}`}>
    {section === "history" ? <ProductSalesImport companyId={companyId} /> : section === "catalog" ? <CreditProductCatalog companyId={companyId} onUpdate={() => {
      setCatalogVersion((value) => value + 1); setHistory(undefined);
    }} /> : section === "saved" ? <section className={styles.saved} aria-label="Créditos guardados">
      {error && <p role="alert">{error}</p>}
      <label>Cliente o PO<input type="search" value={savedQuery} maxLength={100} onChange={(event) => { setSavedQuery(event.target.value); setSavedPage(0); }} /></label>
      {!saved.length ? <p>No hay créditos guardados en esta página.</p> : <ul>{saved.map((item) => <li key={item.id}>
        <div className={styles.rowText}><strong title={item.customer_name}>{item.customer_name}</strong><small>{item.credit_date} · PO {item.po}</small></div>
        <button type="button" className="secondary" disabled={busy} aria-label="Abrir crédito" onClick={() => void restoreDraft(item.id)}><Icon name="view" /><span className={styles.desktop}>Abrir crédito</span></button>
      </li>)}</ul>}
      <div className="row">
        <button type="button" className="secondary" disabled={!savedPage || busy} onClick={() => setSavedPage(savedPage - 1)}>Anterior</button>
        <button type="button" className="secondary" disabled={!moreSaved || busy} onClick={() => setSavedPage(savedPage + 1)}>Siguiente</button>
      </div>
    </section> : <>
    {draftId && <button type="button" className="secondary" disabled={busy} onClick={startDraft}>Crear otro crédito</button>}
    <header className={styles.header}>
      <div className={styles.fields}>
        <label><span><Icon name="calendar" /> {t("Fecha", "Date")}</span><input type="date" value={date} onChange={(event) => setDate(event.target.value)} required disabled={busy} /></label>
        <label><span><Icon name="invoice" /> PO #</span><input value={po} onChange={(event) => setPo(event.target.value)} maxLength={100} disabled={busy} /></label>
      </div>
      <div className={styles.selected}>
        {shops.length > 0 && <ul className={styles.shops}>{shops.map((shop, index) => <li key={shop.internal_id}>
          <span><small>{index === 0 ? "Principal" : "Sucursal"}</small> {customerName(shop)}</span>
          <button className="secondary" type="button" aria-label={`Quitar ${customerName(shop)}`} disabled={busy} onClick={() => {
            setShops((previous) => index === 0 ? [] : previous.filter((item) => item.internal_id !== shop.internal_id));
            setHistory(undefined);
          }}><Icon name="close" /></button>
        </li>)}</ul>}
        {location && <small>{location}</small>}
      </div>
      <div className={styles.customer}>
        <form className={styles.search} onSubmit={search}>
          <input aria-label={primary ? "Buscar sucursal" : "Buscar cliente principal"} placeholder={primary ? "Buscar sucursal" : "Buscar cliente principal"}
            value={query} onChange={(event) => { setQuery(event.target.value); setCandidates([]); }} maxLength={100} required />
          <button disabled={busy || query.trim().length < 2}><Icon name="search" /> {t("Buscar", "Search")}</button>
        </form>
        {candidates.length > 0 && <ul className={styles.candidates}>{candidates.map((item) => <li key={item.internal_id}>
          <button className="secondary" type="button" disabled={busy || shops.length >= 10 || shops.some((shop) => shop.internal_id === item.internal_id)}
            onClick={() => { setShops((previous) => [...previous, item]); setHistory(undefined); setCandidates([]); setQuery(""); }}>
            {customerName(item)}
          </button>
        </li>)}</ul>}
      </div>
    </header>
    <div className={styles.columns}>
    <div className={styles.editor}>
    <div className={styles.mobileItems}>
      {lineEntries.length > 0 && <ul>{lineEntries.map((entry) => <li key={entry.id}>
        <div className={styles.rowText}><strong title={entry.description || products[catalogKey(entry.code)]?.display_name || entry.code}>{entry.description || products[catalogKey(entry.code)]?.display_name || entry.code}</strong>
        <small>{entry.code} · {entry.quantity} · {entry.presentation === "other" ? "Otra" : presentations[entry.presentation]}</small></div>
        <div className={styles.rowActions}>
          <button type="button" className="secondary" disabled={busy} aria-label="Editar producto" onClick={() => {
            setMobileEntry(entry); setMobileProduct(products[catalogKey(entry.code)]);
          }}><Icon name="edit" /></button>
          <button type="button" className="secondary" disabled={busy} aria-label={`Quitar ${entry.code}`} onClick={() => {
            setEntries((previous) => previous.length === 1 ? [blank(entry.id)] : previous.filter((item) => item.id !== entry.id));
            setHistory(undefined);
          }}><Icon name="trash" /></button>
        </div>
      </li>)}</ul>}
      <button className="secondary" type="button" disabled={busy || lineEntries.length >= 50} onClick={() => {
        setMobileProduct(undefined); setMobileEntry(blank(nextId));
      }}><Icon name="plus" /> Agregar producto</button>
    </div>
    {mobileEntry && <MobileCreditProduct companyId={companyId} initial={mobileProduct} onSelect={(item) => {
      setMobileProduct(item);
      setMobileEntry({ ...mobileEntry, code: item?.code || "", description: item?.display_name || "", previewEdits: undefined });
    }} onClose={() => setMobileEntry(undefined)} onSave={() => {
      if (!mobileProduct?.code) return;
      const code = catalogKey(mobileProduct.code);
      setSavedProducts((previous) => ({ ...previous, [code]: mobileProduct }));
      setEntries((previous) => previous.some((entry) => entry.id === mobileEntry.id)
        ? previous.map((entry) => entry.id === mobileEntry.id ? mobileEntry : entry)
        : [...previous.filter((entry) => entry.code), mobileEntry]);
      if (mobileEntry.id === nextId) setNextId(nextId + 1);
      setHistory(undefined); setMobileEntry(undefined); setMobileProduct(undefined);
    }}>
      <label>Descripción<input maxLength={500} value={mobileEntry.description ?? mobileProduct?.display_name ?? ""} onChange={(event) => setMobileEntry({ ...mobileEntry, description: event.target.value })} /></label>
      <label>Cantidad<input required type="number" min="1" step="1" value={mobileEntry.quantity} onChange={(event) => setMobileEntry({ ...mobileEntry, quantity: event.target.value })} /></label>
      <label>Presentación<select value={mobileEntry.presentation} onChange={(event) => setMobileEntry({ ...mobileEntry, presentation: event.target.value as CreditPresentation })}>
        {Object.entries(presentations).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Motivo<select value={mobileEntry.reason} onChange={(event) => setMobileEntry({ ...mobileEntry, reason: event.target.value as CreditReason })}>
        <option value="expired">Vencido</option><option value="damage">Dañado</option>
      </select></label>
      <label>Precio (%)<input type="number" min="0" max="100" step="1" value={mobileEntry.percentage ?? defaultCreditPercentage(mobileProduct?.display_name ?? "", mobileEntry.reason)}
        onChange={(event) => setMobileEntry({ ...mobileEntry, percentage: event.target.value })} /></label>
      <label>Precio unitario final (opcional)<input type="number" min="0" step="0.01" inputMode="decimal" value={mobileEntry.unitRate ?? ""} onChange={(event) => setMobileEntry({ ...mobileEntry, unitRate: event.target.value, previewEdits: undefined })} /></label>
    </MobileCreditProduct>}
    <div className={`table-scroll ${styles.desktop}`}><table className={styles.items}>
      <colgroup><col className={styles.code} /><col /><col className={styles.quantity} /><col className={styles.presentation} />
        <col className={styles.reason} /><col className={styles.percent} /><col className={styles.action} /></colgroup>
      <thead><tr>{["Item", "Description", "Cantidad", "Presentación", "Motivo", "Precio (%)", "Acción"].map((name) => <th scope="col" key={name}>{name}</th>)}</tr></thead>
      <tbody>{entries.map((entry) => <tr key={entry.id}>
        <td><input aria-label="Código del producto" inputMode="numeric" autoComplete="off" disabled={busy} value={entry.code}
          placeholder="12-0291" onChange={(event) => { setDescriptionSearch(undefined); setMatches([]); change(entry.id, { code: formatItemCode(event.target.value, entry.code) }); }} /></td>
        <td><input aria-label={`Buscar producto por descripción, línea ${entry.id}`}
          list={`${tabsId}-products-${entry.id}`} autoComplete="off" disabled={busy} placeholder="Buscar por nombre"
          value={descriptionSearch?.id === entry.id ? descriptionSearch.term : products[catalogKey(entry.code)]?.display_name ?? ""}
          onChange={(event) => {
            const term = event.target.value;
            const selected = matches.find((item) => term === `${item.display_name} · ${item.code}`);
            setMatches([]); setDescriptionStatus("");
            if (selected?.code) {
              const code = selected.code;
              setProducts((previous) => ({ ...previous, [code]: selected }));
              change(entry.id, { code }); setDescriptionSearch(undefined);
            } else {
              if (descriptionSearch?.id !== entry.id) change(entry.id, { code: "" });
              setDescriptionSearch({ id: entry.id, term });
            }
          }} />
          <datalist id={`${tabsId}-products-${entry.id}`}>
            {descriptionSearch?.id === entry.id && matches.map((item) =>
              <option key={item.code} value={`${item.display_name} · ${item.code}`} />)}
          </datalist>
          {descriptionSearch?.id === entry.id && descriptionStatus && <small role="status">{descriptionStatus}</small>}
        </td>
        <td><input aria-label={t("Cantidad", "Quantity")} type="number" min="1" disabled={busy} value={entry.quantity}
          onChange={(event) => change(entry.id, { quantity: event.target.value })} /></td>
        <td><select aria-label="Presentación" value={entry.presentation} disabled={busy} onChange={(event) => change(entry.id, { presentation: event.target.value as CreditPresentation })}>
          {Object.entries(presentations).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></td>
        <td><select aria-label="Motivo" value={entry.reason} disabled={busy} onChange={(event) => change(entry.id, { reason: event.target.value as CreditReason })}>
          <option value="expired">Vencido</option><option value="damage">Dañado</option>
        </select></td>
        <td><input aria-label={`Porcentaje del precio, línea ${entry.id}`} type="number" min="0" max="100" step="1" disabled={busy}
          value={entry.percentage ?? defaultCreditPercentage(products[catalogKey(entry.code)]?.display_name ?? "", entry.reason)}
          onChange={(event) => change(entry.id, { percentage: event.target.value })}
          onBlur={() => { if (entry.percentage === "") change(entry.id, { percentage: undefined }); }} /></td>
        <td><button className="secondary" type="button" disabled={busy || entries.length === 1} aria-label={`Quitar línea ${entry.id}`} title="Quitar línea"
          onClick={() => setEntries((previous) => previous.filter((item) => item.id !== entry.id))}><Icon name="trash" /></button></td>
      </tr>)}</tbody>
    </table></div>
    <div className="row">
      <button className={`secondary ${styles.desktop}`} type="button" disabled={busy || entries.length >= 50} onClick={() => {
        setEntries((previous) => [...previous, blank(nextId)]); setNextId(nextId + 1); setHistory(undefined);
      }}><Icon name="plus" /> Agregar producto</button>
      <button type="button" disabled={busy || !primary || !lineEntries.length || lineEntries.some((entry) => !products[catalogKey(entry.code)])}
        onClick={() => void load()}><Icon name="view" /> Consultar y previsualizar</button>
      <button type="button" className="secondary" disabled={busy || !primary || !date || !po.trim() || !lineEntries.length}
        onClick={() => void saveDraft()}><Icon name="save" /> Guardar crédito</button>
      <a href={transactionReport} target="_blank" rel="noreferrer">{t("Abrir facturas y créditos en NetSuite", "Open invoices and credits in NetSuite")}</a>
      <a href={report} target="_blank" rel="noreferrer">{t("Abrir historial de precios", "Open price history")}</a>
    </div>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    </div>
    <aside className={styles.preview} aria-label="Vista previa">
      <h3>Vista previa</h3>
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
            const needsReview = preview?.needsReview ?? result.needsReview;
            return <tr key={entry.id} className={needsReview ? styles.review : undefined}>
              <th scope="row">{entry.code}</th>
              <td><input className={styles.previewQuantity} aria-label={`Cantidad en piezas de ${entry.code}`}
                type="number" min="1" step="1" disabled={busy}
                value={entry.previewEdits?.quantity ?? result.pieces} onChange={(event) => revise("quantity", event.target.value)} /></td>
              <td><textarea className={styles.previewDescription} rows={2} aria-label={`Descripción de ${entry.code}`}
                maxLength={1000} disabled={busy}
                value={entry.previewEdits?.description ?? result.description.replace(/^\[REVISAR PRECIO Y UNIDAD\]\s*/, "")}
                onChange={(event) => revise("description", event.target.value)} />
                {needsReview && <small>Revisa el precio por pieza y la cantidad.</small>}</td>
              <td><input className={styles.previewRate} aria-label={`Precio unitario de ${entry.code}`}
                inputMode="decimal" disabled={busy} value={entry.previewEdits?.rate ?? (entry.unitRate || (result.rateCents / 100).toFixed(2))}
                onChange={(event) => revise("rate", event.target.value)} /></td>
              <td>{preview ? money(preview.totalCents) : <small>Revisa los valores</small>}</td>
            </tr>;
          })}</tbody>
        </table></div>
        {reviewed.filter(({ result }) => result.status !== "ready").map(({ entry, result }) => <p key={entry.id}>
          <strong>{entry.code}</strong> · {result.status === "manual-price-pending"
            ? <label>Precio unitario manual<input value={entry.manual} disabled={busy}
                onChange={(event) => change(entry.id, { manual: event.target.value })} /></label>
            : result.status === "percentage-pending" ? "Ingresa un porcentaje entero entre 0 y 100."
            : result.status === "history-error" ? result.error
            : result.status === "not-added" ? "No figura como vendido al cliente ni a las sucursales seleccionadas."
            : "Revisa los datos del artículo, la cantidad o la unidad de venta."}
        </p>)}
        <div className={styles.total}>
          <span>{reviewed.some(({ preview }) => preview?.needsReview) ? "Total provisional" : "Total previsto"}</span>
          <strong>{money(reviewed.reduce((sum, { preview }) => sum + (preview?.totalCents ?? 0), 0))}</strong>
        </div>
        {prepared.length > 0 && omitted > 0 && <p>El borrador incluirá únicamente las líneas con importe válido.</p>}
        <button type="button" disabled={busy || !canOpen} onClick={() => void open()}><Icon name="invoice" /> Cargar borrador en NetSuite</button>
      </>}
    </aside>
    </div>
    </>}
    </div>
  </section>;
}
