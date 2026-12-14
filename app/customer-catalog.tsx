"use client";

import { InternalTab } from "./internal-tab";

import { CustomerCommercialToday, CustomerProductSales } from "./customer-product-sales";

import { usePortalText } from "./account-menu";
import { DashboardMetrics, Loading } from "./dashboard-ui";
import { ExternalLink, Store, Pencil } from "lucide-react";
import styles from "./customer-catalog.module.css";
import { transactionLink } from "./document-links";
import { CustomerFinances, type DriverFinanceStop } from "./customer-finances";
import { CustomerRow, DataTable } from "./executive-components";
import { CustomerCue, CustomerSummary } from "./customer-cue";
import { Icon } from "./eva-icon";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { action, message, supabase } from "./client";
import { FollowupCalendar, FollowupDialog } from "./followup";

export type Customer = { internal_id: string; overdue_count?: number; overdue_cents?: number; oldest_due?: string; fields: Record<string, string | number | boolean | null> };
type Totals = { created: number; updated: number; unchanged: number };
type History = { id: string; file_name: string; imported_at: string; created_count: number; updated_count: number; unchanged_count: number };
const PAGE_SIZE = 25;
const emptyFilters = { location: "", route: "", seller: "", terms: "" };
const filterLabels = emptyFilters;
type FilterOptions = Record<keyof typeof emptyFilters, string[]>;

function Summary({ totals }: { totals: Totals }) {
  const t = usePortalText();
  return <p>Nuevos <strong>{totals.created}</strong> · Actualizados <strong>{totals.updated}</strong> · Sin cambios <strong>{totals.unchanged}</strong></p>;
}

