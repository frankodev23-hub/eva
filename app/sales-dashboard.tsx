"use client";

import { usePortalText } from "./account-menu";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./client";
import { DashboardPeriod } from "./dashboard-period";
import { DashboardMetrics, Loading } from "./dashboard-ui";
import { transactionLink } from "./document-links";
import { Icon } from "./eva-icon";
import { CompactSalesHistory } from "./compact-sales-history";
import { WorkbenchChart } from "./workbench-chart";
import { type SalesInvoice as Invoice } from "./netsuite-sync";
import { SalesCustomerLink, SalesCustomerProvider } from "./sales-customer-link";
import { SalesVisitBoard } from "./sales-visit-board";

type Summary = {
  count: number; available: number; customers_count: number; total: number;
  months: Record<string, number>; pending: string[];
  customers: { name: string; amount: number; count: number; first: string; last: string }[];
  routes: { name: string; amount: number; count: number; customers: number }[];
  sellers: Record<string, number>; locations: Record<string, number>;
  period_customers: Record<string, number>; options: Record<string, string[]>;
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
function SortHeader({ label, active, direction, onClick }: { label: string; active: boolean; direction: "asc" | "desc"; onClick: () => void }) {
  return <th scope="col" aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : "none"}>
    <button type="button" className="eva-sort-button" onClick={onClick}>{label}<span aria-hidden="true">{active ? direction === "asc" ? " ↑" : " ↓" : " ↕"}</span></button>
  </th>;
}
export function SalesDashboard({ companyId, cad, revision = 0, personal = false, account = null, canEditVisits = true, management = false, primaryLocation = "" }: { companyId: string; cad: boolean; revision?: number; personal?: boolean; account?: string | null; canEditVisits?: boolean; management?: boolean; primaryLocation?: string }) {
  const t = usePortalText();
  const [period, setPeriod] = useState(() => today().slice(0, 7));
  const [viewEnd, setViewEnd] = useState(period);
  const [range, setRange] = useState("month");
  const [appliedRange, setAppliedRange] = useState<{ from: string; to: string }>();
  const rangeDialog = useRef<HTMLDialogElement>(null);
  const [draftFrom, setDraftFrom] = useState(period);
  const [draftTo, setDraftTo] = useState(viewEnd);
  function openRange() { setDraftFrom(period); setDraftTo(viewEnd); rangeDialog.current?.showModal(); }
  const [retry, setRetry] = useState(0);
  const [summary, setSummary] = useState<Summary>();
  const [visible, setVisible] = useState<Invoice[]>([]);
  const [detailError, setDetailError] = useState("");
  const [detailLoading, setDetailLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"sales" | "visits" | "history">(cad || personal ? "sales" : "visits");
  const [seller, setSeller] = useState("");
  const [location, setLocation] = useState(personal ? primaryLocation : "");
  useEffect(() => { if (personal) setLocation(primaryLocation); }, [personal, primaryLocation, companyId]);
  const [route, setRoute] = useState("");
  const [payment, setPayment] = useState("");
  const [customer, setCustomer] = useState("");
  const [minimum, setMinimum] = useState("");
  const [maximum, setMaximum] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("date-desc");
  const [customerSort, setCustomerSort] = useState<"amount-desc" | "amount-asc" | "name-asc" | "count-desc" | "first-asc" | "last-desc">("amount-desc");
  const [customerLowSort, setCustomerLowSort] = useState<"amount-asc" | "amount-desc" | "name-asc" | "count-asc" | "count-desc">("amount-asc");
  const [routeSort, setRouteSort] = useState<"amount-desc" | "amount-asc" | "name-asc" | "count-desc" | "customers-desc">("amount-desc");
  const [page, setPage] = useState(0);
  const [advanced, setAdvanced] = useState(false);
  const [chartMode, setChartMode] = useState<"monthly" | "cumulative">("monthly");
  const minimumCents = minimum === "" ? -Infinity : Math.round(Number(minimum) * 100);
  const maximumCents = maximum === "" ? Infinity : Math.round(Number(maximum) * 100);
  const invalidAmount = minimumCents > maximumCents || (minimum !== "" && !Number.isFinite(minimumCents)) || (maximum !== "" && !Number.isFinite(maximumCents));
  const businessDay = today();
  const rolling = new Date(businessDay + "T00:00:00Z");
  rolling.setUTCDate(rolling.getUTCDate() - (range === "week" ? 6 : 29));
  const customFrom = management && appliedRange ? appliedRange.from : period;
  const customTo = management && appliedRange ? appliedRange.to : viewEnd;
  const requestedFrom = range === "custom" ? customFrom + "-01" : range === "month" ? businessDay.slice(0,7) + "-01" : rolling.toISOString().slice(0,10);
  const firstMonth = requestedFrom < "2025-01-01" ? "2025-01-01" : requestedFrom;
  const [year, month] = customTo.split("-").map(Number);
  const endOfMonth = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const lastDate = range !== "custom" || endOfMonth > businessDay ? businessDay : endOfMonth;
  const archiveStart = personal ? "2025-01-01" : firstMonth;
  const archiveEnd = personal ? businessDay : lastDate;
  const filters = useMemo(() => ({
    seller, location, route, payment, customer, query,
    minimum: invalidAmount || minimum === "" ? null : Math.round(Number(minimum) * 100),
    maximum: invalidAmount || maximum === "" ? null : Math.round(Number(maximum) * 100),
  }), [seller, location, route, payment, customer, query, minimum, maximum, invalidAmount]);

  useEffect(() => {
    if (!cad || tab !== "sales" || !supabase) return;
    const controller = new AbortController();
    setLoading(true); setSummary(undefined); setError("");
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
  }, [companyId, firstMonth, lastDate, archiveStart, archiveEnd, cad, tab, revision, retry, filters]);

  const count = summary?.count ?? 0;
  const currentPage = Math.max(0, Math.min(page, Math.max(0, Math.ceil(count / pageSize) - 1)));
  useEffect(() => {
    if (!cad || tab !== "sales" || !supabase) return;
    const controller = new AbortController();
    setVisible([]); setDetailError(""); setDetailLoading(true);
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
  }, [companyId, firstMonth, lastDate, cad, tab, revision, retry, filters, sort, currentPage]);

  const pendingMonths = summary?.pending ?? [];
  const hasData = Boolean(summary?.available);
  const saleRoute = (row: Invoice) => row.route?.trim() || "";
  const salePayment = (row: Invoice) => row.paymentMethod?.trim().toLowerCase() || "";
  const options = (field: string) => summary?.options[field] ?? [];
  const routes = options("route");
  const payments = options("payment");
  const customers = options("customer");
  const periodRanking = Object.entries(summary?.period_customers ?? {}).sort((a,b) => b[1]-a[1]);
  const formatCents = (value: number) => money.format(value / 100);
  const total = summary?.total ?? 0;
  const rankedCustomers = summary?.customers ?? [];
  const sortedCustomers = [...rankedCustomers].sort((a,b) => customerSort === "amount-asc" ? a.amount-b.amount : customerSort === "name-asc" ? a.name.localeCompare(b.name) : customerSort === "count-desc" ? b.count-a.count : customerSort === "first-asc" ? a.first.localeCompare(b.first) : customerSort === "last-desc" ? b.last.localeCompare(a.last) : b.amount-a.amount);
  const rankedRoutes = summary?.routes ?? [];
  const sortedRoutes = [...rankedRoutes].sort((a,b) => routeSort === "amount-asc" ? a.amount-b.amount : routeSort === "name-asc" ? a.name.localeCompare(b.name) : routeSort === "count-desc" ? b.count-a.count : routeSort === "customers-desc" ? b.customers-a.customers : b.amount-a.amount);
  const monthly = Object.entries(summary?.months ?? {}).filter(([day]) => !pendingMonths.includes(day)).sort(([a],[b]) => a.localeCompare(b));
  const latestMonth = monthly.at(-1);
  const previousMonth = monthly.at(-2);
  const monthChange = latestMonth && previousMonth && previousMonth[1] !== 0
    ? ((latestMonth[1] - previousMonth[1]) / Math.abs(previousMonth[1])) * 100 : null;
  let cumulative = 0;
  const chartMonths = monthly.map(([date, value]) => {
    cumulative += value;
    return [date, chartMode === "monthly" ? value : cumulative] as const;
  });
  const chartSigned = chartMonths.some(([, value]) => value < 0);
  const chartScale = chartMonths.reduce((max, [, value]) => Math.max(max, Math.abs(value)), 1);
  const rank = (field: "seller" | "location") =>
    Object.entries((field === "seller" ? summary?.sellers : summary?.locations) ?? {})
      .sort((a,b) => b[1]-a[1]).slice(0,8).map(([label,value]) => ({label,value}));
  const clearFilters = () => { setSeller(""); setLocation(personal ? primaryLocation : ""); setRoute(""); setPayment(""); setCustomer(""); setMinimum(""); setMaximum(""); setQuery(""); setSort("date-desc"); setPage(0); };
  const toggleInvoiceSort = (key: "date" | "number" | "customer" | "route" | "payment" | "amount" | "seller" | "location") => {
    const next = sort === `${key}-asc` ? `${key}-desc` : `${key}-asc`;
    setSort(next); setPage(0);
  };

  return <SalesCustomerProvider companyId={companyId} account={account ?? (cad ? "5616726" : null)} personal={personal}><section className={`eva-dashboard eva-sales-pro${personal ? " eva-personal-sales" : ""}`}>
    <div className="eva-dashboard-heading"><h1>{personal ? t("Mis ventas", "My sales") : t("Ventas General", "Company sales")}</h1><span className="eva-sales-kicker">{t("Inteligencia comercial", "Sales intelligence")}</span></div>
    {cad && !personal && <nav className="eva-sales-nav" aria-label="Ventas">
      <button className="secondary" aria-pressed={tab === "sales"} onClick={() => setTab("sales")}><Icon name="sales" />{t("Facturación", "Invoicing")}</button>
      <button className="secondary" aria-pressed={tab === "visits"} onClick={() => setTab("visits")}><Icon name="route" />{t("Visitas", "Visits")}</button>
      <button type="button" className="secondary" aria-pressed={tab === "history"} onClick={() => setTab("history")}><Icon name="folder" />{t("Histórico compacto", "Compact history")}</button>
    </nav>}
    {tab === "history" ? <CompactSalesHistory companyId={companyId} /> : tab === "visits" ? <SalesVisitBoard companyId={companyId} account={account} canEdit={canEditVisits} personal={personal} showSummary /> : <>
      <section className="card eva-sales-controls">
        <div className="eva-sales-toolbar"><h2>Filtros de ventas</h2><button type="button" className="secondary" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>{advanced ? "Ocultar filtros avanzados" : "Filtros avanzados"}</button></div>
        <div className="eva-sales-filter-grid">
          {personal && <label>Locación<select value={location} onChange={(event) => { setLocation(event.target.value); setCustomer(""); setRoute(""); setPayment(""); setPage(0); }}>
            {primaryLocation && <option value={primaryLocation}>{primaryLocation} · Principal</option>}
            <option value="">Todas mis locaciones</option>
            {options("location").filter(name => normalized(name) !== normalized(primaryLocation)).sort().map(name => <option key={name}>{name}</option>)}
          </select></label>}
          <label>Período<select value={range} onChange={(event) => { if (event.target.value === "custom") openRange(); else { setRange(event.target.value); setPage(0); } }}>
            <option value="month">Este mes</option><option value="week">Últimos 7 días</option><option value="rolling">Últimos 30 días</option><option value="custom">Rango de meses</option>
          </select></label>
          {range === "custom" && <button type="button" className="secondary" onClick={openRange}>{period} — {viewEnd} · Editar</button>}
          <dialog ref={rangeDialog} className="eva-sales-lookup eva-range-dialog" aria-label="Seleccionar rango de meses">
            <div className="eva-sales-toolbar"><h2>Rango de meses</h2><button type="button" className="secondary" onClick={() => rangeDialog.current?.close()} aria-label="Cerrar">×</button></div>
            <div className="eva-range-grid">
              <div role="group" aria-label="Desde"><strong>Desde</strong><DashboardPeriod value={draftFrom} onChange={setDraftFrom} /></div>
              <div role="group" aria-label="Hasta"><strong>Hasta</strong><DashboardPeriod value={draftTo} onChange={setDraftTo} /></div>
            </div>
            {draftFrom > draftTo && <p role="alert">El inicio debe ser anterior o igual al final.</p>}
            <div className="eva-range-actions"><button type="button" className="secondary" onClick={() => rangeDialog.current?.close()}>Cancelar</button><button type="button" disabled={draftFrom < "2025-01" || draftFrom > draftTo} onClick={() => { setPeriod(draftFrom); setViewEnd(draftTo); setAppliedRange({from:draftFrom,to:draftTo}); setRange("custom"); setPage(0); setRetry(value => value+1); rangeDialog.current?.close(); }}>Consultar rango</button></div>
          </dialog>
          {personal && <label>Cliente<select value={customer} onChange={(event) => { setCustomer(event.target.value); setPage(0); }}>
            <option value="">Todos los clientes</option>{customers.map((name) => <option key={name}>{name}</option>)}
          </select></label>}
          {personal && <label>Ruta<select value={route} onChange={(event) => { setRoute(event.target.value); setPage(0); }}>
            <option value="">Todas las rutas</option>{routes.map((value) => <option key={value}>{value}</option>)}
          </select></label>}
          {personal && <label>Tipo de pago (si está registrado)<select value={payment} onChange={(event) => { setPayment(event.target.value); setPage(0); }}>
            <option value="">Todos (cuando esté disponible)</option>{payments.map((value) => <option key={value} value={value}>{paymentLabels[value] || value}</option>)}
          </select></label>}
          {!personal && <label>Vendedor<select value={seller} onChange={(event) => { setSeller(event.target.value); setPage(0); }}>
            <option value="">Todos</option>{options("seller").map((name) => <option key={name}>{name}</option>)}
          </select></label>}
          {!personal && <label>Locación<select value={location} onChange={(event) => { setLocation(event.target.value); setPage(0); }}>
            <option value="">Todas</option>{options("location").map((name) => <option key={name}>{name}</option>)}
          </select></label>}
          <label hidden={!advanced}>Importe mínimo (USD)<input type="number" min="0" step="0.01" value={minimum} aria-invalid={invalidAmount} onChange={(event) => { setMinimum(event.target.value); setPage(0); }} /></label>
          <label hidden={!advanced}>Importe máximo (USD)<input type="number" min="0" step="0.01" value={maximum} aria-invalid={invalidAmount} onChange={(event) => { setMaximum(event.target.value); setPage(0); }} /></label>
          <label hidden={!advanced}>Ordenar por<select value={sort} onChange={(event) => { setSort(event.target.value); setPage(0); }}>
            <option value="date-desc">Fecha: más reciente</option><option value="date-asc">Fecha: más antigua</option>
            <option value="amount-desc">Importe: mayor a menor</option><option value="amount-asc">Importe: menor a mayor</option><option value="customer-asc">Cliente: A–Z</option><option value="customer-desc">Cliente: Z–A</option><option value="number-asc">Factura: ascendente</option><option value="number-desc">Factura: descendente</option>
          </select></label>
          <label>Buscar cliente o factura<input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label>
          {(seller || location || route || payment || customer || minimum || maximum || query || sort !== "date-desc") && <button type="button" className="secondary" onClick={clearFilters}>Limpiar filtros</button>}
        </div>
        <div className="eva-sales-chips">{([ [seller,setSeller], [location,setLocation], [route,setRoute], [payment,setPayment], [customer,setCustomer], [minimum,setMinimum], [maximum,setMaximum], [query,setQuery] ] as const).map(([value,set], index) => value && <button key={index} type="button" className="secondary" onClick={() => { set(""); setPage(0); }}>{["Vendedor", "Locación", "Ruta", "Pago", "Cliente", "Mín.", "Máx.", "Búsqueda"][index]}: {value} ×</button>)}</div>
        {invalidAmount && <p role="alert">Revisa el rango: el importe mínimo no puede superar el máximo y ambos deben ser números válidos.</p>}
      </section>
      {loading && <Loading>{"Consultando ventas…"}</Loading>}
      {error && <div className="eva-feedback" role="alert">
        <strong>{/statement timeout/i.test(error) ? "La consulta excedió el tiempo de espera." : "No se pudo consultar el período."}</strong>
        <p>{error}</p><button type="button" className="secondary" onClick={() => setRetry((value) => value + 1)}>Reintentar</button>
      </div>}
      {pendingMonths.length > 0 && <p className="eva-feedback" role="status">Histórico parcial: {pendingMonths.length} meses con cobertura o caché pendiente. Los totales pueden estar incompletos.</p>}
      {!loading && !error && !hasData && <p className="eva-feedback" role="status">{pendingMonths.length ? "Todavía no hay ventas preparadas para tu usuario." : "No hay ventas guardadas para este período."}</p>}
      {(loading || error) && hasData && <p role="status">Resultados parciales. Los totales incluyen únicamente los meses consultados correctamente.</p>}
      {hasData && <>
      <DashboardMetrics items={[
        { label: "Ventas facturadas", icon: "sales", value: hasData ? money.format(total / 100) : "—" },
        { label: "Facturas", icon: "invoice", value: hasData ? count.toLocaleString("es") : "—" },
        { label: "Clientes", icon: "people", value: hasData ? (summary?.customers_count ?? 0).toLocaleString("es") : "—" },
        { label: "Factura promedio", icon: "wallet", value: count ? money.format(total / count / 100) : "—" },
      ]} />
      <div className="eva-workbench-pair eva-sales-charts">
        <section className="card">
          <div className="eva-sales-toolbar"><h2>{t("Evolución de facturación", "Revenue trend")}</h2><div className="eva-sales-toggle"><button type="button" className="secondary" aria-pressed={chartMode === "monthly"} onClick={() => setChartMode("monthly")}>Mensual</button><button type="button" className="secondary" aria-pressed={chartMode === "cumulative"} onClick={() => setChartMode("cumulative")}>Acumulada</button></div></div>
          {count > 0 && <div className="eva-sales-chart-scroll">
            <ol className="eva-sales-columns" data-signed={chartSigned}>
              {chartMonths.map(([date, value]) => <li key={date}>
                <strong title={formatCents(value)} aria-label={formatCents(value)}>{compactMoney.format(value / 100)}</strong>
                <div className="eva-sales-column-track" aria-hidden="true">
                  <span data-negative={value < 0} style={{ height: `${(chartSigned ? 50 : 100) * Math.abs(value) / chartScale}%` }} />
                </div>
                <span>{monthLabel.format(new Date(date + "T00:00Z"))}</span>
              </li>)}
            </ol>
          </div>}
          {!count && <p className="muted">Sin datos para estos filtros.</p>}
          {count > 0 && latestMonth && previousMonth && <p className="muted">{t("Variación entre los dos últimos meses visibles", "Change across the last two visible months")}: <strong>{monthChange === null ? t("Sin base de comparación", "No comparison baseline") : `${monthChange >= 0 ? "+" : ""}${monthChange.toFixed(1)}%`}</strong></p>}
        </section>
        <section className="card">
          <WorkbenchChart title={t("Principales clientes del período", "Top customers for the period")} format={formatCents}
            items={periodRanking.map(([label, value]) => ({ label, value }))} renderLabel={(label) => <SalesCustomerLink name={label} />} />
        </section>
      </div>
      {!personal && <div className="eva-sales-rankings"><section className="card"><WorkbenchChart title="Ventas por vendedor" items={rank("seller")} format={formatCents} onSelect={(label) => { setSeller(seller === label ? "" : label); setPage(0); }} /></section><section className="card"><WorkbenchChart title="Ventas por locación" items={rank("location")} format={formatCents} onSelect={(label) => { setLocation(location === label ? "" : label); setPage(0); }} /></section></div>}
      {personal && <div className="eva-report-grid">
        <section className="card eva-report-card"><h2>Clientes · volumen histórico</h2>
          <p className="muted">Acumulado desde la primera compra guardada en EVA, respetando los filtros activos.</p>
          <WorkbenchChart format={formatCents} title="Top 10 clientes por facturación" renderLabel={(label) => <SalesCustomerLink name={label} />} items={[...rankedCustomers].sort((a,b)=>b.amount-a.amount).slice(0,10).map((row)=>({label:row.name,value:row.amount}))} />
          <div className="table-scroll"><table className="eva-mobile-records"><thead><tr>
            <SortHeader label="Cliente" active={customerSort === "name-asc"} direction="asc" onClick={() => setCustomerSort("name-asc")} />
            <SortHeader label="Compras" active={customerSort.startsWith("amount-")} direction={customerSort === "amount-asc" ? "asc" : "desc"} onClick={() => setCustomerSort(customerSort === "amount-desc" ? "amount-asc" : "amount-desc")} />
            <SortHeader label="Facturas" active={customerSort === "count-desc"} direction="desc" onClick={() => setCustomerSort("count-desc")} />
            <SortHeader label="Primera compra" active={customerSort === "first-asc"} direction="asc" onClick={() => setCustomerSort("first-asc")} />
            <SortHeader label="Última compra" active={customerSort === "last-desc"} direction="desc" onClick={() => setCustomerSort("last-desc")} />
          </tr></thead><tbody>{sortedCustomers.slice(0,10).map((row) => <tr key={row.name}><td data-label="Cliente"><SalesCustomerLink name={row.name} /></td><td data-label="Compras">{money.format(row.amount/100)}</td><td data-label="Facturas">{row.count}</td><td data-label="Primera compra">{row.first}</td><td data-label="Última compra">{row.last}</td></tr>)}
            {!sortedCustomers.length && <tr><td colSpan={5}>Sin datos históricos.</td></tr>}</tbody></table></div>
          <h3>Clientes con menor volumen</h3>
          <WorkbenchChart format={formatCents} title="10 clientes con menor facturación" renderLabel={(label) => <SalesCustomerLink name={label} />} items={[...rankedCustomers].sort((a,b)=>a.amount-b.amount).slice(0,10).map((row)=>({label:row.name,value:row.amount}))} />
          <div className="table-scroll"><table className="eva-mobile-records"><thead><tr>
            <SortHeader label="Cliente" active={customerLowSort === "name-asc"} direction="asc" onClick={() => setCustomerLowSort("name-asc")} />
            <SortHeader label="Compras acumuladas" active={customerLowSort.startsWith("amount-")} direction={customerLowSort === "amount-asc" ? "asc" : "desc"} onClick={() => setCustomerLowSort(customerLowSort === "amount-asc" ? "amount-desc" : "amount-asc")} />
            <SortHeader label="Facturas" active={customerLowSort.startsWith("count-")} direction={customerLowSort === "count-asc" ? "asc" : "desc"} onClick={() => setCustomerLowSort(customerLowSort === "count-asc" ? "count-desc" : "count-asc")} />
          </tr></thead><tbody>{[...rankedCustomers].sort((a,b)=>customerLowSort === "name-asc" ? a.name.localeCompare(b.name) : customerLowSort === "amount-desc" ? b.amount-a.amount : customerLowSort === "count-asc" ? a.count-b.count : customerLowSort === "count-desc" ? b.count-a.count : a.amount-b.amount).slice(0,10).map((row) => <tr key={`low-${row.name}`}><td data-label="Cliente"><SalesCustomerLink name={row.name} /></td><td data-label="Compras acumuladas">{money.format(row.amount/100)}</td><td data-label="Facturas">{row.count}</td></tr>)}
            {!rankedCustomers.length && <tr><td colSpan={3}>Sin datos históricos.</td></tr>}</tbody></table></div>
        </section>
        <section className="card eva-report-card"><h2>Rutas · rendimiento</h2>
          <WorkbenchChart format={formatCents} title="Top 10 rutas por facturación" items={[...rankedRoutes].sort((a,b)=>b.amount-a.amount).slice(0,10).map((row)=>({label:row.name,value:row.amount}))} />
          <div className="table-scroll"><table className="eva-mobile-records"><thead><tr>
            <SortHeader label="Ruta" active={routeSort === "name-asc"} direction="asc" onClick={() => setRouteSort("name-asc")} />
            <SortHeader label="Facturación" active={routeSort.startsWith("amount-")} direction={routeSort === "amount-asc" ? "asc" : "desc"} onClick={() => setRouteSort(routeSort === "amount-desc" ? "amount-asc" : "amount-desc")} />
            <SortHeader label="Facturas" active={routeSort === "count-desc"} direction="desc" onClick={() => setRouteSort("count-desc")} />
            <SortHeader label="Clientes" active={routeSort === "customers-desc"} direction="desc" onClick={() => setRouteSort("customers-desc")} />
          </tr></thead><tbody>{sortedRoutes.slice(0,10).map((row) => <tr key={row.name}><td data-label="Ruta">{row.name}</td><td data-label="Facturación">{money.format(row.amount/100)}</td><td data-label="Facturas">{row.count}</td><td data-label="Clientes">{row.customers}</td></tr>)}
            {!sortedRoutes.length && <tr><td colSpan={4}>Sin datos para estas rutas.</td></tr>}</tbody></table></div>
        </section>
      </div>}
      <section className="card"><div className="eva-sales-toolbar"><h2>{t("Facturas", "Invoices")}</h2><span className="muted">{count.toLocaleString()} registros</span></div>
        {detailError && <p role="alert">{detailError}</p>}
        {detailLoading && <Loading>Consultando facturas…</Loading>}
        {visible.length ? <>
          <div className="table-scroll"><table className="eva-mobile-records eva-sales-table">
            <thead><tr>
              <SortHeader label="Factura" active={sort.startsWith("number-")} direction={sort === "number-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("number")} />
              <SortHeader label="Fecha" active={sort.startsWith("date-")} direction={sort === "date-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("date")} />
              <SortHeader label="Cliente" active={sort.startsWith("customer-")} direction={sort === "customer-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("customer")} />
              {!personal && <><SortHeader label="Vendedor" active={sort.startsWith("seller-")} direction={sort === "seller-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("seller")} /><SortHeader label="Locación" active={sort.startsWith("location-")} direction={sort === "location-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("location")} /></>}{personal && <><SortHeader label="Locación" active={sort.startsWith("location-")} direction={sort === "location-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("location")} /><SortHeader label="Ruta" active={sort.startsWith("route-")} direction={sort === "route-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("route")} /><SortHeader label="Pago registrado" active={sort.startsWith("payment-")} direction={sort === "payment-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("payment")} /></>}
              <SortHeader label="Importe" active={sort.startsWith("amount-")} direction={sort === "amount-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("amount")} />
            </tr></thead>
            <tbody key={currentPage} className="eva-page-enter">{visible.map((row) =>
              <tr key={JSON.stringify([row.number,row.date,row.customer])}>
                <td data-label="Factura">{personal ? <strong>{row.number}</strong> : <a href={transactionLink(row.number,row.id)} target="_blank" rel="noreferrer">{row.number}</a>}</td>
                <td data-label="Fecha">{row.date}</td><td data-label="Cliente"><SalesCustomerLink name={row.customer} /></td>
                {!personal && <><td data-label="Vendedor">{row.seller || "—"}</td><td data-label="Locación">{row.location || "—"}</td></>}
                {personal && <><td data-label="Locación">{row.location || "—"}</td><td data-label="Ruta">{saleRoute(row) || "—"}</td><td data-label="Pago registrado">{paymentLabels[salePayment(row)] || salePayment(row) || "No registrado"}</td></>}
                <td data-label="Importe">{money.format(row.amount/100)}</td>
              </tr>)}</tbody></table></div>
          <div className="row"><button className="secondary" disabled={!currentPage} onClick={() => setPage(currentPage-1)}><Icon name="left" />Anterior</button>
            <span>Página {currentPage+1} de {Math.max(1,Math.ceil(count/pageSize))}</span>
            <button className="secondary" disabled={(currentPage+1)*pageSize>=count} onClick={() => setPage(currentPage+1)}>Siguiente<Icon name="right" /></button></div>
        </> : !loading && !detailLoading && !detailError && <p>{hasData ? "Sin facturas para estos filtros." : "No hay facturas guardadas en EVA para este período."}</p>}
      </section>
      </>}
    </>}
  </section></SalesCustomerProvider>;
}
