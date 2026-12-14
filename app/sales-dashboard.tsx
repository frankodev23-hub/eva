"use client";

import { ArrowDown, ArrowDownUp, ArrowUp, Download, SlidersHorizontal } from "lucide-react";
import { ActionTooltip } from "./ui/action-tooltip";
import { usePortalText } from "./account-menu";
import { InternalTab } from "./internal-tab";
import { PageHeader } from "./executive-components";
import { SharedModal } from "./shared-modal";
import { Button } from "./ui/shadcn/button";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "./ui/shadcn/combobox";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "./ui/shadcn/sheet";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabase } from "./client";
import { Card, CardContent } from "./ui/shadcn/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";
import { DateRangePicker } from "./ui/date-picker";
import { CommercialTrend } from "./commercial-trend";
import { DashboardPeriod } from "./dashboard-period";
import { DashboardMetrics, Loading } from "./dashboard-ui";
import { transactionLink } from "./document-links";
import { Icon } from "./eva-icon";
import { CompactSalesHistory } from "./compact-sales-history";
import { WorkbenchChart } from "./workbench-chart";
import { type SalesInvoice as Invoice } from "./netsuite-sync";
import { SalesCustomerLink, SalesCustomerProvider } from "./sales-customer-link";
import { SalesVisitBoard } from "./sales-visit-board";
import { salesCsv, salesTrend } from "./sales-trend";

type Summary = {
  count: number; available: number; customers_count: number; total: number;
  months: Record<string, number>; pending: string[];
  customers: { name: string; amount: number; count: number; first: string; last: string }[];
  routes: { name: string; amount: number; count: number; customers: number }[];
  sellers: Record<string, number>; locations: Record<string, number>;
  period_customers: Record<string, number>; options: Record<string, string[]>;
};
type SalesSync = {
  day: string;
  modified_day: string | null;
  baseline_day: string | null;
  priority_day?: string | null;
  current_covered: boolean;
  observed_at: string | null;
  data_version: string | null;
  last_closed_block: string | null;
};
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const today = () => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "America/New_York" }).format(new Date());
const monthLabel = new Intl.DateTimeFormat("es", { month: "short", year: "numeric", timeZone: "UTC" });
const pageSize = 25;
const compactMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const paymentLabels: Record<string, string> = {
  cash: "Efectivo", check: "Cheque", transfer: "Transferencia", invoice: "Factura",
  pending: "Pendiente", unpaid: "No pagó", other: "Otro",
};
const normalized = (value: string) => value.trim().toLocaleLowerCase();
function SortHeader({ label, active, direction, onClick, compact }: { label: string; active: boolean; direction: "asc" | "desc"; onClick: () => void; compact?: boolean }) {
  if (compact) {
    const Indicator = !active ? ArrowDownUp : direction==="asc" ? ArrowUp : ArrowDown;
    return <TableHead scope="col" className="h-8 px-1" aria-sort={active ? (direction==="asc"?"ascending":"descending") : "none"}>
      <Button type="button" variant="ghost" size="xs" className="h-auto min-h-8 max-w-full whitespace-normal break-words border-0 bg-transparent px-0 text-left text-foreground" onClick={onClick}>
        {label}<Indicator aria-hidden="true" />
      </Button>
    </TableHead>;
  }
  return <th scope="col" aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : "none"}>
    <button type="button" className="eva-sort-button" onClick={onClick}>{label}<span aria-hidden="true">{active ? direction === "asc" ? " ↑" : " ↓" : " ↕"}</span></button>
  </th>;
}
type ProductBreakdown = {
  documents: number; matched: number; line_count: number; cost_lines: number; profit_lines: number;
  cost: number | null; profit: number | null; margin: number | null;
  products: { item_id: number | null; label: string; unit: string | null; quantity: number | null; amount: number;
    cost: number | null; profit: number | null; margin: number | null; line_count: number; cost_lines: number; profit_lines: number }[];
};

function ProductSummary({ data }: { data: ProductBreakdown }) {
  return <>
    <p>{data.matched} de {data.documents} facturas con líneas comprobadas.
      {data.cost_lines < data.line_count && " La cobertura de costos es parcial."}
      {data.profit_lines < data.line_count && " La utilidad y el margen solo incluyen las líneas con estimación."}</p>
    <DashboardMetrics items={[
      { label: "Costo estimado", icon: "wallet", value: data.cost === null ? "—" : money.format(data.cost) },
      { label: "Utilidad estimada", icon: "sales", value: data.profit === null ? "—" : money.format(data.profit) },
      { label: "Margen estimado", icon: "sales", value: data.margin === null ? "—" : `${data.margin}%` },
    ]} />
    {!!data.products.length && <div className="table-scroll"><table>
      <caption>Hasta 50 productos por importe facturado</caption>
      <thead><tr><th>Producto</th><th>Unidad</th><th>Cantidad</th><th>Importe</th><th>Costo est.</th><th>Utilidad est.</th><th>Margen est.</th></tr></thead>
      <tbody>{data.products.map((product) => <tr key={JSON.stringify([product.item_id, product.label, product.unit])}>
        <th scope="row">{product.label}</th><td>{product.unit ?? "—"}</td>
        <td>{product.quantity?.toLocaleString("es", { maximumFractionDigits: 6 }) ?? "—"}</td>
        <td>{money.format(product.amount)}</td>
        <td>{product.cost === null ? "—" : money.format(product.cost)}{product.cost !== null && product.cost_lines < product.line_count && " · parcial"}</td>
        <td>{product.profit === null ? "—" : money.format(product.profit)}{product.profit !== null && product.profit_lines < product.line_count && " · parcial"}</td>
        <td>{product.margin === null ? "—" : `${product.margin}%`}{product.margin !== null && product.profit_lines < product.line_count && " · parcial"}</td>
      </tr>)}</tbody>
    </table></div>}
  </>;
}