export function CustomerCatalog({ company, token, user, mode, catalogRevision = 0, profile, view = "both" }: {
  company: { id: string; netsuite_account: string | null }; token: string; user: string;
  mode: "business" | "employee" | "sales" | "shared"; catalogRevision?: number; profile?: ReactNode; view?: "both" | "clients" | "agenda";
}) {
  const t = usePortalText();
  const id = company.id;
  const [shared, setShared] = useState(mode === "shared");
  const [followup, setFollowup] = useState<{ internal_id: string; name: string; phone?: string | null } | "global">();
  const [revision, setRevision] = useState(0);
  const [agendaDate, setAgendaDate] = useState<string>();
  const [newEventDate, setNewEventDate] = useState<string>();
  const [account, setAccount] = useState(company.netsuite_account || "");
  const [savedAccount, setSavedAccount] = useState(account);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(emptyFilters);
  const [options, setOptions] = useState<FilterOptions>();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [customerTableSort, setCustomerTableSort] = useState<{ key: "name" | "route" | "location" | "phone" | "terms" | "overdue" | "salesrep"; direction: "asc" | "desc" }>({ key: "overdue", direction: "desc" });
  const [overdueDays, setOverdueDays] = useState(0);
  const [mobileFilters, setMobileFilters] = useState(false);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [portfolioMetrics, setPortfolioMetrics] = useState<Record<string, {
    balance: number | null; overdue: number | null; invoice_count: number | null;
    credit: number | null; credit_count: number | null; discount: number | null;
    last_purchase: string | null; followup_pending: boolean;
  }>>({});
  const [history, setHistory] = useState<History[]>([]);
  const [detail, setDetail] = useState<Customer>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [paging, setPaging] = useState(false);
  const [metrics, setMetrics] = useState<{ customers: number; locations: number; routes: number; withoutSeller: number }>();
  const portfolioIds = useMemo(() => mode === "sales" ? customers.map(({internal_id}) => internal_id).slice(0,26) : [], [customers,mode]);
  useEffect(() => {
    setPortfolioMetrics({});
    if (!portfolioIds.length) return;
    const controller = new AbortController();
    void supabase!.rpc("eva_seller_customer_metrics", { c: id, customers: portfolioIds })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (!controller.signal.aborted && !error) setPortfolioMetrics(Object.fromEntries(
          (data ?? []).map((row: {customer_id: string}) => [row.customer_id,row])));
      });
    return () => controller.abort();
  }, [id, portfolioIds]);

  const loadCustomers = useCallback(async (signal: AbortSignal) => {
    setError("");
    const generic = () => supabase!.rpc("filtered_customer_catalog", {
      target_company: id, query_text: search, page_number: page, shared_catalog: shared,
      filter_location: filters.location, filter_route: filters.route, filter_seller: filters.seller, filter_terms: filters.terms,
    }).abortSignal(signal);
    const result = await (mode === "sales" ? supabase!.rpc("seller_customer_catalog", {
      target_company: id, query_text: search, page_number: page, filter_route: filters.route,
      filter_terms: filters.terms, overdue_days: overdueDays,
    }).abortSignal(signal) : generic());
    if (signal.aborted) return;
    if (signal.aborted) return;
    if (result.error) throw new Error(result.error.message);
    setCustomers(result.data);
    setLoaded(true);
  }, [id, search, page, shared, filters, mode, overdueDays]);

  const loadHistory = useCallback(async () => {
    const result = await supabase!.from("customer_imports")
      .select("id,file_name,imported_at,created_count,updated_count,unchanged_count")
      .eq("company_id", id).order("imported_at", { ascending: false }).limit(10);
    if (result.error) throw new Error(result.error.message);
    setHistory(result.data);
  }, [id]);

  useEffect(() => {
    if (view === "agenda") return;
    const controller = new AbortController();
    setPaging(true);
    void loadCustomers(controller.signal).catch((reason) => {
      if (!controller.signal.aborted) setError(message(reason));
    }).finally(() => { if (!controller.signal.aborted) setPaging(false); });
    return () => controller.abort();
  }, [loadCustomers, catalogRevision, view]);

  useEffect(() => {
    if (mode === "business") void loadHistory().catch((reason) => setError(message(reason)));
  }, [loadHistory, mode, catalogRevision]);

  useEffect(() => {
    if (view === "agenda") return;
    let current = true;
    setMetrics(undefined);
    void supabase!.rpc("customer_dashboard_counts", { target_company: id, full_catalog: mode === "business" || shared })
      .then(({ data, error }) => {
        if (!current) return;
        if (error) setError(error.message);
        else setMetrics(data);
      });
    return () => { current = false; };
  }, [id, mode, shared, view, catalogRevision]);

  useEffect(() => {
    if (view === "agenda") return;
    const controller = new AbortController();
    setOptions(undefined);
    void supabase!.rpc("customer_catalog_filter_options", { target_company: id, shared_catalog: shared })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) setError(error.message);
        else setOptions(data as FilterOptions);
      });
    return () => controller.abort();
  }, [id, shared, view, catalogRevision]);

  const sortedCustomers = [...customers.slice(0, PAGE_SIZE)].sort((a, b) => {
    const { key, direction } = customerTableSort;
    const av = key === "name" ? customerName(a) : key === "route" ? fieldValue(a, "CAD Territory") : key === "location" ? fieldValue(a, "Customer Location") : key === "salesrep" ? fieldValue(a, "Sales Rep") : key === "phone" ? fieldValue(a, "Phone") : key === "terms" ? fieldValue(a, "Terms") : Number(a.overdue_cents || 0);
    const bv = key === "name" ? customerName(b) : key === "route" ? fieldValue(b, "CAD Territory") : key === "location" ? fieldValue(b, "Customer Location") : key === "salesrep" ? fieldValue(b, "Sales Rep") : key === "phone" ? fieldValue(b, "Phone") : key === "terms" ? fieldValue(b, "Terms") : Number(b.overdue_cents || 0);
    const compare = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv), "es", { numeric: true, sensitivity: "base" });
    return direction === "asc" ? compare : -compare;
  });
  const toggleCustomerSort = (key: typeof customerTableSort.key) => setCustomerTableSort((current) => ({ key, direction: current.key === key && current.direction === "asc" ? "desc" : "asc" }));
  const customerSortHeader = (label: string, key: typeof customerTableSort.key) => <th scope="col" aria-sort={customerTableSort.key === key ? customerTableSort.direction === "asc" ? "ascending" : "descending" : "none"}><button type="button" className="eva-sort-button" onClick={() => toggleCustomerSort(key)}>{label}<span aria-hidden="true">{customerTableSort.key === key ? customerTableSort.direction === "asc" ? " ↑" : " ↓" : " ↕"}</span></button></th>;

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError("");
    setStatus("");
    try { await operation(); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const value = account.trim().toLowerCase();
      await action(token, "set_netsuite_account", { target_company: id, account: value });
      setSavedAccount(value);
      setStatus("Cuenta de NetSuite guardada.");
    });
  }

  const [highlightedCustomer, setHighlightedCustomer] = useState<string>();
  const highlighted = sortedCustomers.find((customer) => customer.internal_id === highlightedCustomer);

  function netSuiteLink(customer: Customer) {
    return savedAccount && <a target="_blank" rel="noopener noreferrer"
      href={`https://${savedAccount}.app.netsuite.com/app/common/entity/custjob.nl?id=${encodeURIComponent(customer.internal_id)}&whence=`}>
      Abrir en NetSuite
    </a>;
  }

  return <>
  <div className={mode === "business" ? "business-catalog" : view === "both" ? "customer-dashboard" : "customer-dashboard customer-dashboard-single"}>
  {view !== "agenda" && <div className="customer-dashboard-main">
  <DashboardMetrics items={[
    { label: "Clientes", icon: "people", value: metrics?.customers.toLocaleString("es") ?? "—" },
    ...(mode !== "sales" ? [{ label: "Locaciones", icon: "mapPin" as const, value: metrics?.locations.toLocaleString("es") ?? "—" }] : []),
    { label: "Rutas", icon: "route", value: metrics?.routes.toLocaleString("es") ?? "—" },
    ...(mode !== "sales" ? [{ label: "Sin vendedor", icon: "sales" as const, value: metrics?.withoutSeller.toLocaleString("es") ?? "—" }] : []),
  ]} />
  <section className="card" aria-labelledby="customer-heading">
    <div className="row followup-heading"><h2 id="customer-heading">{mode === "business" ? t("Catálogo de clientes", "Customer catalog") : shared ? t("Clientes de la empresa", "Company customers") : mode === "sales" ? t("Mis clientes", "My customers") : t("Clientes de mi ubicación", "Customers in my location")}</h2>

    </div>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    <form className="row catalog-block catalog-toolbar eva-catalog-search" onSubmit={(event) => {
      event.preventDefault(); setDetail(undefined); setSearch(query.trim()); setPage(0);
    }}>
      <label>Buscar<input type="search" value={query} maxLength={120} onChange={(event) => setQuery(event.target.value)}
        placeholder="Nombre, ruta o teléfono" /></label>
      <button className="secondary" disabled={busy} aria-label="Buscar cliente" title="Buscar cliente"><Icon name="search" /></button>
    </form>
    {mode === "sales" && <div className="eva-seller-filter-toggle">
      <button type="button" className="secondary" aria-controls="seller-client-filters" aria-expanded={mobileFilters}
        onClick={() => setMobileFilters((open) => !open)}>
        <Icon name="settings" />{t("Filtros", "Filters")}
        {Boolean(overdueDays || filters.route || filters.terms) && ` (${[overdueDays,filters.route,filters.terms].filter(Boolean).length})`}
      </button>
    </div>}
    <div id={mode === "sales" ? "seller-client-filters" : undefined}
      className={`${styles.filters}${mode === "sales" ? " eva-client-filter-panel" : ""}`}
      data-mobile-open={mode === "sales" && mobileFilters}
      onKeyDown={(event) => { if (event.key === "Escape") setMobileFilters(false); }}>
      {mode === "sales" && <button type="button" className="secondary eva-seller-filter-close"
        aria-label={t("Cerrar filtros", "Close filters")} onClick={() => setMobileFilters(false)}><Icon name="close" /></button>}
      {mode === "employee" && <label>Ubicación<select value={shared ? filters.location ? `location:${filters.location}` : "company" : "assigned"} onChange={(event) => {
        const value = event.target.value;
        setShared(value !== "assigned");
        setFilters({ ...emptyFilters, location: value.startsWith("location:") ? value.slice(9) : "" });
        setPage(0); setCustomers([]);
      }}>
        <option value="assigned">Mi ubicación</option><option value="company">Toda la empresa</option>
        {shared && <optgroup label="Locaciones">{[...new Set([...(options?.location ?? []), filters.location].filter(Boolean))].map((location) =>
          <option key={location} value={`location:${location}`}>{location}</option>)}</optgroup>}
      </select></label>}
      {(Object.keys(filterLabels) as (keyof typeof filterLabels)[]).filter((key) => mode === "sales" ? key === "route" || key === "terms" : mode !== "employee" || key !== "location").map((key) => <label key={key}>{(key === "location" ? t("Locación", "Location") : key === "route" ? t("Ruta", "Route") : key === "seller" ? t("Vendedor", "Sales rep") : t("Términos de pago", "Payment terms"))}
        <select value={filters[key]} disabled={!options} onChange={(event) => {
          setFilters({ ...filters, [key]: event.target.value }); setPage(0);
        }}>
          <option value="">Sin filtro</option>
          {[...new Set([...(options?.[key] ?? []), ...(filters[key] ? [filters[key]] : [])])].map((value) => <option key={value}>{value}</option>)}
        </select>
      </label>)}
      {mode === "sales" && <label>Facturas vencidas<select value={overdueDays} onChange={(event) => {
        setOverdueDays(Number(event.target.value)); setPage(0);
      }}>{[[0,"Todos los clientes"],[1,"Con saldo vencido"],[8,"Más de 7 días"],[31,"Más de 30 días"],[61,"Más de 60 días"],[91,"Más de 90 días"]].map(([value,label]) =>
        <option key={value} value={value}>{label}</option>)}</select></label>}
      {(search || query || overdueDays !== 0 || Object.values(filters).some(Boolean)) && <button type="button" className="secondary" onClick={() => {
        setQuery(""); setSearch(""); setFilters(emptyFilters); setOverdueDays(0); setPage(0);
      }}><Icon name="close" /> Limpiar filtros</button>}
    </div>
    {paging && <Loading>Cargando clientes…</Loading>}
    <div className={highlighted ? "eva-workbench-pair eva-workbench-directory" : undefined}>
    <div className="table-scroll" aria-busy={paging}>
      <table className={mode === "sales" ? "eva-seller-client-list" : "eva-mobile-records"}>
        <thead><tr>{customerSortHeader("Cliente", "name")}{customerSortHeader("Ruta", "route")}{mode !== "sales" && customerSortHeader("Locación", "location")}{customerSortHeader("Teléfono", "phone")}{customerSortHeader("Términos", "terms")}{mode === "sales" && customerSortHeader("Saldo vencido", "overdue")}{mode === "business" && customerSortHeader("Sales Rep", "salesrep")}<th>Acciones</th>{mode !== "business" && <th>Seguimiento</th>}</tr></thead>
        <tbody key={customers.map(({ internal_id }) => internal_id).join(",")} className="eva-page-enter">{sortedCustomers.map((customer) => <CustomerRow key={customer.internal_id}>
          <td data-label="Cliente"><button type="button" className="link eva-record-select"
            title="Abrir ficha en EVA" onClick={() => { setHighlightedCustomer(customer.internal_id); setDetail(customer); }}>
            {customerName(customer)}
          </button>{mode === "sales" && <>
            <div className="eva-seller-client-mobile">
              <small className={/^COD(?:\s*-?\s*HOT)?$/i.test(fieldValue(customer,"Terms")) ? "eva-client-cod" : undefined}>
                {fieldValue(customer, "Terms")}{fieldValue(customer,"CAD Territory") !== "—" &&
                <> · {fieldValue(customer,"CAD Territory")}</>}</small>
              {(portfolioMetrics[customer.internal_id]?.overdue ?? 0) > 0
                ? <strong data-overdue="true" aria-label={t("Saldo vencido","Overdue balance") + ": " +
                    sellerMoney.format(portfolioMetrics[customer.internal_id].overdue!)}>{sellerMoney.format(portfolioMetrics[customer.internal_id].overdue!)}</strong>
                : portfolioMetrics[customer.internal_id]?.balance != null &&
                  <strong>{sellerMoney.format(portfolioMetrics[customer.internal_id].balance!)}</strong>}
            </div>
            <SellerCustomerMetrics row={portfolioMetrics[customer.internal_id]} />
          </>}</td>
          <td data-label="Ruta">{fieldValue(customer, "CAD Territory")}</td>
          {mode !== "sales" && <td data-label="Locación">{fieldValue(customer, "Customer Location")}</td>}
          <td data-label="Teléfono">{fieldValue(customer, "Phone")}</td>
          <td data-label="Términos">{fieldValue(customer, "Terms")}
            {mode === "sales" && portfolioMetrics[customer.internal_id]?.discount != null &&
              <><br/><small>{t("Descuento","Discount")} · {portfolioMetrics[customer.internal_id].discount}%</small></>}</td>
          {mode === "sales" && <td data-label="Saldo vencido">{portfolioMetrics[customer.internal_id]?.overdue != null ?
            sellerMoney.format(portfolioMetrics[customer.internal_id].overdue!) : customer.overdue_count ? <>
            {new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(Number(customer.overdue_cents) / 100)}
            <br /><small>{customer.overdue_count} · Desde {customer.oldest_due}</small>
          </> : "—"}</td>}
          {mode === "business" && <td data-label="Sales Rep">{fieldValue(customer, "Sales Rep")}</td>}
          <td data-label="Acciones"><button className="link icon-button" aria-label="Ver ficha" title="Ver ficha" onClick={() => setDetail(customer)}><Icon name={mode === "sales" ? "store" : "view"} /></button> {mode !== "sales" && netSuiteLink(customer)}</td>
          {mode !== "business" && <td data-label="Seguimiento"><button className="secondary" onClick={() => setFollowup({
            internal_id: customer.internal_id, name: customerName(customer),
            phone: fieldValue(customer, "Phone") === "—" ? null : fieldValue(customer, "Phone"),
          })} aria-label="Hablar con EVA" title="Hablar con EVA"><Icon name="message" /></button></td>}
        </CustomerRow>)}</tbody>
      </table>
    </div>
    {highlighted && <aside className="eva-record-detail" aria-label={t("Detalle del cliente", "Customer details")}>
      <h3>{customerName(highlighted)}</h3>
      <dl className="eva-document-fields">
        {(["Phone", "Terms", "CAD Territory", "Customer Location", "Sales Rep"] as const).map((field, index) => <div key={field}>
          <dt>{[t("Teléfono", "Phone"), t("Términos", "Terms"), t("Ruta", "Route"), t("Locación", "Location"), t("Vendedor", "Sales rep")][index]}</dt>
          <dd>{fieldValue(highlighted, field)}</dd>
        </div>)}
      </dl>
      <button type="button" className="secondary" onClick={() => setDetail(highlighted)}><Icon name="view" />{t("Abrir ficha", "Open customer record")}</button>
    </aside>}
    </div>
    {loaded && customers.length === 0 && <p className="muted">No hay clientes para esta búsqueda.</p>}
    {(page > 0 || customers.length > PAGE_SIZE) && <div className="row">
      <button className="secondary" disabled={page === 0 || busy || paging} onClick={() => setPage(page - 1)}><Icon name="left" />Anterior</button>
      <span>Página {page + 1}</span>
      <button className="secondary" disabled={customers.length <= PAGE_SIZE || busy || paging} onClick={() => setPage(page + 1)}><Icon name="right" />Siguiente</button>
    </div>}
    {detail && <CustomerDialog key={detail.internal_id} customer={detail} companyId={id} account={savedAccount} showHistory={mode === "sales"} internalOnly={mode === "sales"} onClose={() => setDetail(undefined)} />}
    {mode === "business" && <div className="catalog-settings catalog-block">
      <form className="stack" onSubmit={saveAccount}>
        <label>ID de cuenta de NetSuite
          <input value={account} onChange={(event) => setAccount(event.target.value)}
            placeholder="5616726" maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9\x2D]{0,39}" />
        </label>
        <button className="secondary" disabled={busy}><Icon name="done" />Guardar cuenta</button>
      </form>
    </div>}
    {mode === "business" && <details className="catalog-block">
      <summary>Últimas importaciones</summary>
      {history.length === 0 && <p className="muted">Aún no hay importaciones.</p>}
      {history.map((item) => <div key={item.id} className="catalog-block">
        <strong>{item.file_name}</strong> · <time dateTime={item.imported_at}>{new Date(item.imported_at).toLocaleString("es")}</time>
        <Summary totals={{ created: item.created_count, updated: item.updated_count, unchanged: item.unchanged_count }} />
      </div>)}
    </details>}
  </section>
  </div>}
  {view !== "clients" && mode !== "business" && <aside className="customer-dashboard-sidebar">
    {profile}
    <FollowupCalendar company={id} user={user} canManage={false} revision={revision} agendaDate={agendaDate} onOpen={setFollowup}
      onCreate={(date) => { setNewEventDate(date); setFollowup("global"); }} />
  </aside>}
  </div>
  {followup && <FollowupDialog key={followup === "global" ? "global" : followup.internal_id}
    company={id} customer={followup === "global" ? undefined : followup}
    token={token} user={user} canManage={mode === "business"} initialDue={newEventDate}
    onClose={() => { setFollowup(undefined); setNewEventDate(undefined); }}
    onChange={(date) => { setAgendaDate(date); setRevision((previous) => previous + 1); }} />}
  </>;
}

