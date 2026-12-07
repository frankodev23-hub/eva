"use client";

import { usePortalText } from "./account-menu";
import { useEffect, useState } from "react";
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
  const [minimum, setMinimum] = useState("");
  const [maximum, setMaximum] = useState("");
  const minimumCents = minimum === "" ? -Infinity : Math.round(Number(minimum) * 100);
  const maximumCents = maximum === "" ? Infinity : Math.round(Number(maximum) * 100);
  const invalidAmount = minimumCents > maximumCents;
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const businessDay = today();
  const rolling = new Date(businessDay + "T00:00:00Z");
  rolling.setUTCDate(rolling.getUTCDate() - (range === "week" ? 6 : 29));
  const firstMonth = range === "custom" ? period + "-01" : range === "month" ? businessDay.slice(0,7) + "-01" : rolling.toISOString().slice(0,10);
  const [year, month] = viewEnd.split("-").map(Number);
  const endOfMonth = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const lastDate = range !== "custom" || endOfMonth > businessDay ? businessDay : endOfMonth;
  const selectedMonths = cache.filter(({ month }) => month.slice(0,7) >= firstMonth.slice(0,7) && month <= lastDate);


  useEffect(() => {
    if (!cad) return;
    let active = true;
    setLoading(true);
    void supabase!.rpc(personal ? "read_eva_seller_sales_archive" : "read_eva_sales_archive", { target_company: companyId, first_day: firstMonth, last_day: lastDate }).then(({ data, error }) => {
        if (!active) return;
        if (error) setError(error.message);
        else { setError(""); setCache(data as Month[]); }
        setLoading(false);
      });
    return () => { active = false; };
  }, [companyId, firstMonth, lastDate, cad, revision, personal]);

  const invoices = selectedMonths.flatMap(({ invoices }) => invoices).filter(({ date }) => date >= firstMonth && date <= lastDate).sort((a, b) => b.date.localeCompare(a.date) || a.number.localeCompare(b.number));
  const options = (field: "seller" | "location") => [...new Set(invoices.map((row) => row[field]).filter(Boolean))].sort();
  const saleRoute = (row: Invoice) => row.route?.trim() || "";
  const salePayment = (row: Invoice) => row.paymentMethod?.trim().toLowerCase() || "";
  const routes = [...new Set([...invoices.map(saleRoute), ...(route ? [route === "__missing" ? "" : route] : [])])].sort();
  const payments = [...new Set([...invoices.map(salePayment), ...(payment ? [payment === "__missing" ? "" : payment] : [])])].sort();
  const visible = invoices.filter((row) => (!seller || row.seller === seller) && (!location || row.location === location) &&
    `${row.customer} ${row.number}`.toLowerCase().includes(query.trim().toLowerCase()) &&
    (!personal || ((!route || saleRoute(row) === (route === "__missing" ? "" : route)) &&
      (!payment || salePayment(row) === (payment === "__missing" ? "" : payment)) &&
      (invalidAmount || (row.amount >= minimumCents && row.amount <= maximumCents)))));
  const total = visible.reduce((sum, row) => sum + row.amount, 0);
  const monthTotals = new Map(selectedMonths.map(({ month }) => [month, 0]));
  for (const row of visible) {
    const month = row.date.slice(0, 7) + "-01";
    monthTotals.set(month, (monthTotals.get(month) ?? 0) + row.amount);
  }
  const max = Math.max(1, ...monthTotals.values());
  const currentPage = Math.max(0, Math.min(page, Math.ceil(visible.length / pageSize) - 1));

  return <section className="eva-dashboard">
    <div className="eva-dashboard-heading"><h1>{personal ? t("Mis ventas", "My sales") : t("Ventas General", "Company sales")}</h1></div>
    {!personal && tab === "sales" && <div className="row"><label>{t("Buscar cliente o factura", "Find a customer or invoice")}<input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label></div>}
    {cad && !personal && <nav className="row" aria-label="Ventas">
      <button className="secondary" aria-pressed={tab === "sales"} onClick={() => setTab("sales")}><Icon name="sales" />{t("Facturación", "Invoicing")}</button>
      <button className="secondary" aria-pressed={tab === "visits"} onClick={() => setTab("visits")}><Icon name="route" />{personal ? t("Mi rutero", "My route planner") : t("Visitas", "Visits")}</button>
    </nav>}
    {tab === "visits" ? <SalesVisitBoard companyId={companyId} account={account} canEdit={canEditVisits} personal={personal} showSummary /> : <>
      {loading && <Loading>Recuperando ventas guardadas…</Loading>}
      {error && <p role="alert">{error}</p>}
      {!loading && !selectedMonths.length && <p className="muted" role="status">{t("Mes sin sincronizar.", "Month not synced.")}</p>}
      <DashboardMetrics items={[
        { label: "Ventas facturadas", icon: "sales", value: selectedMonths.length ? money.format(total / 100) : "—" },
        { label: "Facturas", icon: "invoice", value: selectedMonths.length ? visible.length.toLocaleString("es") : "—" },
        { label: "Clientes", icon: "people", value: selectedMonths.length ? new Set(visible.map((row) => row.customer)).size.toLocaleString("es") : "—" },
        { label: "Factura promedio", icon: "wallet", value: visible.length ? money.format(total / visible.length / 100) : "—" },
      ]} />
      <div className="row">
        <label>Período<select value={range} onChange={(event) => { setRange(event.target.value); setPage(0); }}>
          <option value="month">Este mes</option><option value="week">Últimos 7 días</option>
          <option value="rolling">Últimos 30 días</option><option value="custom">Elegir meses</option>
        </select></label>
        {personal && <>
          <label>Ruta<select value={route} onChange={(event) => { setRoute(event.target.value); setPage(0); }}>
            <option value="">Todas las rutas</option>{routes.map((value) =>
              <option key={value || "__missing"} value={value || "__missing"}>{value || "Sin ruta registrada"}</option>)}
          </select></label>
          <label>Tipo de pago<select value={payment} onChange={(event) => { setPayment(event.target.value); setPage(0); }}>
            <option value="">Todos los tipos</option>{payments.map((value) =>
              <option key={value || "__missing"} value={value || "__missing"}>{paymentLabels[value] || value || "Sin pago registrado"}</option>)}
          </select></label>
          <label>Importe mínimo (USD)<input type="number" step="0.01" value={minimum} aria-invalid={invalidAmount}
            onChange={(event) => { setMinimum(event.target.value); setPage(0); }} /></label>
          <label>Importe máximo (USD)<input type="number" step="0.01" value={maximum} aria-invalid={invalidAmount}
            onChange={(event) => { setMaximum(event.target.value); setPage(0); }} /></label>
          {(route || payment || minimum || maximum) && <button type="button" className="secondary" onClick={() => {
            setRoute(""); setPayment(""); setMinimum(""); setMaximum(""); setPage(0);
          }}>Limpiar filtros</button>}
        </>}
        {range === "custom" && <fieldset className="row"><legend>{t("Rango de resultados", "Results range")}</legend>
          <div className="row"><small>{t("Desde", "From")}</small><DashboardPeriod value={period} onChange={(value) => {
            setPeriod(value); if (value > viewEnd) setViewEnd(value); setPage(0); setSeller(""); setLocation("");
          }} /></div>
          <div className="row"><small>{t("Hasta", "To")}</small><DashboardPeriod value={viewEnd} onChange={(value) => {
            setViewEnd(value); if (value < period) setPeriod(value); setPage(0); setSeller(""); setLocation("");
          }} /></div>
        </fieldset>}
        {!personal && <label>{t("Vendedor", "Sales rep")}<select value={seller} onChange={(event) => { setSeller(event.target.value); setPage(0); }}>
          <option value="">{t("Todos", "All")}</option>{options("seller").map((name) => <option key={name}>{name}</option>)}
        </select></label>}
        {!personal && <label>{t("Locación", "Location")}<select value={location} onChange={(event) => { setLocation(event.target.value); setPage(0); }}>
          <option value="">{t("Todas", "All")}</option>{options("location").map((name) => <option key={name}>{name}</option>)}
        </select></label>}
      </div>
      {personal && invalidAmount && <p role="alert">El importe mínimo debe ser menor o igual al máximo.</p>}
      {selectedMonths.length > 0 && <section className="card eva-dashboard-chart"><h2>{t("Facturación por mes", "Monthly invoicing")}</h2>
        {[...monthTotals].sort(([a], [b]) => a.localeCompare(b)).map(([month, value]) => <div className="eva-chart-row" key={month}>
          <span>{monthLabel.format(new Date(month + "T00:00Z"))}</span>
          <progress aria-label={monthLabel.format(new Date(month + "T00:00Z"))} value={Math.max(0, value)} max={max} />
          <strong>{money.format(value / 100)}</strong>
        </div>)}</section>}
      <section className="card"><h2>{t("Facturas", "Invoices")}</h2>
        {visible.length ? <>
          <div className="table-scroll"><table className={personal ? "eva-mobile-records" : undefined}>
            <thead><tr><th>{t("Factura", "Invoice")}</th><th>{t("Fecha", "Date")}</th><th>{t("Cliente", "Customer")}</th>{!personal && <><th>{t("Vendedor", "Sales rep")}</th><th>{t("Locación", "Location")}</th></>}{personal && <><th>Ruta</th><th>Tipo de pago</th></>}<th>Importe</th></tr></thead>
            <tbody key={currentPage} className="eva-page-enter">{visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((row) =>
              <tr key={JSON.stringify([row.number, row.date, row.customer])}>
                <td data-label="Factura">{personal ? <strong>{row.number}</strong> : <a href={transactionLink(row.number, row.id)} target="_blank" rel="noreferrer">{row.number}</a>}</td>
                <td data-label="Fecha">{row.date}</td><td data-label="Cliente">{row.customer}</td>{!personal && <><td>{row.seller || "—"}</td><td>{row.location || "—"}</td></>}{personal && <><td data-label="Ruta">{saleRoute(row) || "—"}</td><td data-label="Tipo de pago">{paymentLabels[salePayment(row)] || salePayment(row) || "—"}</td></>}<td data-label="Importe">{money.format(row.amount / 100)}</td>
              </tr>)}</tbody>
          </table></div>
          <div className="row"><button className="secondary" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}><Icon name="left" />{t("Anterior", "Previous")}</button>
            <span>Página {currentPage + 1}</span>
            <button className="secondary" disabled={(currentPage + 1) * pageSize >= visible.length} onClick={() => setPage(currentPage + 1)}>{t("Siguiente", "Next")}<Icon name="right" /></button>
          </div>
        </> : !loading && <p>{selectedMonths.length ? "Sin facturas para estos filtros." : "No hay facturas guardadas en EVA para este período."}</p>}
      </section>
    </>}
  </section>;
}
