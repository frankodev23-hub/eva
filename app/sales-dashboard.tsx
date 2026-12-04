"use client";

import { usePortalText } from "./account-menu";
import { useEffect, useState } from "react";
import { message, supabase } from "./client";
import { DashboardPeriod } from "./dashboard-period";
import { DashboardMetrics, Loading } from "./dashboard-ui";
import { transactionLink } from "./document-links";
import { Icon } from "./eva-icon";
import { syncSalesMonth, type SalesInvoice as Invoice } from "./netsuite-sync";
import { SalesVisitBoard } from "./sales-visit-board";

type Month = { month: string; updated_at: string; invoices: Invoice[] };
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const today = () => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "America/New_York" }).format(new Date());
const monthLabel = new Intl.DateTimeFormat("es", { month: "short", year: "numeric", timeZone: "UTC" });
const pageSize = 25;

function monthsInRange(from: string, to: string) {
  const values: string[] = [];
  const date = new Date(from + "T00:00Z");
  while (date.toISOString().slice(0, 10) <= to) {
    values.push(date.toISOString().slice(0, 10));
    date.setUTCMonth(date.getUTCMonth() + 1);
  }
  return values;
}

export function SalesDashboard({ companyId, cad, revision = 0, canSync = true }: { companyId: string; cad: boolean; revision?: number; canSync?: boolean }) {
  const t = usePortalText();
  const [selection, setSelection] = useState(() => today().slice(0, 7));
  const [syncEnd, setSyncEnd] = useState(selection);
  const [period, setPeriod] = useState(selection);
  const [viewEnd, setViewEnd] = useState(selection);
  const [cache, setCache] = useState<Month[]>([]);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"sales" | "visits">(cad ? "sales" : "visits");
  const [seller, setSeller] = useState("");
  const [location, setLocation] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const firstMonth = period + "-01";
  const [year, month] = viewEnd.split("-").map(Number);
  const endOfMonth = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const lastDate = endOfMonth > today() ? today() : endOfMonth;
  const selectedMonths = cache.filter(({ month }) => month >= firstMonth && month <= lastDate);


  useEffect(() => {
    if (!cad) return;
    let active = true;
    setLoading(true);
    void supabase!.rpc("read_eva_sales_archive", { target_company: companyId, first_day: firstMonth, last_day: lastDate }).then(({ data, error }) => {
        if (!active) return;
        if (error) setError(error.message);
        else setCache(data as Month[]);
        setLoading(false);
      });
    return () => { active = false; };
  }, [companyId, firstMonth, lastDate, cad, revision]);

  async function sync() {
    setProgress("Conectando con NetSuite…"); setError("");
    try {
      for (const month of monthsInRange(selection + "-01", syncEnd + "-01")) {
        setProgress(`Consultando ${monthLabel.format(new Date(month + "T00:00Z"))}…`);
        const next = new Date(month + "T00:00Z");
        next.setUTCMonth(next.getUTCMonth() + 1, 0);
        const end = next.toISOString().slice(0, 10);
        const to = end < today() ? end : today();
        await syncSalesMonth(companyId, month, to);
      }
    } catch (reason) { setError(message(reason)); }
    finally {
      try {
        const latest = await supabase!.rpc("read_eva_sales_archive", { target_company: companyId, first_day: firstMonth, last_day: lastDate });
        if (latest.error) throw new Error(latest.error.message);
        setCache(latest.data as Month[]);
      } catch (reason) { setError(message(reason)); }
      setProgress("");
    }
  }

  const invoices = selectedMonths.flatMap(({ invoices }) => invoices).sort((a, b) => b.date.localeCompare(a.date) || a.number.localeCompare(b.number));
  const options = (field: "seller" | "location") => [...new Set(invoices.map((row) => row[field]).filter(Boolean))].sort();
  const visible = invoices.filter((row) => (!seller || row.seller === seller) && (!location || row.location === location) &&
    `${row.customer} ${row.number}`.toLowerCase().includes(query.trim().toLowerCase()));
  const total = visible.reduce((sum, row) => sum + row.amount, 0);
  const monthTotals = new Map(selectedMonths.map(({ month }) => [month, 0]));
  for (const row of visible) {
    const month = row.date.slice(0, 7) + "-01";
    monthTotals.set(month, (monthTotals.get(month) ?? 0) + row.amount);
  }
  const max = Math.max(1, ...monthTotals.values());
  const lastSync = selectedMonths.map(({ updated_at }) => updated_at).sort().at(-1);
  const currentPage = Math.max(0, Math.min(page, Math.ceil(visible.length / pageSize) - 1));

  return <section className="eva-dashboard">
    <div className="eva-dashboard-heading"><h1>{t("Ventas", "Sales")}</h1>{tab === "sales" && lastSync &&
      <small>NetSuite · {new Date(lastSync).toLocaleString("es-US", { timeZone: "America/New_York" })}</small>}</div>
    {cad && <nav className="row" aria-label="Ventas">
      <button className="secondary" aria-pressed={tab === "sales"} onClick={() => setTab("sales")}><Icon name="sales" />{t("Facturación", "Invoicing")}</button>
      <button className="secondary" aria-pressed={tab === "visits"} onClick={() => setTab("visits")}><Icon name="route" />{t("Visitas", "Visits")}</button>
    </nav>}
    {tab === "visits" ? <SalesVisitBoard companyId={companyId} canEdit showSummary /> : <>
      {canSync && <div className="eva-dashboard-heading">
        <fieldset className="row"><legend>{t("Período de actualización", "Sync period")}</legend>
          <div className="row" aria-label={t("Desde", "From")}><small>{t("Desde", "From")}</small><DashboardPeriod value={selection} onChange={setSelection} disabled={!!progress} /></div>
          <div className="row" aria-label={t("Hasta", "To")}><small>{t("Hasta", "To")}</small><DashboardPeriod value={syncEnd} onChange={setSyncEnd} disabled={!!progress} /></div>
          <button disabled={!!progress || selection > syncEnd} aria-busy={!!progress} onClick={() => void sync()}><Icon name="refresh" />{t("Actualizar período", "Sync period")}</button>
        </fieldset>
      </div>}
      {loading && <Loading>Recuperando ventas guardadas…</Loading>}
      {progress && <Loading>{progress}</Loading>}
      {error && <p role="alert">{error}</p>}
      {!loading && !selectedMonths.length && <p className="muted" role="status">{t("Mes sin sincronizar.", "Month not synced.")}</p>}
      <DashboardMetrics items={[
        { label: "Ventas facturadas", icon: "sales", value: selectedMonths.length ? money.format(total / 100) : "—" },
        { label: "Facturas", icon: "invoice", value: selectedMonths.length ? visible.length.toLocaleString("es") : "—" },
        { label: "Clientes", icon: "people", value: selectedMonths.length ? new Set(visible.map((row) => row.customer)).size.toLocaleString("es") : "—" },
        { label: "Factura promedio", icon: "wallet", value: visible.length ? money.format(total / visible.length / 100) : "—" },
      ]} />
      <div className="row">
        <fieldset className="row"><legend>{t("Rango de resultados", "Results range")}</legend>
          <div className="row"><small>{t("Desde", "From")}</small><DashboardPeriod value={period} onChange={(value) => {
            setPeriod(value); if (value > viewEnd) setViewEnd(value); setPage(0); setSeller(""); setLocation("");
          }} disabled={!!progress} /></div>
          <div className="row"><small>{t("Hasta", "To")}</small><DashboardPeriod value={viewEnd} onChange={(value) => {
            setViewEnd(value); if (value < period) setPeriod(value); setPage(0); setSeller(""); setLocation("");
          }} disabled={!!progress} /></div>
        </fieldset>
        <label>{t("Vendedor", "Sales rep")}<select value={seller} onChange={(event) => { setSeller(event.target.value); setPage(0); }}>
          <option value="">{t("Todos", "All")}</option>{options("seller").map((name) => <option key={name}>{name}</option>)}
        </select></label>
        <label>{t("Locación", "Location")}<select value={location} onChange={(event) => { setLocation(event.target.value); setPage(0); }}>
          <option value="">{t("Todas", "All")}</option>{options("location").map((name) => <option key={name}>{name}</option>)}
        </select></label>
        <label>{t("Buscar cliente o factura", "Find a customer or invoice")}<input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label>
      </div>
      {selectedMonths.length > 0 && <section className="card eva-dashboard-chart"><h2>{t("Facturación por mes", "Monthly invoicing")}</h2>
        {[...monthTotals].sort(([a], [b]) => a.localeCompare(b)).map(([month, value]) => <div className="eva-chart-row" key={month}>
          <span>{monthLabel.format(new Date(month + "T00:00Z"))}</span>
          <progress aria-label={monthLabel.format(new Date(month + "T00:00Z"))} value={Math.max(0, value)} max={max} />
          <strong>{money.format(value / 100)}</strong>
        </div>)}</section>}
      <section className="card"><h2>{t("Facturas", "Invoices")}</h2>
        {visible.length ? <>
          <div className="table-scroll"><table>
            <thead><tr><th>{t("Factura", "Invoice")}</th><th>{t("Fecha", "Date")}</th><th>{t("Cliente", "Customer")}</th><th>{t("Vendedor", "Sales rep")}</th><th>{t("Locación", "Location")}</th><th>Importe</th></tr></thead>
            <tbody key={currentPage} className="eva-page-enter">{visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((row) =>
              <tr key={JSON.stringify([row.number, row.date, row.customer])}>
                <td><a href={transactionLink(row.number, row.id)} target="_blank" rel="noreferrer">{row.number}</a></td>
                <td>{row.date}</td><td>{row.customer}</td><td>{row.seller || "—"}</td><td>{row.location || "—"}</td><td>{money.format(row.amount / 100)}</td>
              </tr>)}</tbody>
          </table></div>
          <div className="row"><button className="secondary" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}><Icon name="left" />{t("Anterior", "Previous")}</button>
            <span>Página {currentPage + 1}</span>
            <button className="secondary" disabled={(currentPage + 1) * pageSize >= visible.length} onClick={() => setPage(currentPage + 1)}>{t("Siguiente", "Next")}<Icon name="right" /></button>
          </div>
        </> : !loading && <p>{selectedMonths.length ? "Sin facturas para estos filtros." : "Actualiza el período para guardar las facturas en EVA."}</p>}
      </section>
    </>}
  </section>;
}