const sellerMoney = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
function SellerCustomerMetrics({row}: {row?: {
  balance: number | null; invoice_count: number | null; credit: number | null;
  credit_count: number | null; last_purchase: string | null; followup_pending: boolean;
}}) {
  const t = usePortalText();
  if (!row) return null;
  return <dl className="eva-seller-client-metrics">
    {row.balance != null && <div><dt>{t("Balance","Balance")}</dt><dd>{sellerMoney.format(row.balance)}</dd></div>}
    {row.invoice_count != null && <div><dt>{t("Facturas abiertas","Open invoices")}</dt><dd>{row.invoice_count}</dd></div>}
    {row.credit != null && <div><dt>{t("Crédito disponible","Available credit")}</dt><dd>{sellerMoney.format(row.credit)} · {row.credit_count}</dd></div>}
    {row.last_purchase && <div><dt>{t("Última factura sincronizada","Latest recorded invoice")}</dt><dd>{row.last_purchase}</dd></div>}
    {row.followup_pending && <div><dt>{t("Seguimiento","Follow-up")}</dt><dd>{t("Pendiente","Pending")}</dd></div>}
  </dl>;
}

export function customerName(customer: Customer) {
  return String(customer.fields["Company Name"] || customer.fields.Name || "Cliente " + customer.internal_id);
}