export function SalesDashboard({ companyId, cad, revision = 0, personal = false, account = null, canEditVisits = true, management = false, assignedLocations = [] }: { companyId: string; cad: boolean; revision?: number; personal?: boolean; account?: string | null; canEditVisits?: boolean; management?: boolean; assignedLocations?: string[] }) {
  const t = usePortalText();
  const showDiagnostics = management && !personal;
  const [period, setPeriod] = useState(() => today().slice(0, 7));
  const [viewEnd, setViewEnd] = useState(period);
  const [range, setRange] = useState("month");
  const [appliedRange, setAppliedRange] = useState<{ from: string; to: string }>();
  const [rangeOpen,setRangeOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(period);
  const [draftTo, setDraftTo] = useState(viewEnd);
  function openRange() { setDraftFrom(period); setDraftTo(viewEnd); setRangeOpen(true); }
  const [retry, setRetry] = useState(0);
  const [summary, setSummary] = useState<Summary>();
  const lastSummaryQuery = useRef("");
  const lastDetailQuery = useRef("");
  const [salesSync, setSalesSync] = useState<{ companyId: string; status: SalesSync }>();
  const [visible, setVisible] = useState<Invoice[]>([]);
  const [detailError, setDetailError] = useState("");
  const [detailLoading, setDetailLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [tab, setTab] = useState<"sales" | "visits" | "history">(cad || personal ? "sales" : "visits");
  const [seller, setSeller] = useState("");
  const [selectedLocation, setLocation] = useState("");
  const locations = [...new Map(assignedLocations.map((name) => [normalized(name), name])).values()];
  const location = personal && locations.length === 1 ? locations[0] :
    personal && !locations.includes(selectedLocation) ? "" : selectedLocation;
  const [route, setRoute] = useState("");
  const [payment, setPayment] = useState("");
  const [customer, setCustomer] = useState("");
  const [minimum, setMinimum] = useState("");
  const [maximum, setMaximum] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("date-desc");
  const [routeSort, setRouteSort] = useState<"amount-desc" | "amount-asc" | "name-asc" | "count-desc" | "customers-desc">("amount-desc");
  const [page, setPage] = useState(0);
  const [advanced, setAdvanced] = useState(false);
  const [sellerFiltersOpen,setSellerFiltersOpen] = useState(false);
  const [customerOptionsPortal,setCustomerOptionsPortal] = useState<HTMLDivElement | null>(null);

  const activeFilters = [location && locations.length !== 1, route, payment, customer, minimum, maximum, query].filter(Boolean).length;
  const [chartMode, setChartMode] = useState<"monthly" | "cumulative">("monthly");
  const minimumCents = minimum === "" ? -Infinity : Math.round(Number(minimum) * 100);
  const maximumCents = maximum === "" ? Infinity : Math.round(Number(maximum) * 100);
  const invalidAmount = minimumCents > maximumCents || (minimum !== "" && !Number.isFinite(minimumCents)) || (maximum !== "" && !Number.isFinite(maximumCents));
  const businessDay = today();
  const rolling = new Date(businessDay + "T00:00:00Z");
  rolling.setUTCDate(rolling.getUTCDate() - (range === "week" && personal ? (rolling.getUTCDay() + 6) % 7 : range === "week" ? 6 : 29));
  const customFrom = management && appliedRange ? appliedRange.from : period;
  const customTo = management && appliedRange ? appliedRange.to : viewEnd;
  const requestedFrom = range === "custom" ? customFrom + "-01" : range === "day" ? businessDay : range === "year" ? businessDay.slice(0,4) + "-01-01" :
    range === "month" ? businessDay.slice(0,7) + "-01" : rolling.toISOString().slice(0,10);
  const firstMonth = requestedFrom < "2025-01-01" ? "2025-01-01" : requestedFrom;
  const [year, month] = customTo.split("-").map(Number);
  const endOfMonth = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const lastDate = range !== "custom" || endOfMonth > businessDay ? businessDay : endOfMonth;
  const archiveStart = firstMonth;
  const archiveEnd = lastDate;
  const filters = useMemo(() => ({
    seller, location, route, payment, customer, query,
    minimum: invalidAmount || minimum === "" ? null : Math.round(Number(minimum) * 100),
    maximum: invalidAmount || maximum === "" ? null : Math.round(Number(maximum) * 100),
  }), [seller, location, route, payment, customer, query, minimum, maximum, invalidAmount]);
  const commercialStatus = salesSync?.companyId === companyId ? salesSync.status : undefined;
  const commercialVersion = commercialStatus?.data_version;
  const comparisonKey = JSON.stringify([companyId, firstMonth, lastDate, filters, commercialVersion, revision]);
  const [products, setProducts] = useState<{ key: string; data?: ProductBreakdown; error?: string }>();
  const [periodTotals, setPeriodTotals] = useState<{ key: string; entries: Record<string, Summary> }>();
  const quickPeriods = useMemo(() => {
    const monday = new Date(businessDay + "T00:00:00Z");
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
    return {
      day: businessDay, week: monday.toISOString().slice(0, 10),
      month: businessDay.slice(0, 7) + "-01", year: businessDay.slice(0, 4) + "-01-01",
    };
  }, [businessDay]);
  const periodKey = JSON.stringify([companyId, filters, businessDay, commercialVersion, revision, retry]);
  useEffect(() => {
    if (!personal || !cad || !supabase || tab !== "sales") return;
    const client = supabase;
    const controller = new AbortController();
    async function loadPeriods() {
      const byStart = new Map<string, Summary>();
      const entries: Record<string, Summary> = {};
      for (const [periodId, from] of Object.entries(quickPeriods)) {
        if (controller.signal.aborted) return;
        let result = byStart.get(from);
        if (!result) {
          const response = await client.rpc("eva_sales_summary", {
            target_company: companyId, first_day: from, last_day: businessDay,
            portfolio_from: from, portfolio_to: businessDay, filters,
          }).abortSignal(controller.signal);
          if (controller.signal.aborted) return;
          if (response.error || !response.data) continue;
          result = response.data as Summary;
          byStart.set(from, result);
        }
        entries[periodId] = result;
        setPeriodTotals({ key: periodKey, entries: { ...entries } });
      }
    }
    const timer = window.setTimeout(() => void loadPeriods(), 300);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [personal, cad, tab, companyId, filters, businessDay, periodKey, quickPeriods]);

  async function loadProducts() {
    if (!supabase) return;
    setProducts({ key: comparisonKey });
    const { data, error } = await supabase.rpc("eva_sales_products", { c: companyId, first_day: firstMonth, last_day: lastDate, filters });
    setProducts({ key: comparisonKey, data: data ?? undefined, error: error?.message });
  }
  const breakdown = products?.key === comparisonKey ? products : undefined;
  const [comparison, setComparison] = useState<{ key: string; status: "loading" | "incomplete" | "error" | "ready"; total?: number; customers?: Record<string, number> }>();
  async function comparePeriod() {
    if (!supabase) return;
    const start = Date.parse(firstMonth);
    const end = Date.parse(lastDate);
    const dayMs = 86_400_000;
    const previousFrom = new Date(start - (end - start + dayMs)).toISOString().slice(0, 10);
    const previousTo = new Date(start - dayMs).toISOString().slice(0, 10);
    if (previousFrom < "2025-01-01") {
      setComparison({ key: comparisonKey, status: "incomplete" });
      return;
    }
    setComparison({ key: comparisonKey, status: "loading" });
    const { data, error } = await supabase.rpc("eva_sales_summary", {
      target_company: companyId, first_day: previousFrom, last_day: previousTo,
      portfolio_from: previousFrom, portfolio_to: previousTo, filters,
    });
    setComparison(error ? { key: comparisonKey, status: "error" } :
      !data || data.pending?.length || !Number.isSafeInteger(data.total) ? { key: comparisonKey, status: "incomplete" } :
        { key: comparisonKey, status: "ready", total: data.total, customers: data.period_customers });
  }

  useEffect(() => {
    if (!cad || tab !== "sales" || !supabase) return;
    const client = supabase;
    const controller = new AbortController();
    let checking = false;
    async function refreshCommercialStatus() {
      if (checking || document.hidden || controller.signal.aborted) return;
      checking = true;
      try {
        const request = !showDiagnostics
          ? client.rpc("eva_seller_sales_health", { c: companyId })
          : client.rpc("eva_sales_live_status", { target_company: companyId });
        const { data } = await request.abortSignal(controller.signal);
        if (!controller.signal.aborted && data) setSalesSync({ companyId, status: data as SalesSync });
      } finally { checking = false; }
    }
    void refreshCommercialStatus();
    const timer = window.setInterval(refreshCommercialStatus, 30_000);
    document.addEventListener("visibilitychange", refreshCommercialStatus);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshCommercialStatus);
    };
  }, [companyId, cad, tab, showDiagnostics]);

  useEffect(() => {
    if (!cad || tab !== "sales" || !supabase) return;
    const controller = new AbortController();
    const queryKey = JSON.stringify([companyId, firstMonth, lastDate, archiveStart, archiveEnd, filters]);
    if (lastSummaryQuery.current !== queryKey) setSummary(undefined);
    lastSummaryQuery.current = queryKey;
    setLoading(true); setError("");
    void supabase.rpc("eva_sales_summary", {
      target_company: companyId, first_day: firstMonth, last_day: lastDate,
      portfolio_from: archiveStart, portfolio_to: archiveEnd, filters,
    }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error) setError(error.message);
      else setSummary(data as Summary);
      setLoading(false);
    });
    return () => controller.abort();
  }, [companyId, firstMonth, lastDate, archiveStart, archiveEnd, cad, tab, revision, retry, filters, commercialVersion]);

  const count = summary?.count ?? 0;
  const currentPage = Math.max(0, Math.min(page, Math.max(0, Math.ceil(count / pageSize) - 1)));
  useEffect(() => {
    if (!cad || tab !== "sales" || !supabase) return;
    const controller = new AbortController();
    const queryKey = JSON.stringify([companyId, firstMonth, lastDate, filters, sort, currentPage]);
    if (lastDetailQuery.current !== queryKey) setVisible([]);
    lastDetailQuery.current = queryKey;
    setDetailError(""); setDetailLoading(true);
    void supabase.rpc("eva_sales_page", {
      target_company: companyId, first_day: firstMonth, last_day: lastDate,
      filters, sort_by: sort, page_number: currentPage,
    }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error) setDetailError(error.message);
      else setVisible((data ?? []) as Invoice[]);
      setDetailLoading(false);
    });
    return () => controller.abort();
  }, [companyId, firstMonth, lastDate, cad, tab, revision, retry, filters, sort, currentPage, commercialVersion]);

  const openMonth = businessDay.slice(0, 7) + "-01";
  const partialMonths = summary?.pending ?? [];
  const pendingMonths = commercialStatus?.current_covered && commercialStatus.day === lastDate
    ? partialMonths.filter((month) => month !== openMonth) : partialMonths;
  const periodHasMeasuredAmounts = pendingMonths.length === 0 || count > 0;
  async function exportSales() {
    if (!supabase) return;
    setExporting(true);
    setExportError("");
    try {
      const { data, error } = await supabase.rpc("eva_sales_csv_rows", {
        target_company: companyId, first_day: firstMonth, last_day: lastDate, filters,
      });
      if (error) throw new Error(error.message);
      const url = URL.createObjectURL(new Blob(["\uFEFF", salesCsv(data)], {type:"text/csv;charset=utf-8"}));
      const link = document.createElement("a");
      link.href = url;
      link.download = `ventas-${firstMonth}-${lastDate}${partialMonths.length ? "-disponibles" : ""}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "No se pudo exportar el período.");
    } finally { setExporting(false); }
  }
  const hasData = Boolean(summary?.available);
  const saleRoute = (row: Invoice) => row.route?.trim() || "";
  const salePayment = (row: Invoice) => row.paymentMethod?.trim().toLowerCase() || "";
  const options = (field: string) => summary?.options[field] ?? [];
  const routes = options("route");
  const payments = options("payment");
  const customers = options("customer");
  const periodRanking: [string,number][] = (personal
    ? (summary?.customers ?? []).map(({name,amount}): [string,number] => [name,amount])
    : Object.entries(summary?.period_customers ?? {})).sort((a,b) => b[1]-a[1]).slice(0,10);
  const comparisonCustomers = comparison?.key === comparisonKey && comparison.status === "ready" && !pendingMonths.length
    ? comparison.customers : undefined;
  const currentCustomers = summary?.period_customers ?? {};
  const customerChanges = comparisonCustomers ? Object.keys(currentCustomers).filter((label) => Object.hasOwn(comparisonCustomers, label))
    .map((label) => ({label,value:currentCustomers[label] - comparisonCustomers[label]}))
    .filter(({value}) => value !== 0).sort((a,b) => Math.abs(b.value) - Math.abs(a.value)).slice(0,10) : [];
  const formatCents = (value: number) => money.format(value / 100);
  const total = summary?.total ?? 0;
  const rankedRoutes = summary?.routes ?? [];
  const sortedRoutes = [...rankedRoutes].sort((a,b) => routeSort === "amount-asc" ? a.amount-b.amount : routeSort === "name-asc" ? a.name.localeCompare(b.name) : routeSort === "count-desc" ? b.count-a.count : routeSort === "customers-desc" ? b.customers-a.customers : b.amount-a.amount);
  const chartMonths = salesTrend(summary?.months ?? {}, partialMonths, chartMode);
  const latestMonth = chartMonths.at(-1);
  const previousMonth = chartMonths.at(-2);
  const comparable = latestMonth && previousMonth &&
    !partialMonths.some((month) => month >= previousMonth.date && month <= latestMonth.date);
  const monthChange = comparable && previousMonth.amount !== 0
    ? ((latestMonth.amount - previousMonth.amount) / Math.abs(previousMonth.amount)) * 100 : null;
  const chartSigned = chartMonths.some(({ value }) => value < 0);
  const chartScale = chartMonths.reduce((max, { value }) => Math.max(max, Math.abs(value)), 1);
  const rank = (field: "seller" | "location") =>
    Object.entries((field === "seller" ? summary?.sellers : summary?.locations) ?? {})
      .sort((a,b) => b[1]-a[1]).slice(0,8).map(([label,value]) => ({label,value}));
  const clearFilters = () => { setSeller(""); setLocation(""); setRoute(""); setPayment(""); setCustomer(""); setMinimum(""); setMaximum(""); setQuery(""); setSort("date-desc"); setPage(0); };
  const toggleInvoiceSort = (key: "date" | "number" | "customer" | "route" | "payment" | "amount" | "seller" | "location") => {
    const next = sort === `${key}-asc` ? `${key}-desc` : `${key}-asc`;
    setSort(next); setPage(0);
  };

  const InvoicePanel = personal ? Card : "section";
  return <SalesCustomerProvider companyId={companyId} account={account ?? (cad ? "5616726" : null)} personal={personal}><section className={`eva-dashboard eva-sales-pro${personal ? " eva-personal-sales" : ""}`}>
    <PageHeader title={personal ? t("Mis ventas", "My sales") : t("Ventas General", "Company sales")}/>
    {cad && !personal && <nav className="eva-sales-nav" aria-label="Ventas">
      <InternalTab active={tab === "sales"} onClick={() => setTab("sales")}><Icon name="sales" />{t("Facturación", "Invoicing")}</InternalTab>
      <InternalTab active={tab === "visits"} onClick={() => setTab("visits")}><Icon name="route" />{t("Visitas", "Visits")}</InternalTab>
      {showDiagnostics && <InternalTab active={tab === "history"} onClick={() => setTab("history")}><Icon name="folder" />{t("Histórico compacto", "Compact history")}</InternalTab>}
    </nav>}
    {tab === "history" ? <CompactSalesHistory companyId={companyId} /> : tab === "visits" ? <SalesVisitBoard companyId={companyId} account={account} canEdit={canEditVisits} personal={personal} showSummary /> : <>

      {personal && <>
        <dl className="m-0 grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6" aria-label={t("Indicadores de ventas","Sales metrics")}>{[
          ...Object.entries({day:t("Hoy","Today"),week:t("Semana","Week"),month:t("Mes","Month"),year:t("Año","Year")}).map(([key,label])=>{
            const item=periodTotals?.key===periodKey ? periodTotals.entries[key] : undefined;
            const unverified=item?.pending?.some((month)=>month!==openMonth||!commercialStatus?.current_covered);
            return {label,value:item && (!unverified||item.count>0) ? formatCents(item.total) : "—"};
          }),
          {label:t("Facturas","Invoices"),value:summary&&periodHasMeasuredAmounts?count:"—"},
          {label:t("Clientes activos","Active customers"),value:summary&&periodHasMeasuredAmounts?summary.customers_count:"—"},
        ].map(({label,value})=><Card key={label} className="min-w-0 gap-0 border-border py-2 shadow-none">
          <CardContent className="grid min-w-0 content-start gap-0.5 px-2.5">
            <dt className="text-xs leading-tight text-muted-foreground">{label}</dt>
            <dd className="m-0 break-words text-sm leading-tight font-semibold tabular-nums sm:text-base">{value}</dd>
          </CardContent>
        </Card>)}</dl>
        <div className="grid min-w-0 items-start gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <CommercialTrend company={companyId} day={businessDay} filters={filters} revision={commercialVersion}/>
          {hasData && periodRanking.length > 0 && <SellerRanking title={t("Principales clientes del período","Top customers for the period")}
            rows={periodRanking} format={formatCents} />}
        </div>
        <div className="eva-dense-sales-actions">
          <small>{firstMonth} – {lastDate}</small>
          <Button type="button" variant="outline" className="border-border" onClick={() => setSellerFiltersOpen(true)}>
            <SlidersHorizontal />{t("Filtros","Filters")}{activeFilters>0&&" ("+activeFilters+")"}
          </Button>
          <ActionTooltip label={t("Exportar CSV","Export CSV")}><Button type="button" size="icon" variant="outline" className="border-border" aria-label={t("Exportar CSV","Export CSV")}
            disabled={exporting||loading||Boolean(error)||!count} onClick={() => void exportSales()}><Download /></Button></ActionTooltip>
        </div>
        {exportError && <p role="alert">{t("No se pudo exportar el período.","Could not export this period.")}</p>}
      </>}
      <SalesFilters personal={personal} open={sellerFiltersOpen} onOpenChange={setSellerFiltersOpen} title={t("Filtros de ventas","Sales filters")}>
        {!personal && <div className="eva-sales-toolbar"><h2>{t("Filtros de ventas","Sales filters")}</h2>
          <button type="button" className="secondary" aria-expanded={advanced} onClick={()=>setAdvanced(!advanced)}>
            {advanced?t("Ocultar avanzados","Hide advanced"):t("Avanzados","Advanced")}</button></div>}
        <div className="eva-sales-filter-grid">
          {personal && <label>Locación<select value={location} disabled={locations.length <= 1} onChange={(event) => { setLocation(event.target.value); setCustomer(""); setRoute(""); setPayment(""); setPage(0); }}>
            {locations.length !== 1 && <option value="">{locations.length ? "Todas mis locaciones" : "Sin locaciones asignadas"}</option>}
            {locations.map(name => <option key={name}>{name}</option>)}
          </select></label>}
          <label>Período<select value={range} onChange={(event) => { if (event.target.value === "custom") openRange(); else { setRange(event.target.value); setPage(0); } }}>
            {personal && <option value="day">{t("Hoy", "Today")}</option>}
            <option value="month">Este mes</option><option value="week">{personal ? t("Esta semana", "This week") : "Últimos 7 días"}</option>
            {personal && <option value="year">{t("Este año", "This year")}</option>}<option value="rolling">Últimos 30 días</option><option value="custom">Rango de meses</option>
          </select></label>
          {range === "custom" && <button type="button" className="secondary" onClick={openRange}>{period} — {viewEnd} · Editar</button>}
          {rangeOpen && personal && <SharedModal title={t("Rango de meses","Month range")} onClose={()=>setRangeOpen(false)}>
            <DateRangePicker from={period+"-01"} to={viewEnd+"-01"} min="2025-01-01" max={businessDay} clearable={false}
              onApply={(from,to)=>{
                const startMonth=from.slice(0,7), endMonth=to.slice(0,7);
                setPeriod(startMonth);setViewEnd(endMonth);setAppliedRange({from:startMonth,to:endMonth});
                setRange("custom");setPage(0);setRetry(value=>value+1);setRangeOpen(false);
              }} />
          </SharedModal>}
          {rangeOpen && !personal && <SharedModal title={t("Rango de meses","Month range")} onClose={() => setRangeOpen(false)}><div className="eva-range-grid">
              <div role="group" aria-label="Desde"><strong>Desde</strong><DashboardPeriod value={draftFrom} onChange={setDraftFrom} /></div>
              <div role="group" aria-label="Hasta"><strong>Hasta</strong><DashboardPeriod value={draftTo} onChange={setDraftTo} /></div>
            </div>
            {draftFrom > draftTo && <p role="alert">El inicio debe ser anterior o igual al final.</p>}
            <div className="eva-range-actions"><button type="button" className="secondary" onClick={() => setRangeOpen(false)}>Cancelar</button><button type="button" disabled={draftFrom < "2025-01" || draftFrom > draftTo} onClick={() => { setPeriod(draftFrom); setViewEnd(draftTo); setAppliedRange({from:draftFrom,to:draftTo}); setRange("custom"); setPage(0); setRetry(value => value+1); setRangeOpen(false); }}>Consultar rango</button></div>
          </SharedModal>}
          {personal && (customers.length > 0 || customer) && <div>
            <span>{t("Cliente","Customer")}</span>
            <Combobox items={customers} value={customer || null} onValueChange={(name) => { setCustomer(name ?? ""); setPage(0); }}>
              <ComboboxInput aria-label={t("Cliente","Customer")} placeholder={t("Todos los clientes","All customers")} showClear/>
              <div ref={setCustomerOptionsPortal}/>
              {customerOptionsPortal && <ComboboxContent container={customerOptionsPortal}>
                <ComboboxEmpty>{t("Sin coincidencias","No matches")}</ComboboxEmpty>
                <ComboboxList>{(name: string) => <ComboboxItem key={name} value={name}>{name}</ComboboxItem>}</ComboboxList>
              </ComboboxContent>}
            </Combobox>
          </div>}
          {(!personal || routes.length > 0 || route) && <label>Territorio / ruta comercial<select value={route} onChange={(event) => { setRoute(event.target.value); setPage(0); }}>
            <option value="">Todas las rutas</option>{routes.map((value) => <option key={value}>{value}</option>)}
          </select></label>}
          {personal && (payments.length > 0 || payment) && <label>Tipo de pago (si está registrado)<select value={payment} onChange={(event) => { setPayment(event.target.value); setPage(0); }}>
            <option value="">Todos (cuando esté disponible)</option>{payments.map((value) => <option key={value} value={value}>{paymentLabels[value] || value}</option>)}
          </select></label>}
          {!personal && <label>Vendedor<select value={seller} onChange={(event) => { setSeller(event.target.value); setPage(0); }}>
            <option value="">Todos</option>{options("seller").map((name) => <option key={name}>{name}</option>)}
          </select></label>}
          {!personal && <label>Locación<select value={location} onChange={(event) => { setLocation(event.target.value); setPage(0); }}>
            <option value="">Todas</option>{options("location").map((name) => <option key={name}>{name}</option>)}
          </select></label>}
          <label hidden={!personal && !advanced}>Importe mínimo (USD)<input type="number" min="0" step="0.01" value={minimum} aria-invalid={invalidAmount} onChange={(event) => { setMinimum(event.target.value); setPage(0); }} /></label>
          <label hidden={!personal && !advanced}>Importe máximo (USD)<input type="number" min="0" step="0.01" value={maximum} aria-invalid={invalidAmount} onChange={(event) => { setMaximum(event.target.value); setPage(0); }} /></label>
          <label hidden={!personal && !advanced}>Ordenar por<select value={sort} onChange={(event) => { setSort(event.target.value); setPage(0); }}>
            <option value="date-desc">Fecha: más reciente</option><option value="date-asc">Fecha: más antigua</option>
            <option value="amount-desc">Importe: mayor a menor</option><option value="amount-asc">Importe: menor a mayor</option><option value="customer-asc">Cliente: A–Z</option><option value="customer-desc">Cliente: Z–A</option><option value="number-asc">Factura: ascendente</option><option value="number-desc">Factura: descendente</option>
            {personal && <>
              <option value="route-asc">Ruta: A–Z</option><option value="route-desc">Ruta: Z–A</option>
              <option value="location-asc">Locación: A–Z</option><option value="location-desc">Locación: Z–A</option>
              <option value="payment-asc">Pago registrado: A–Z</option><option value="payment-desc">Pago registrado: Z–A</option>
            </>}
          </select></label>
          <label>Buscar cliente o factura<input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label>
          {(seller || (location && (!personal || locations.length > 1)) || route || payment || customer || minimum || maximum || query || sort !== "date-desc") && <button type="button" className="secondary" onClick={clearFilters}>Limpiar filtros</button>}
        </div>
        <div className="eva-sales-chips">{([ [seller,setSeller], [personal && locations.length === 1 ? "" : location,setLocation], [route,setRoute], [payment,setPayment], [customer,setCustomer], [minimum,setMinimum], [maximum,setMaximum], [query,setQuery] ] as const).map(([value,set], index) => value && <button key={index} type="button" className="secondary" onClick={() => { set(""); setPage(0); }}>{["Vendedor", "Locación", "Ruta", "Pago", "Cliente", "Mín.", "Máx.", "Búsqueda"][index]}: {value} ×</button>)}</div>
        {invalidAmount && <p role="alert">Revisa el rango: el importe mínimo no puede superar el máximo y ambos deben ser números válidos.</p>}
        {personal && <footer><Button type="button" variant="outline" onClick={()=>setSellerFiltersOpen(false)}>{t("Listo","Done")}</Button></footer>}
      </SalesFilters>
      {loading && <Loading>{"Consultando ventas…"}</Loading>}
      {error && <div className="eva-feedback" role="alert">
        <strong>{/statement timeout/i.test(error) ? "La consulta excedió el tiempo de espera." : "No se pudo consultar el período."}</strong>
        {showDiagnostics && <p>{error}</p>}<button type="button" className="secondary" onClick={() => setRetry((value) => value + 1)}>Reintentar</button>
      </div>}
      {showDiagnostics && pendingMonths.length > 0 && <p className="eva-feedback" role="status">
        {!showDiagnostics ? t("Hay ventas pendientes de incorporar en el período seleccionado. Los totales pueden cambiar.", "Some sales are pending for this period. Totals may change.") : <>
        {pendingMonths.length === 1 ? "1 mes" : `${pendingMonths.length} meses`} con cobertura o caché pendiente ({pendingMonths.map((date) => monthLabel.format(new Date(date + "T00:00Z"))).join(", ")}).
        {" "}Los totales pueden estar incompletos. El histórico se importa por días cerrados en Nueva York.
        </>}
      </p>}
      {showDiagnostics && commercialStatus && <p className="muted">
        {commercialStatus.last_closed_block && <>Último bloque histórico consolidado hasta {commercialStatus.last_closed_block}. </>}
        {commercialStatus.observed_at
          ? <>Última captura comercial provisional: {new Intl.DateTimeFormat("es", {dateStyle:"medium",timeStyle:"short",timeZone:"America/New_York"}).format(new Date(commercialStatus.observed_at))} (Nueva York). {commercialStatus.modified_day !== commercialStatus.day && (commercialStatus.priority_day === commercialStatus.day ? "Recuperación de ventanas anteriores pendiente." : "Captura del día pendiente.")}</>
          : "Primera captura comercial intradía pendiente."}
      </p>}
      {!loading && !error && !hasData && <p className="eva-feedback" role="status">{t("Sin ventas disponibles para este período.", "No sales available for this period.")}</p>}
      {(loading || error) && hasData && <p role="status">{error ? "Se muestran los últimos resultados disponibles para estos filtros." : "Actualizando ventas. Se muestran los últimos resultados disponibles."}</p>}
      {hasData && <>
      {!personal && <><div className="eva-sales-toolbar">
        <button type="button" className="secondary" disabled={exporting || loading || Boolean(error) || !count} onClick={() => void exportSales()}>
          {exporting ? "Exportando…" : "Exportar ventas CSV"}
        </button>
        {exportError && <span role="alert">{showDiagnostics ? exportError : t("No se pudo exportar el período.", "Could not export this period.")}</span>}
      </div>
      <DashboardMetrics items={[
        { label: "Ventas facturadas", icon: "sales", value: hasData && periodHasMeasuredAmounts ? money.format(total / 100) : "—" },
        { label: "Facturas", icon: "invoice", value: hasData && periodHasMeasuredAmounts ? count.toLocaleString("es") : "—" },
        { label: "Clientes", icon: "people", value: hasData && periodHasMeasuredAmounts ? (summary?.customers_count ?? 0).toLocaleString("es") : "—" },
        { label: "Factura promedio", icon: "wallet", value: count ? money.format(total / count / 100) : "—" },
      ]} />
      </>}
      <div className="eva-sales-toolbar">
        <button type="button" className="secondary" onClick={() => void comparePeriod()}
          disabled={loading || Boolean(error) || (comparison?.key === comparisonKey && comparison.status === "loading")}>
          Comparar con el período anterior
        </button>
        {comparison?.key === comparisonKey && <span role="status">
          {comparison.status === "loading" ? "Consultando período anterior…" :
            comparison.status === "error" ? "No se pudo consultar el período anterior." :
            comparison.status === "incomplete" ? t("El período anterior todavía está incompleto.", "The previous period is still incomplete.") :
            !pendingMonths.length && comparison.total !== undefined &&
            `Misma duración y filtros · Anterior ${money.format(comparison.total / 100)} · Variación ${money.format((total - comparison.total) / 100)}`}
        </span>}
      </div>
      {personal && customerChanges.length > 0 && <SellerRanking
        title={t("Clientes presentes en ambas clasificaciones","Customers ranked in both periods")}
        rows={customerChanges.map(({label,value})=>[label,value])} format={formatCents} />}
      {showDiagnostics && <section className="card">
        <div className="eva-sales-toolbar"><h2>Productos y rentabilidad estimada</h2>
          <button type="button" className="secondary" disabled={loading || !!error || (!!breakdown && !breakdown.data && !breakdown.error)}
            onClick={() => void loadProducts()}>Consultar desglose</button>
        </div>
        {breakdown?.error && <p role="alert">{showDiagnostics ? breakdown.error : t("No se pudo consultar el desglose del período.", "Could not load the breakdown for this period.")}</p>}
        {breakdown && !breakdown.data && !breakdown.error && <p role="status">Consultando líneas comerciales…</p>}
        {breakdown?.data && <ProductSummary data={breakdown.data} />}
      </section>}
      {!personal && <div className="eva-workbench-pair eva-sales-charts">
        <section className="card">
          <div className="eva-sales-toolbar"><h2>{t("Evolución de facturación", "Revenue trend")}</h2><div className="eva-sales-toggle"><button type="button" className="secondary" aria-pressed={chartMode === "monthly"} onClick={() => setChartMode("monthly")}>Mensual</button><button type="button" className="secondary" aria-pressed={chartMode === "cumulative"} onClick={() => setChartMode("cumulative")}>Acumulada</button></div></div>
          {chartMonths.length > 0 && <div className="eva-sales-chart-scroll">
            <ol className="eva-sales-columns" data-signed={chartSigned}>
              {chartMonths.map(({date, value, partial}) => <li key={date}>
                <ActionTooltip label={formatCents(value)}><strong aria-label={formatCents(value)}>{compactMoney.format(value / 100)}</strong></ActionTooltip>
                <div className="eva-sales-column-track" aria-hidden="true">
                  <span data-negative={value < 0} style={{ height: `${(chartSigned ? 50 : 100) * Math.abs(value) / chartScale}%` }} />
                </div>
                <span>{monthLabel.format(new Date(date + "T00:00Z"))}{partial && <> · {t("parcial", "partial")}</>}</span>
              </li>)}
            </ol>
          </div>}
          {!chartMonths.length && <p className="muted">{pendingMonths.length ? "Sin ventas disponibles todavía para estos filtros." : "Sin datos para estos filtros."}</p>}
          {comparable && <p className="muted">{t("Variación entre los dos últimos meses visibles", "Change across the last two visible months")}: <strong>{monthChange === null ? t("Sin base de comparación", "No comparison baseline") : `${monthChange >= 0 ? "+" : ""}${monthChange.toFixed(1)}%`}</strong></p>}
        </section>
        <section className="card">
          <WorkbenchChart title={t("Principales clientes del período", "Top customers for the period")} format={formatCents}
            items={periodRanking.map(([label, value]) => ({ label, value }))} renderLabel={(label) => <SalesCustomerLink name={label} />} />
        </section>
      </div>}
      {!personal && <div className="eva-sales-rankings"><section className="card"><WorkbenchChart title="Ventas por vendedor" items={rank("seller")} format={formatCents} onSelect={(label) => { setSeller(seller === label ? "" : label); setPage(0); }} /></section><section className="card"><WorkbenchChart title="Ventas por locación" items={rank("location")} format={formatCents} onSelect={(label) => { setLocation(location === label ? "" : label); setPage(0); }} /></section></div>}
      {personal && <Card className="min-w-0 gap-2 border-border px-3 py-3 shadow-none">
          <h2 className="m-0 text-sm font-semibold">{t("Ventas por territorio o ruta","Sales by territory or route")}</h2>
          <Table className="table-fixed text-xs"><TableHeader><TableRow className="border-border">
            <SortHeader compact label="Ruta" active={routeSort === "name-asc"} direction="asc" onClick={() => setRouteSort("name-asc")} />
            <SortHeader compact label="Facturación" active={routeSort.startsWith("amount-")} direction={routeSort === "amount-asc" ? "asc" : "desc"} onClick={() => setRouteSort(routeSort === "amount-desc" ? "amount-asc" : "amount-desc")} />
            <SortHeader compact label="Facturas" active={routeSort === "count-desc"} direction="desc" onClick={() => setRouteSort("count-desc")} />
            <SortHeader compact label="Clientes" active={routeSort === "customers-desc"} direction="desc" onClick={() => setRouteSort("customers-desc")} />
          </TableRow></TableHeader><TableBody>{sortedRoutes.slice(0,10).map((row) => <TableRow key={row.name} className="border-border">
            <TableCell className="whitespace-normal break-words">{routes.includes(row.name) ?
              <Button type="button" variant="link" className="h-auto whitespace-normal break-words border-0 bg-transparent p-0 text-left text-xs text-foreground"
                aria-pressed={route === row.name} onClick={()=>{setRoute(route===row.name?"":row.name);setPage(0);}}>{row.name}</Button> : row.name}</TableCell>
            <TableCell className="break-words whitespace-normal tabular-nums">{formatCents(row.amount)}</TableCell>
            <TableCell>{row.count}</TableCell><TableCell>{row.customers}</TableCell>
          </TableRow>)}
            {!sortedRoutes.length && <TableRow><TableCell colSpan={4}>{t("Sin datos para estas rutas.","No data for these routes.")}</TableCell></TableRow>}</TableBody></Table>
      </Card>}
      <InvoicePanel className={personal ? "min-w-0 gap-2 border-border px-3 py-3 shadow-none" : "card"}><div className="eva-sales-toolbar"><h2>{t("Facturas", "Invoices")}</h2><span className="muted">{count.toLocaleString()} registros</span></div>
        {detailError && <p role="alert">{detailError}</p>}
        {detailLoading && <Loading>Consultando facturas…</Loading>}
        {visible.length ? <>
          {personal ? <Table className="table-fixed border-collapse text-xs" aria-label={t("Facturas","Invoices")}>
            <TableHeader><TableRow className="border-border">
              <SortHeader compact label={t("Factura","Invoice")} active={sort.startsWith("number-")} direction={sort.endsWith("asc")?"asc":"desc"} onClick={()=>toggleInvoiceSort("number")} />
              <SortHeader compact label={t("Cliente","Customer")} active={sort.startsWith("customer-")} direction={sort.endsWith("asc")?"asc":"desc"} onClick={()=>toggleInvoiceSort("customer")} />
              <SortHeader compact label={t("Importe","Amount")} active={sort.startsWith("amount-")} direction={sort.endsWith("asc")?"asc":"desc"} onClick={()=>toggleInvoiceSort("amount")} />
            </TableRow></TableHeader>
            <TableBody>{visible.map((row)=><TableRow key={JSON.stringify([row.number,row.date,row.customer])} className="border-border">
              <TableCell className="break-words whitespace-normal"><strong>{row.number}</strong><span className="block text-muted-foreground">{row.date}</span></TableCell>
              <TableCell className="break-words whitespace-normal"><SalesCustomerLink name={row.customer} />
                <span className="block text-muted-foreground">{[row.location,saleRoute(row),paymentLabels[salePayment(row)] || salePayment(row) || t("Pago no registrado","Payment unrecorded")].filter(Boolean).join(" · ")}</span>
              </TableCell>
              <TableCell className="break-words whitespace-normal tabular-nums">{formatCents(row.amount)}</TableCell>
            </TableRow>)}</TableBody>
          </Table> : <div className="table-scroll"><table className="eva-mobile-records eva-sales-table">
            <thead><tr>
              <SortHeader label="Factura" active={sort.startsWith("number-")} direction={sort === "number-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("number")} />
              <SortHeader label="Fecha" active={sort.startsWith("date-")} direction={sort === "date-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("date")} />
              <SortHeader label="Cliente" active={sort.startsWith("customer-")} direction={sort === "customer-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("customer")} />
              <SortHeader label="Vendedor" active={sort.startsWith("seller-")} direction={sort === "seller-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("seller")} /><SortHeader label="Locación" active={sort.startsWith("location-")} direction={sort === "location-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("location")} />
              <SortHeader label="Importe" active={sort.startsWith("amount-")} direction={sort === "amount-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("amount")} />
            </tr></thead>
            <tbody key={currentPage} className="eva-page-enter">{visible.map((row) =>
              <tr key={JSON.stringify([row.number,row.date,row.customer])}>
                <td data-label="Factura"><a href={transactionLink(row.number,row.id)} target="_blank" rel="noreferrer">{row.number}</a></td>
                <td data-label="Fecha">{row.date}</td><td data-label="Cliente"><SalesCustomerLink name={row.customer} /></td>
                <td data-label="Vendedor">{row.seller || "—"}</td><td data-label="Locación">{row.location || "—"}</td>
                <td data-label="Importe">{money.format(row.amount/100)}</td>
              </tr>)}</tbody></table></div>}
          <div className="row"><button className="secondary" disabled={!currentPage} onClick={() => setPage(currentPage-1)}><Icon name="left" />Anterior</button>
            <span>Página {currentPage+1} de {Math.max(1,Math.ceil(count/pageSize))}</span>
            <button className="secondary" disabled={(currentPage+1)*pageSize>=count} onClick={() => setPage(currentPage+1)}>Siguiente<Icon name="right" /></button></div>
        </> : !loading && !detailLoading && !detailError && <p>{hasData ? "Sin facturas para estos filtros." : "No hay facturas guardadas en EVA para este período."}</p>}
      </InvoicePanel>
      </>}
    </>}
  </section></SalesCustomerProvider>;
}

function SellerRanking({title,rows,format}: {title:string; rows:[string,number][]; format:(amount:number)=>string}) {
  const t=usePortalText();
  return <Card className="min-w-0 gap-2 border-border px-3 py-3 shadow-none">
    <h2 className="m-0 text-sm font-semibold">{title}</h2>
    <Table className="text-xs" aria-label={title}>
      <TableHeader><TableRow className="border-border"><TableHead>{t("Cliente","Customer")}</TableHead><TableHead className="text-right">{t("Importe","Amount")}</TableHead></TableRow></TableHeader>
      <TableBody>{rows.map(([name,amount])=><TableRow key={name} className="border-border">
        <TableCell className="whitespace-normal break-words"><SalesCustomerLink name={name} /></TableCell>
        <TableCell className="text-right tabular-nums">{format(amount)}</TableCell>
      </TableRow>)}</TableBody>
    </Table>
  </Card>;
}

function SalesFilters({personal,open,onOpenChange,title,children}: {
  personal: boolean; open: boolean; onOpenChange:(open:boolean)=>void; title:string; children:ReactNode;
}) {
  if (!personal) return <div className="card eva-sales-controls" aria-label={title}>{children}</div>;
  return <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent side="bottom" aria-describedby={undefined} className="eva-filter-sheet max-h-[80dvh] overflow-y-auto p-4">
      <SheetHeader className="p-0 pr-8"><SheetTitle>{title}</SheetTitle></SheetHeader>
      {children}
    </SheetContent>
  </Sheet>;
}
