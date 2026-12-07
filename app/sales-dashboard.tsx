"use client";

import { usePortalText } from "./account-menu";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "./client";
import { DashboardPeriod } from "./dashboard-period";
import { DashboardMetrics, Loading } from "./dashboard-ui";
import { transactionLink } from "./document-links";
import { Icon } from "./eva-icon";
import { type SalesInvoice as Invoice } from "./netsuite-sync";
import { SalesVisitBoard } from "./sales-visit-board";

type Month = { month: string; updated_at: string; invoices: Invoice[] };
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const today = () => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "America/New_York" }).format(new Date());
const monthLabel = new Intl.DateTimeFormat("es", { month: "short", year: "numeric", timeZone: "UTC" });
const pageSize = 25;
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
function ReportBars({ title, items, format = (value: number) => money.format(value / 100) }: { title: string; items: { label: string; value: number }[]; format?: (value: number) => string }) {
  const max = Math.max(1, ...items.map((item) => Math.abs(item.value)));
  return <section className="eva-report-chart" aria-label={title}>
    <h3>{title}</h3>
    {items.length ? <ol>{items.map((item, index) => <li key={`${item.label}-${index}`}>
      <span className="eva-report-chart-label" title={item.label}>{item.label}</span>
      <span className="eva-report-chart-track"><span style={{ width: `${Math.max(1, Math.abs(item.value) / max * 100)}%` }} /></span>
      <strong>{format(item.value)}</strong>
    </li>)}</ol> : <p className="muted">Sin datos para mostrar.</p>}
  </section>;
}