function fieldValue(customer: Customer, heading: string) {
  const key = Object.keys(customer.fields).find((name) => name.toLowerCase() === heading.toLowerCase());
  return String((key && customer.fields[key]) ?? "—");
}

export function customerRecordLink(account: string | null, id: string) {
  return account && /^[\w-]+$/.test(account)
    ? `https://${account}.app.netsuite.com/app/common/entity/custjob.nl?id=${encodeURIComponent(id)}` : undefined;
}

export function CustomerDialog({ customer, companyId, account, onClose, readOnly = false, showHistory = false, internalOnly = false, driverStop }: {
  customer: Customer; companyId: string; account: string | null; onClose: () => void; readOnly?: boolean; showHistory?: boolean; internalOnly?: boolean; driverStop?: DriverFinanceStop;
}) {
  const t = usePortalText();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [showCommercialActivity, setShowCommercialActivity] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  const name = customerName(customer);
  const phone = fieldValue(customer, "Phone");
  const dial = phone.split(/\b(?:ext\.?|x)\s*\d+/i)[0].replace(/[^+\d]/g, "");
  const balance = fieldValue(customer, "Balance");
  const numericBalance = /^-?\$?\s*(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(balance)
    ? Number(balance.replace(/[$,\s]/g, "")) : NaN;
  const terms = fieldValue(customer, "Terms");
  const dueOnDelivery = /^(COD(?:HOT)?|CASHONDELIVERY)$/.test(terms.toUpperCase().replace(/[^A-Z0-9]/g, ""));
  const comments = fieldValue(customer, "Comments");
  const href = internalOnly ? undefined : customerRecordLink(account, customer.internal_id);
  const address = fieldValue(customer, "Shipping Address");
  const addressLines = address.split(/\r?\n/);
  if (addressLines.length > 1 && addressLines[0].trim().toLowerCase() === name.trim().toLowerCase()) addressLines.shift();
  const info = [
    { label: t("Teléfono", "Phone"), icon: null, value: dial.length >= 7 ? <a href={`tel:${dial}`}>{phone}</a> : phone },
    { label: t("Nivel de precio", "Price level"), icon: "invoice", value: fieldValue(customer, "Price Level") },
    { label: t("Vendedor", "Sales rep"), icon: "people", value: fieldValue(customer, "Sales Rep") },
    { label: t("Territorio", "Territory"), icon: "route", value: fieldValue(customer, "CAD Territory") },
    { label: t("Locación", "Location"), icon: "mapPin", value: fieldValue(customer, "Customer Location") },
    { label: t("Dirección de envío", "Shipping address"), wide: true, icon: "truck", value: addressLines.map((line) => line.trim()).filter(Boolean).join(", ") },
  ] as const;

  return <dialog ref={dialog} className={`customer-dialog ${styles.dialog}${internalOnly ? " eva-field-dialog" : ""}`} aria-labelledby={titleId} onClose={onClose}>
    <div className={styles.profile}>
      <span className={styles.avatar}><Store aria-hidden="true" /></span>
      <div><h2 id={titleId}>{name}</h2>
        {dueOnDelivery ? <span className="eva-tone eva-status-tag" data-tone="success">
          <CustomerCue icon="wallet" tone="success">{t("Cobrar al momento de la entrega", "Collect on delivery")}</CustomerCue>
        </span> : <small><CustomerCue icon="wallet">{t("Términos de pago", "Payment terms")} · {terms}</CustomerCue></small>}
      </div>
      <div className={styles.profileActions}>{href && <a href={href} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden="true" /> Abrir en NetSuite</a>}
      <button type="button" className="secondary" autoFocus aria-label="Cerrar ficha" onClick={() => dialog.current?.close()}><Icon name="close" /></button></div>
    </div>
    <div className={styles.finances}>
      {account !== "5616726" && balance !== "—" && balance.trim() && <div className={styles.balance}><Icon name="wallet" /><div>{t("Saldo del catálogo", "Catalog balance")}
        <strong>{Number.isFinite(numericBalance) ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(numericBalance) : balance}</strong>
      </div></div>}
      {account === "5616726" && <CustomerFinances key={customer.internal_id} companyId={companyId} customerId={customer.internal_id} internalOnly={internalOnly} driverStop={driverStop} />}
    </div>
    {!readOnly && <CustomerEvaDetails companyId={companyId} customerId={customer.internal_id} />}
    <CustomerComments key={customer.internal_id} companyId={companyId} customerId={customer.internal_id}
      original={comments} readOnly={readOnly} />
    {account === "5616726" && showHistory && <CustomerDocumentHistory companyId={companyId} customerId={customer.internal_id} internalOnly={internalOnly} />}
    {account === "5616726" && !readOnly && <details data-eva-query-controls onToggle={(event) => setShowCommercialActivity(event.currentTarget.open)}>
      <CustomerSummary icon="sales">{t("Actividad comercial", "Commercial activity")}</CustomerSummary>
      {showCommercialActivity && <>
        <CustomerCommercialToday key={customer.internal_id} companyId={companyId} customerId={customer.internal_id} />
        <CustomerProductSales companyId={companyId} customerId={customer.internal_id} mobileCards={internalOnly} />
      </>}
    </details>}
    <dl className={styles.details}>{info.filter(({ value }) => typeof value !== "string" || (value !== "—" && value.trim())).map((field) => { const { label, icon, value } = field; return <div key={label} className={"wide" in field ? styles.fullWidth : undefined}>
      <dt><CustomerCue icon={icon ?? "phone"}>{label}</CustomerCue></dt><dd>{value}</dd>
    </div>; })}</dl>
  </dialog>;
}

function CustomerComments({ companyId, customerId, original, readOnly }: {
  companyId: string; customerId: string; original: string; readOnly: boolean;
}) {
  const t = usePortalText();
  const [entries, setEntries] = useState<{ id: string; body: string; origin: string; created_at: string }[]>();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const request = useRef<string | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("eva_customer_comment_history", { c: companyId, k: customerId })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) setError(true);
        else setEntries(data ?? []);
      });
    return () => controller.abort();
  }, [companyId, customerId, revision]);

  async function append(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim() || saving) return;
    setSaving(true);
    setError(false);
    request.current ??= crypto.randomUUID();
    try {
      const result = await supabase!.rpc("eva_append_customer_comment", {
        c: companyId, k: customerId, comment: draft, request_id: request.current,
      });
      if (result.error) { setError(true); return; }
      setDraft("");
      request.current = undefined;
      setRevision((count) => count + 1);
    } catch { setError(true); }
    finally { setSaving(false); }
  }

  return <section className={styles.notes}>
    <h3><CustomerCue icon="message" tone="warning">{t("Comentarios del cliente", "Customer comments")}</CustomerCue></h3>
    {original !== "—" && original.trim() && <><small>NetSuite</small><p style={{ whiteSpace: "pre-wrap" }}>{original}</p></>}
    {entries?.map((entry) => <article key={entry.id}>
      <small>{entry.origin === "workbook" ? t("Importación", "Import") : "EVA"} · {new Date(entry.created_at).toLocaleDateString(t("es-US","en-US"))}</small>
      <p style={{ whiteSpace: "pre-wrap" }}>{entry.body}</p>
    </article>)}
    {!readOnly && <form onSubmit={(event) => void append(event)}>
      <label>{t("Añadir instrucción operativa visible para el equipo asignado", "Add an operational instruction visible to the assigned team")}
        <textarea value={draft} onChange={(event) => { request.current = undefined; setDraft(event.target.value); }} disabled={saving} maxLength={8000} rows={2}/>
      </label>
      <button type="submit" disabled={saving || !draft.trim()}>{t("Agregar comentario", "Add comment")}</button>
    </form>}
    {error && <p role="alert">{t("No se pudo completar la consulta o el guardado de comentarios.", "Could not load or save comments.")}</p>}
  </section>;
}

function CustomerDocumentHistory({ companyId, customerId, internalOnly }: { companyId: string; customerId: string; internalOnly: boolean }) {
  const t = usePortalText();
  type Document = { id: string; document: { number: string; date: string; status?: string; amount?: number } };
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"invoice" | "credit">("invoice");
  const [page, setPage] = useState(0);
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const [result, setResult] = useState<{ key: string; rows: Document[]; error?: string }>();
  const key = JSON.stringify([kind,page,from,through]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void supabase!.rpc("eva_customer_document_history", {
      c: companyId, k: customerId, kind, first_day: from || null, last_day: through || null, page,
    }).abortSignal(controller.signal).then(({ data, error }) => {
      if (!controller.signal.aborted) setResult({ key, rows: data ?? [], error: error?.message });
    });
    return () => controller.abort();
  }, [companyId, customerId, kind, key, open, page, from, through]);
  const current = result?.key === key ? result : undefined;
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  return <details data-eva-query-controls onToggle={(event) => setOpen(event.currentTarget.open)}>
    <CustomerSummary icon="invoice" tone="information">{t("Historial de facturas y créditos", "Invoice and credit history")}</CustomerSummary>
    <div className="row">
      <InternalTab active={kind === "invoice"} onClick={() => { setKind("invoice"); setPage(0); }}>Facturas</InternalTab>
      <InternalTab active={kind === "credit"} onClick={() => { setKind("credit"); setPage(0); }}>Créditos</InternalTab>
    </div>
    <div className="eva-dense-date">
      <label>{t("Desde","From")} <input type="date" value={from} max={through || undefined} onChange={(event)=>{setFrom(event.target.value);setPage(0);}}/></label>
      <label>{t("Hasta","Through")} <input type="date" value={through} min={from || undefined} onChange={(event)=>{setThrough(event.target.value);setPage(0);}}/></label>
    </div>
    {!current ? <Loading>Cargando documentos…</Loading> : current.error ? <p role="alert">{t("No se pudo consultar el historial.","Could not load document history.")}</p>
      : !current.rows.length ? <p>{t("Sin documentos para estas fechas.","No documents match these dates.")}</p> : <DataTable mobileRecords={internalOnly}>
        <thead><tr><th>Documento</th><th>Fecha</th><th>Estado</th><th>Importe</th></tr></thead>
          <tbody>{current.rows.slice(0, PAGE_SIZE).map(({ id, document }) => <tr key={id}>
            <td data-label="Documento">{internalOnly ? document.number : <a href={transactionLink(document.number, id)} target="_blank" rel="noreferrer">{document.number}</a>}</td>
            <td data-label="Fecha">{document.date}</td><td data-label="Estado">{document.status || "—"}</td>
            <td data-label="Importe">{document.amount == null ? "—" : money.format(document.amount / 100)}</td>
          </tr>)}</tbody>
      </DataTable>}
    {(page > 0 || (current?.rows.length ?? 0) > PAGE_SIZE) && <div className="row">
      <button type="button" className="secondary" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</button>
      <span>Página {page + 1}</span>
      <button type="button" className="secondary" disabled={(current?.rows.length ?? 0) <= PAGE_SIZE} onClick={() => setPage(page + 1)}>Siguiente</button>
    </div>}
  </details>;
}