export function SalesDashboard({ companyId, cad, revision = 0, personal = false, account = null, canEditVisits = true }: { companyId: string; cad: boolean; revision?: number; personal?: boolean; account?: string | null; canEditVisits?: boolean }) {
  const t = usePortalText();
  const [period, setPeriod] = useState(() => today().slice(0, 7));
  const [viewEnd, setViewEnd] = useState(period);
  const [range, setRange] = useState("month");
  const [cache, setCache] = useState<Month[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"sales" | "visits">(cad || personal ? "sales" : "visits");
  const [seller, setSeller] = useState("");
  const [location, setLocation] = useState("");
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
  const minimumCents = minimum === "" ? -Infinity : Math.round(Number(minimum) * 100);
  const maximumCents = maximum === "" ? Infinity : Math.round(Number(maximum) * 100);
  const invalidAmount = minimumCents > maximumCents || (minimum !== "" && !Number.isFinite(minimumCents)) || (maximum !== "" && !Number.isFinite(maximumCents));
  const businessDay = today();
  const rolling = new Date(businessDay + "T00:00:00Z");
  rolling.setUTCDate(rolling.getUTCDate() - (range === "week" ? 6 : 29));
  const firstMonth = range === "custom" ? period + "-01" : range === "month" ? businessDay.slice(0,7) + "-01" : rolling.toISOString().slice(0,10);
  const [year, month] = viewEnd.split("-").map(Number);
  const endOfMonth = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const lastDate = range !== "custom" || endOfMonth > businessDay ? businessDay : endOfMonth;
  // Seller dashboards load the stored archive from the beginning so customer lifetime totals are real,
  // while the selected period still controls the invoice list and period KPIs.
  const archiveStart = personal ? "2020-01-01" : firstMonth;
  const archiveEnd = personal ? businessDay : lastDate;

  useEffect(() => {
    if (!cad) return;
    let active = true;
    setLoading(true);
    void supabase!.rpc(personal ? "read_eva_seller_sales_archive" : "read_eva_sales_archive", { target_company: companyId, first_day: archiveStart, last_day: archiveEnd }).then(({ data, error }) => {
      if (!active) return;
      if (error) setError(error.message);
      else { setError(""); setCache(data as Month[]); }
      setLoading(false);
    });
    return () => { active = false; };
  }, [companyId, archiveStart, archiveEnd, cad, revision, personal]);

  const allInvoices = useMemo(() => cache.flatMap(({ invoices }) => invoices)
    .filter((row) => row.date >= "2020-01-01" && row.date <= businessDay), [cache, businessDay]);
  const invoices = allInvoices.filter((row) => row.date >= firstMonth && row.date <= lastDate)
    .sort((a, b) => b.date.localeCompare(a.date) || a.number.localeCompare(b.number));
  const saleRoute = (row: Invoice) => row.route?.trim() || "";
  const salePayment = (row: Invoice) => row.paymentMethod?.trim().toLowerCase() || "";
  const options = (field: "seller" | "location") => [...new Set(invoices.map((row) => row[field]).filter(Boolean))].sort();
  const routes = [...new Set(allInvoices.map(saleRoute).filter(Boolean))].sort();
  const payments = [...new Set(allInvoices.map(salePayment).filter(Boolean))].sort();
  const customers = [...new Set(allInvoices.map((row) => row.customer).filter(Boolean))].sort((a,b) => a.localeCompare(b));
  const filtered = invoices.filter((row) =>
    (!seller || row.seller === seller) && (!location || row.location === location) &&
    (!route || saleRoute(row) === route) && (!payment || salePayment(row) === payment) &&
    (!customer || normalized(row.customer) === normalized(customer)) &&
    (invalidAmount || (row.amount >= minimumCents && row.amount <= maximumCents)) &&
    `${row.customer} ${row.number}`.toLowerCase().includes(query.trim().toLowerCase()));
  const visible = [...filtered].sort((a,b) => {
    if (sort === "amount-desc") return b.amount-a.amount;
    if (sort === "amount-asc") return a.amount-b.amount;
    if (sort === "customer-asc") return a.customer.localeCompare(b.customer);
    if (sort === "customer-desc") return b.customer.localeCompare(a.customer);
    if (sort === "number-asc") return a.number.localeCompare(b.number);
    if (sort === "number-desc") return b.number.localeCompare(a.number);
    if (sort === "route-asc") return saleRoute(a).localeCompare(saleRoute(b));
    if (sort === "route-desc") return saleRoute(b).localeCompare(saleRoute(a));
    if (sort === "payment-asc") return salePayment(a).localeCompare(salePayment(b));
    if (sort === "payment-desc") return salePayment(b).localeCompare(salePayment(a));
    if (sort === "seller-asc") return (a.seller || "").localeCompare(b.seller || "");
    if (sort === "seller-desc") return (b.seller || "").localeCompare(a.seller || "");
    if (sort === "location-asc") return (a.location || "").localeCompare(b.location || "");
    if (sort === "location-desc") return (b.location || "").localeCompare(a.location || "");
    if (sort === "date-asc") return a.date.localeCompare(b.date);
    return b.date.localeCompare(a.date) || a.number.localeCompare(b.number);
  });
  const total = filtered.reduce((sum, row) => sum + row.amount, 0);
  const monthTotals = new Map<string, number>();
  const monthCursor = new Date(Date.UTC(Number(firstMonth.slice(0, 4)), Number(firstMonth.slice(5, 7)) - 1, 1));
  const monthLimit = new Date(Date.UTC(Number(lastDate.slice(0, 4)), Number(lastDate.slice(5, 7)) - 1, 1));
  while (monthCursor <= monthLimit) {
    monthTotals.set(`${monthCursor.getUTCFullYear()}-${String(monthCursor.getUTCMonth() + 1).padStart(2, "0")}-01`, 0);
    monthCursor.setUTCMonth(monthCursor.getUTCMonth() + 1);
  }
  for (const row of filtered) {
    const key = row.date.slice(0, 7) + "-01";
    monthTotals.set(key, (monthTotals.get(key) ?? 0) + row.amount);
  }
  const customerStats = new Map<string, { amount: number; count: number; first: string; last: string }>();
  for (const row of allInvoices) {
    if (seller && row.seller !== seller) continue;
    if (location && row.location !== location) continue;
    if (route && saleRoute(row) !== route) continue;
    if (customer && normalized(row.customer) !== normalized(customer)) continue;
    if (payment && salePayment(row) !== payment) continue;
    if (!invalidAmount && (row.amount < minimumCents || row.amount > maximumCents)) continue;
    if (query && !`${row.customer} ${row.number}`.toLowerCase().includes(query.trim().toLowerCase())) continue;
    const key = row.customer || "Cliente sin nombre";
    const stat = customerStats.get(key) ?? { amount: 0, count: 0, first: row.date, last: row.date };
    stat.amount += row.amount; stat.count++;
    if (row.date < stat.first) stat.first = row.date;
    if (row.date > stat.last) stat.last = row.date;
    customerStats.set(key, stat);
  }
  const rankedCustomers = [...customerStats].map(([name, stat]) => ({ name, ...stat }));
  const sortedCustomers = [...rankedCustomers].sort((a,b) => customerSort === "amount-asc" ? a.amount-b.amount : customerSort === "name-asc" ? a.name.localeCompare(b.name) : customerSort === "count-desc" ? b.count-a.count : customerSort === "first-asc" ? a.first.localeCompare(b.first) : customerSort === "last-desc" ? b.last.localeCompare(a.last) : b.amount-a.amount);
  const routeStats = new Map<string, { amount: number; count: number; customers: Set<string> }>();
  for (const row of filtered) {
    const key = saleRoute(row) || "Sin ruta";
    const stat = routeStats.get(key) ?? { amount: 0, count: 0, customers: new Set<string>() };
    stat.amount += row.amount; stat.count++; if (row.customer) stat.customers.add(row.customer);
    routeStats.set(key, stat);
  }
  const rankedRoutes = [...routeStats].map(([name, stat]) => ({ name, ...stat }));
  const sortedRoutes = [...rankedRoutes].sort((a,b) => routeSort === "amount-asc" ? a.amount-b.amount : routeSort === "name-asc" ? a.name.localeCompare(b.name) : routeSort === "count-desc" ? b.count-a.count : routeSort === "customers-desc" ? b.customers.size-a.customers.size : b.amount-a.amount);
  const monthly = [...monthTotals].sort(([a],[b]) => a.localeCompare(b));
  const latestMonth = monthly.at(-1);
  const previousMonth = monthly.at(-2);
  const monthChange = latestMonth && previousMonth
    ? (previousMonth[1] === 0 ? null : ((latestMonth[1] - previousMonth[1]) / Math.abs(previousMonth[1])) * 100)
    : null;
  const currentPage = Math.max(0, Math.min(page, Math.max(0, Math.ceil(visible.length / pageSize) - 1)));
  const clearFilters = () => { setSeller(""); setLocation(""); setRoute(""); setPayment(""); setCustomer(""); setMinimum(""); setMaximum(""); setQuery(""); setSort("date-desc"); setPage(0); };
  const toggleInvoiceSort = (key: "date" | "number" | "customer" | "route" | "payment" | "amount" | "seller" | "location") => {
    const next = sort === `${key}-asc` ? `${key}-desc` : `${key}-asc`;
    setSort(next); setPage(0);
  };

  return <section className="eva-dashboard">
    <div className="eva-dashboard-heading"><h1>{personal ? t("Mis ventas", "My sales") : t("Ventas General", "Company sales")}</h1></div>
    {!personal && tab === "sales" && <div className="row"><label>{t("Buscar cliente o factura", "Find a customer or invoice")}<input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label></div>}
    {cad && !personal && <nav className="row" aria-label="Ventas">
      <button className="secondary" aria-pressed={tab === "sales"} onClick={() => setTab("sales")}><Icon name="sales" />{t("Facturación", "Invoicing")}</button>
      <button className="secondary" aria-pressed={tab === "visits"} onClick={() => setTab("visits")}><Icon name="route" />{t("Visitas", "Visits")}</button>
    </nav>}
    {tab === "visits" ? <SalesVisitBoard companyId={companyId} account={account} canEdit={canEditVisits} personal={personal} showSummary /> : <>
      {loading && <Loading>Recuperando ventas guardadas…</Loading>}
      {error && <p role="alert">{error}</p>}
      {!loading && !cache.length && <p className="muted" role="status">{t("No hay ventas sincronizadas para este período.", "No synchronized sales for this period.")}</p>}
      <DashboardMetrics items={[
        { label: "Ventas facturadas", icon: "sales", value: cache.length ? money.format(total / 100) : "—" },
        { label: "Facturas", icon: "invoice", value: cache.length ? filtered.length.toLocaleString("es") : "—" },
        { label: "Clientes", icon: "people", value: cache.length ? new Set(filtered.map((row) => row.customer)).size.toLocaleString("es") : "—" },
        { label: "Factura promedio", icon: "wallet", value: filtered.length ? money.format(total / filtered.length / 100) : "—" },
      ]} />
      <section className="card">
        <h2>Filtros combinables</h2>
        <div className="row">
          <label>Período<select value={range} onChange={(event) => { setRange(event.target.value); setPage(0); }}>
            <option value="month">Este mes</option><option value="week">Últimos 7 días</option><option value="rolling">Últimos 30 días</option><option value="custom">Rango de meses</option>
          </select></label>
          {range === "custom" && <fieldset className="row"><legend>Rango de resultados</legend>
            <label>Desde<DashboardPeriod value={period} onChange={(value) => { setPeriod(value); if (value > viewEnd) setViewEnd(value); setPage(0); }} /></label>
            <label>Hasta<DashboardPeriod value={viewEnd} onChange={(value) => { setViewEnd(value); if (value < period) setPeriod(value); setPage(0); }} /></label>
          </fieldset>}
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
          <label>Importe mínimo (USD)<input type="number" min="0" step="0.01" value={minimum} aria-invalid={invalidAmount} onChange={(event) => { setMinimum(event.target.value); setPage(0); }} /></label>
          <label>Importe máximo (USD)<input type="number" min="0" step="0.01" value={maximum} aria-invalid={invalidAmount} onChange={(event) => { setMaximum(event.target.value); setPage(0); }} /></label>
          <label>Ordenar por<select value={sort} onChange={(event) => { setSort(event.target.value); setPage(0); }}>
            <option value="date-desc">Fecha: más reciente</option><option value="date-asc">Fecha: más antigua</option>
            <option value="amount-desc">Importe: mayor a menor</option><option value="amount-asc">Importe: menor a mayor</option><option value="customer-asc">Cliente: A–Z</option><option value="customer-desc">Cliente: Z–A</option><option value="number-asc">Factura: ascendente</option><option value="number-desc">Factura: descendente</option>
          </select></label>
          {(personal || query) && <label>Buscar cliente o factura<input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label>}
          {(seller || location || route || payment || customer || minimum || maximum || query || sort !== "date-desc") && <button type="button" className="secondary" onClick={clearFilters}>Limpiar filtros</button>}
        </div>
        {invalidAmount && <p role="alert">Revisa el rango: el importe mínimo no puede superar el máximo y ambos deben ser números válidos.</p>}
      </section>
      <section className="card eva-dashboard-chart"><h2>Comparativa de facturación mensual</h2>
        {monthly.length ? monthly.map(([key,value]) => {
          const max = Math.max(1, ...monthly.map(([,amount]) => amount));
          return <div className="eva-chart-row" key={key}><span>{monthLabel.format(new Date(key + "T00:00Z"))}</span>
            <progress aria-label={monthLabel.format(new Date(key + "T00:00Z"))} value={Math.max(0,value)} max={max} />
            <strong>{money.format(value / 100)}</strong></div>;
        }) : <p className="muted">No hay datos para comparar con estos filtros.</p>}
        {latestMonth && previousMonth && <p className="muted">Comparación {monthLabel.format(new Date(latestMonth[0] + "T00:00Z"))} vs. {monthLabel.format(new Date(previousMonth[0] + "T00:00Z"))}: <strong>{monthChange === null ? "Sin base de comparación" : `${monthChange >= 0 ? "+" : ""}${monthChange.toFixed(1)}%`}</strong></p>}
      </section>
      {personal && <div className="eva-report-grid">
        <section className="card eva-report-card"><h2>Clientes · volumen histórico</h2>
          <p className="muted">Acumulado desde la primera compra guardada en EVA, respetando los filtros activos.</p>
          <ReportBars title="Top 10 clientes por facturación" items={[...rankedCustomers].sort((a,b)=>b.amount-a.amount).slice(0,10).map((row)=>({label:row.name,value:row.amount}))} />
          <div className="table-scroll"><table className="eva-mobile-records"><thead><tr>
            <SortHeader label="Cliente" active={customerSort === "name-asc"} direction="asc" onClick={() => setCustomerSort("name-asc")} />
            <SortHeader label="Compras" active={customerSort.startsWith("amount-")} direction={customerSort === "amount-asc" ? "asc" : "desc"} onClick={() => setCustomerSort(customerSort === "amount-desc" ? "amount-asc" : "amount-desc")} />
            <SortHeader label="Facturas" active={customerSort === "count-desc"} direction="desc" onClick={() => setCustomerSort("count-desc")} />
            <SortHeader label="Primera compra" active={customerSort === "first-asc"} direction="asc" onClick={() => setCustomerSort("first-asc")} />
            <SortHeader label="Última compra" active={customerSort === "last-desc"} direction="desc" onClick={() => setCustomerSort("last-desc")} />
          </tr></thead><tbody>{sortedCustomers.slice(0,10).map((row) => <tr key={row.name}><td data-label="Cliente">{row.name}</td><td data-label="Compras">{money.format(row.amount/100)}</td><td data-label="Facturas">{row.count}</td><td data-label="Primera compra">{row.first}</td><td data-label="Última compra">{row.last}</td></tr>)}
            {!sortedCustomers.length && <tr><td colSpan={5}>Sin datos históricos.</td></tr>}</tbody></table></div>
          <h3>Clientes con menor volumen</h3>
          <ReportBars title="10 clientes con menor facturación" items={[...rankedCustomers].sort((a,b)=>a.amount-b.amount).slice(0,10).map((row)=>({label:row.name,value:row.amount}))} />
          <div className="table-scroll"><table className="eva-mobile-records"><thead><tr>
            <SortHeader label="Cliente" active={customerLowSort === "name-asc"} direction="asc" onClick={() => setCustomerLowSort("name-asc")} />
            <SortHeader label="Compras acumuladas" active={customerLowSort.startsWith("amount-")} direction={customerLowSort === "amount-asc" ? "asc" : "desc"} onClick={() => setCustomerLowSort(customerLowSort === "amount-asc" ? "amount-desc" : "amount-asc")} />
            <SortHeader label="Facturas" active={customerLowSort.startsWith("count-")} direction={customerLowSort === "count-asc" ? "asc" : "desc"} onClick={() => setCustomerLowSort(customerLowSort === "count-asc" ? "count-desc" : "count-asc")} />
          </tr></thead><tbody>{[...rankedCustomers].sort((a,b)=>customerLowSort === "name-asc" ? a.name.localeCompare(b.name) : customerLowSort === "amount-desc" ? b.amount-a.amount : customerLowSort === "count-asc" ? a.count-b.count : customerLowSort === "count-desc" ? b.count-a.count : a.amount-b.amount).slice(0,10).map((row) => <tr key={`low-${row.name}`}><td data-label="Cliente">{row.name}</td><td data-label="Compras acumuladas">{money.format(row.amount/100)}</td><td data-label="Facturas">{row.count}</td></tr>)}
            {!rankedCustomers.length && <tr><td colSpan={3}>Sin datos históricos.</td></tr>}</tbody></table></div>
        </section>
        <section className="card eva-report-card"><h2>Rutas · rendimiento</h2>
          <ReportBars title="Top 10 rutas por facturación" items={[...rankedRoutes].sort((a,b)=>b.amount-a.amount).slice(0,10).map((row)=>({label:row.name,value:row.amount}))} />
          <div className="table-scroll"><table className="eva-mobile-records"><thead><tr>
            <SortHeader label="Ruta" active={routeSort === "name-asc"} direction="asc" onClick={() => setRouteSort("name-asc")} />
            <SortHeader label="Facturación" active={routeSort.startsWith("amount-")} direction={routeSort === "amount-asc" ? "asc" : "desc"} onClick={() => setRouteSort(routeSort === "amount-desc" ? "amount-asc" : "amount-desc")} />
            <SortHeader label="Facturas" active={routeSort === "count-desc"} direction="desc" onClick={() => setRouteSort("count-desc")} />
            <SortHeader label="Clientes" active={routeSort === "customers-desc"} direction="desc" onClick={() => setRouteSort("customers-desc")} />
          </tr></thead><tbody>{sortedRoutes.slice(0,10).map((row) => <tr key={row.name}><td data-label="Ruta">{row.name}</td><td data-label="Facturación">{money.format(row.amount/100)}</td><td data-label="Facturas">{row.count}</td><td data-label="Clientes">{row.customers.size}</td></tr>)}
            {!sortedRoutes.length && <tr><td colSpan={4}>Sin datos para estas rutas.</td></tr>}</tbody></table></div>
        </section>
      </div>}
      <section className="card"><h2>{t("Facturas", "Invoices")}</h2>
        {visible.length ? <>
          <div className="table-scroll"><table className={personal ? "eva-mobile-records" : undefined}>
            <thead><tr>
              <SortHeader label="Factura" active={sort.startsWith("number-")} direction={sort === "number-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("number")} />
              <SortHeader label="Fecha" active={sort.startsWith("date-")} direction={sort === "date-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("date")} />
              <SortHeader label="Cliente" active={sort.startsWith("customer-")} direction={sort === "customer-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("customer")} />
              {!personal && <><SortHeader label="Vendedor" active={sort.startsWith("seller-")} direction={sort === "seller-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("seller")} /><SortHeader label="Locación" active={sort.startsWith("location-")} direction={sort === "location-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("location")} /></>}{personal && <><SortHeader label="Ruta" active={sort.startsWith("route-")} direction={sort === "route-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("route")} /><SortHeader label="Pago registrado" active={sort.startsWith("payment-")} direction={sort === "payment-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("payment")} /></>}
              <SortHeader label="Importe" active={sort.startsWith("amount-")} direction={sort === "amount-asc" ? "asc" : "desc"} onClick={() => toggleInvoiceSort("amount")} />
            </tr></thead>
            <tbody key={currentPage} className="eva-page-enter">{visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((row) =>
              <tr key={JSON.stringify([row.number,row.date,row.customer])}>
                <td data-label="Factura">{personal ? <strong>{row.number}</strong> : <a href={transactionLink(row.number,row.id)} target="_blank" rel="noreferrer">{row.number}</a>}</td>
                <td data-label="Fecha">{row.date}</td><td data-label="Cliente">{row.customer}</td>
                {!personal && <><td data-label="Vendedor">{row.seller || "—"}</td><td data-label="Locación">{row.location || "—"}</td></>}
                {personal && <><td data-label="Ruta">{saleRoute(row) || "—"}</td><td data-label="Pago registrado">{paymentLabels[salePayment(row)] || salePayment(row) || "No registrado"}</td></>}
                <td data-label="Importe">{money.format(row.amount/100)}</td>
              </tr>)}</tbody></table></div>
          <div className="row"><button className="secondary" disabled={!currentPage} onClick={() => setPage(currentPage-1)}><Icon name="left" />Anterior</button>
            <span>Página {currentPage+1} de {Math.max(1,Math.ceil(visible.length/pageSize))}</span>
            <button className="secondary" disabled={(currentPage+1)*pageSize>=visible.length} onClick={() => setPage(currentPage+1)}>Siguiente<Icon name="right" /></button></div>
        </> : !loading && <p>{cache.length ? "Sin facturas para estos filtros." : "No hay facturas guardadas en EVA para este período."}</p>}
      </section>
    </>}
  </section>;
}