function CustomerHourRange({ name, label, value }: { name: string; label: string; value?: string }) {
  const saved = /^(\d{2}:\d{2})[–-](\d{2}:\d{2})$/.exec(value ?? "");
  return <fieldset className={styles.hourRange}>
    <legend>{label}</legend>
    <input type="time" name={`${name}_from`} aria-label={`${label} · Desde`} defaultValue={saved?.[1]} />
    <input type="time" name={`${name}_to`} aria-label={`${label} · Hasta`} defaultValue={saved?.[2]} />
    {!saved && value && <small>{value}</small>}
  </fieldset>;
}

function CustomerEvaDetails({ companyId, customerId }: { companyId: string; customerId: string }) {
  const t = usePortalText();
  const [details, setDetails] = useState<{ discount_percent: number | null; business_hours: string; delivery_hours: string }>();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let current = true;
    void supabase!.from("customer_eva_details").select("discount_percent,business_hours,delivery_hours")
      .eq("company_id", companyId).eq("customer_id", customerId).maybeSingle().then(({ data, error }) => {
        if (!current) return;
        if (error) setError(error.message);
        else setDetails(data ?? { discount_percent: null, business_hours: "", delivery_hours: "" });
      });
    return () => { current = false; };
  }, [companyId, customerId]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const percent = String(fields.get("discount") ?? "").trim();
    function range(name: string, previous?: string) {
      const from = String(fields.get(`${name}_from`) ?? "");
      const to = String(fields.get(`${name}_to`) ?? "");
      if (Boolean(from) !== Boolean(to)) throw new Error(t("Completa ambas horas del horario.", "Enter both times for the schedule."));
      return from ? `${from}–${to}` : previous && !/^\d{2}:\d{2}[–-]\d{2}:\d{2}$/.test(previous) ? previous : "";
    }
    setSaving(true); setError(""); setNotice("");
    try {
      if (percent && (!/^\d+(?:\.\d{1,2})?$/.test(percent) || Number(percent) > 100)) {
        throw new Error(t("Ingresa un porcentaje entre 0 y 100.", "Enter a percentage from 0 to 100."));
      }
      const updated = {
        discount_percent: percent === "" ? null : Number(percent),
        business_hours: range("hours", details?.business_hours),
        delivery_hours: range("delivery_hours", details?.delivery_hours),
      };
      const { error } = await supabase!.from("customer_eva_details").upsert({
        company_id: companyId, customer_id: customerId, ...updated,
      });
      if (error) throw new Error(error.message);
      setDetails(updated); setEditing(false); setNotice("Datos guardados en EVA.");
    } catch (reason) { setError(message(reason)); }
    finally { setSaving(false); }
  }

  return <section className={styles.evaCompact} aria-label={t("Datos en EVA", "EVA details")}>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {editing ? <form className={styles.evaForm} onSubmit={(event) => void save(event)}>
      <label>{t("Descuento (%)", "Discount (%)")}<input name="discount" type="number" inputMode="decimal" min="0" max="100" step=".01" defaultValue={details?.discount_percent ?? ""} /></label>
      <CustomerHourRange name="hours" label={t("Horario de atención", "Business hours")} value={details?.business_hours} />
      <CustomerHourRange name="delivery_hours" label={t("Horario de entrega", "Delivery hours")} value={details?.delivery_hours} />
      <div className="row"><button disabled={saving}>{t("Guardar", "Save")}</button>
        <button className="secondary" type="button" disabled={saving} onClick={() => setEditing(false)}>{t("Cancelar", "Cancel")}</button></div>
    </form> : details && <div className={styles.evaLine}><dl>
      <div><dt><CustomerCue icon="tag">{t("Descuento", "Discount")}</CustomerCue></dt><dd>{details.discount_percent === null ? t("Sin registrar", "Not set") : `${details.discount_percent} %`}</dd></div>
      <div><dt><CustomerCue icon="clock">{t("Horario de atención", "Business hours")}</CustomerCue></dt><dd>{details.business_hours || t("Sin registrar", "Not set")}</dd></div>
      <div><dt><CustomerCue icon="truck">{t("Horario de entrega", "Delivery hours")}</CustomerCue></dt><dd>{details.delivery_hours || t("Sin registrar", "Not set")}</dd></div>
    </dl><button type="button" className={styles.smallIcon} title="Editar descuento y horario" aria-label="Editar descuento y horario"
      onClick={() => { setEditing(true); setNotice(""); }}><Pencil size={15} /></button></div>}
  </section>;
}
