"use client";

import { ActionTooltip } from "./ui/action-tooltip";
import { usePortalText } from "./account-menu";
import { InternalTab } from "./internal-tab";
import { useEffect, useState } from "react";
import { message, supabase } from "./client";
import { transactionLink } from "./document-links";
import { DashboardPeriod } from "./dashboard-period";
import { Loading } from "./dashboard-ui";
import { DeliveryResults } from "./driver-workspace";
import { SalesVisitBoard } from "./sales-visit-board";
import { Icon } from "./eva-icon";
import { WorkbenchChart } from "./workbench-chart";
import { CustomerCatalog } from "./customer-catalog";
import { Notifications } from "./notifications";
import { type CustomerBalance, type OpenInvoice, type Snapshot } from "./netsuite-sync";
import styles from "./receivables-dashboard.module.css";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const dateInNY = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York", dateStyle: "short" }).format(new Date());
const dayNumber = (date: string) => Date.parse(date + "T00:00:00Z") / 86_400_000;
function shortDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date.slice(5, 7)}/${date.slice(8, 10)}/${date.slice(2, 4)}` : date || "—";
}
const sum = (items: OpenInvoice[]) => items.reduce((total, item) => total + item.balance, 0);
const filterOptions = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));

export function ReceivablesDashboard({ companyId, scoped = false, revision = 0, assignedLocations, operator }: {
  companyId: string; scoped?: boolean; revision?: number; assignedLocations?: string[];
  operator: { company: { id: string; netsuite_account: string | null }; user: string; token: string };
}) {
  const today = dateInNY();
  const t = usePortalText();
  const [period, setPeriod] = useState(() => dateInNY().slice(0, 7));
  const [allDates, setAllDates] = useState(true);
  const [tab, setTab] = useState<"invoices" | "visits" | "deliveries" | "notifications" | "agenda">("invoices");
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [restoring, setRestoring] = useState(true);
  const [location, setLocation] = useState("");
  const [seller, setSeller] = useState("");
  const [route, setRoute] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [onlyOverdue, setOnlyOverdue] = useState(true);
  const [selectedName, setSelected] = useState<string>();
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  useEffect(() => {
    let active = true;
    setRestoring(true);
    void supabase!.rpc("load_receivables_snapshot", { target_company: companyId })
      .then(({ data, error }) => {
        if (active) setRestoring(false);
        if (!active) return;
        if (error) setError(error.code === "57014" ? "57014" : error.message);
        else {
          setError("");
          setSnapshot((data as Snapshot | null) ?? undefined);
        }
      });
    return () => { active = false; };
  }, [companyId, revision]);

  function periodCustomers(source?: Snapshot | null) {
    const rows = source?.customers ?? [];
    if (allDates) return rows;
    return rows.flatMap((customer) => {
      const invoices = customer.invoices.filter((invoice) => invoice.created.startsWith(period + "-"));
      return invoices.length ? [{ ...customer, invoices }] : [];
    });
  }
  const customers = periodCustomers(snapshot);
  const selected = customers.find((customer) => customer.name === selectedName);
  const locationOptions = filterOptions(assignedLocations ?? customers.map((item) => item.location));
  const activeLocation = locationOptions.length === 1 ? locationOptions[0] : locationOptions.includes(location) ? location : "";
  const byLocation = customers.filter((item) => !activeLocation || item.location === activeLocation);
  const bySeller = byLocation.filter((item) => !seller || item.seller === seller);
  const matchesLocation = (item: CustomerBalance) => !activeLocation || item.location === activeLocation;
  const matchesSeller = (item: CustomerBalance) => !seller || item.seller === seller;
  const matchesCustomer = (item: CustomerBalance) => (!route || item.route === route) &&
    item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
  const filtered = bySeller.filter(matchesCustomer);
  const overdueDays = (invoice: OpenInvoice) => invoice.due ? Math.max(0, dayNumber(today) - dayNumber(invoice.due)) : 0;
  const age = (customer: CustomerBalance) => Math.max(0, ...customer.invoices.map(overdueDays));
  const invoices = filtered.flatMap((item) => item.invoices);
  const overdue = invoices.filter((item) => overdueDays(item) > 0);
  const unknown = invoices.filter((item) => !item.due);
  const visible = filtered.filter((item) => !onlyOverdue || age(item) > 0)
    .sort((a, b) => age(b) - age(a) || sum(b.invoices) - sum(a.invoices));
  const pageSize = 25;
  const currentPage = Math.min(page, Math.max(0, Math.ceil(visible.length / pageSize) - 1));
  const aging = [
    { label: t("Al día", "Current"), rows: invoices.filter((item) => item.due && !overdueDays(item)) },
    { label: t("1–30 días", "1–30 days"), rows: overdue.filter((item) => overdueDays(item) <= 30) },
    { label: t("31–60 días", "31–60 days"), rows: overdue.filter((item) => overdueDays(item) > 30 && overdueDays(item) <= 60) },
    { label: t("61+ días", "61+ days"), rows: overdue.filter((item) => overdueDays(item) > 60) },
    { label: t("Sin vencimiento", "No due date"), rows: unknown },
  ];
  const metric = (value: number) => snapshot ? money.format(value / 100) : "—";
  async function exportPortfolio() {
    if (!supabase) return;
    setExporting(true);
    setExportError("");
    try {
      const { data, error: responseError } = await supabase.rpc("load_receivables_snapshot", { target_company: companyId });
      if (responseError) throw new Error(responseError.message);
      const fresh = data as Snapshot | null;
      const authorized = periodCustomers(fresh).filter((client) => matchesLocation(client) && matchesSeller(client) &&
        matchesCustomer(client) && (!onlyOverdue || age(client) > 0));
      if (!authorized.length) throw new Error("La cartera autorizada ya no contiene facturas para estos filtros.");
      downloadPortfolio(authorized, Boolean(fresh?.missing));
    } catch (reason) {
      setExportError(message(reason));
    } finally {
      setExporting(false);
    }
  }

  function downloadPortfolio(portfolio: CustomerBalance[], partial: boolean) {
    const csvText = (value: string) => {
      const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const rows = portfolio.flatMap((client) => client.invoices.map((invoice) => [
      client.name, client.location, client.seller, client.route, invoice.number, invoice.created, invoice.due,
    ].map((value) => csvText(value ?? "")).concat(String(invoice.balance), invoice.due ? String(overdueDays(invoice)) : "").join(",")));
    const file = new Blob(["\uFEFF", [
      "Cliente,Locación,Vendedor,Ruta,Factura,Creación,Vencimiento,Saldo en centavos,Días vencidos",
      ...rows,
    ].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = `cartera-operativa-${today}${partial ? "-parcial" : ""}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <section className={styles.dashboard} aria-label="Cuentas por cobrar">
    <div className={styles.heading}><h1>{t("Cuentas por cobrar", "Accounts receivable")}</h1>
    </div>
    <nav className={styles.filters} aria-label="Cuentas por cobrar">
      <InternalTab active={tab === "invoices"} onClick={() => setTab("invoices")}><Icon name="invoice" />{t("Facturas abiertas", "Open invoices")}</InternalTab>
      <InternalTab active={tab === "visits"} onClick={() => setTab("visits")}><Icon name="route" />{t("Rutas y visitas", "Routes and visits")}</InternalTab>
      <InternalTab active={tab === "deliveries"} onClick={() => setTab("deliveries")}><Icon name="truck" />{t("Entregas", "Deliveries")}</InternalTab>
      <InternalTab active={tab === "notifications"} onClick={() => setTab("notifications")}><Icon name="bell" />{t("Avisos", "Notifications")}</InternalTab>
      <InternalTab active={tab === "agenda"} onClick={() => setTab("agenda")}><Icon name="calendar" />{t("Agenda y seguimiento", "Calendar and follow-up")}</InternalTab>
    </nav>
    {tab === "visits" && <SalesVisitBoard companyId={companyId} canEdit={!scoped} />}
    {tab === "deliveries" && <DeliveryResults companyId={companyId} />}
    {tab === "notifications" && <Notifications company={companyId} />}
    {tab === "agenda" && <CustomerCatalog {...operator} mode="shared" view="agenda" catalogRevision={revision} />}
    <div hidden={tab !== "invoices"} className={styles.invoicePanel}>
    {restoring && !snapshot && <Loading>{t("Cargando cartera guardada en EVA…", "Loading saved receivables from EVA…")}</Loading>}
    {error && <p role="alert">{error === "57014" ? t("EVA tardó demasiado en leer la cartera guardada.", "EVA took too long to load saved receivables.") : error}</p>}
    {snapshot && !allDates && !snapshot.customers.some((customer) => customer.invoices.some((invoice) => invoice.created)) &&
      <p className={styles.muted}>La consulta guardada no incluye fechas de creación. Selecciona Todas las fechas para ver la cartera.</p>}
    {snapshot?.missing ? <p role="status">{snapshot.missing} registros sin saldo verificable quedaron fuera del total.</p> : null}
    <div className={styles.filters}>
      <DashboardPeriod value={period} onChange={(value) => { setPeriod(value); setAllDates(false); setPage(0); }} />
      <label><span>{t("Período", "Period")}</span><select value={allDates ? "all" : "month"} onChange={(event) => { setAllDates(event.target.value === "all"); setPage(0); }}>
        <option value="month">{t("Mes de creación", "Creation month")}</option><option value="all">{t("Todas las fechas", "All dates")}</option>
      </select></label>
      <label>{t("Locación", "Location")}<select value={activeLocation} disabled={locationOptions.length <= 1}
        onChange={(event) => { setLocation(event.target.value); setSeller(""); setRoute(""); setPage(0); }}>
        {locationOptions.length !== 1 && <option value="">{locationOptions.length ? t("Todas", "All") : t("Sin locaciones", "No locations")}</option>}
        {locationOptions.map((option) => <option key={option}>{option}</option>)}
      </select></label>
      <label>{t("Vendedor", "Sales rep")}<select value={seller} onChange={(event) => { setSeller(event.target.value); setRoute(""); setPage(0); }}>
        <option value="">{t("Todos", "All")}</option>{filterOptions(byLocation.map((item) => item.seller)).map((option) => <option key={option}>{option}</option>)}
      </select></label>
      <label>{t("Ruta", "Route")}<select value={route} onChange={(event) => { setRoute(event.target.value); setPage(0); }}>
        <option value="">{t("Todas", "All")}</option>{filterOptions(bySeller.map((item) => item.route)).map((option) => <option key={option}>{option}</option>)}
      </select></label>
      <label className={styles.search}>{t("Buscar cliente", "Find customer")}<input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} /></label>
    </div>
    <div className={styles.metrics}>
          <div><span><Icon name="wallet" /> {t("Saldo abierto", "Open balance")}</span><strong>{metric(sum(invoices))}</strong></div>
          <div><span><Icon name="wallet" /> {t("Saldo corriente", "Current balance")}</span><strong>{metric(sum(aging[0].rows))}</strong></div>
          <div><span><Icon name="calendar" /> {t("Saldo vencido", "Overdue balance")}</span><strong>{invoices.length > 0 && unknown.length === invoices.length ? "—" : metric(sum(overdue))}</strong></div>
          <div><span><Icon name="people" /> {t("Clientes con saldo", "Customers with balance")}</span><strong>{snapshot ? filtered.length : "—"}</strong></div>
          <div><span><Icon name="invoice" /> {t("Facturas abiertas", "Open invoices")}</span><strong>{snapshot ? invoices.length : "—"}</strong></div>
    </div>
    <div className={styles.grid}>
      <div className={styles.main}>
        <section className={styles.card}>
          <div className={styles.heading}><h2>{t("Cartera de clientes", "Customer portfolio")}</h2>
            <button type="button" className="secondary" aria-pressed={onlyOverdue} onClick={() => { setOnlyOverdue(!onlyOverdue); setPage(0); }}>{onlyOverdue ? t("Ver todos", "Show all") : t("Solo vencidos", "Overdue only")}</button>
            <button type="button" className="secondary" disabled={exporting || restoring || Boolean(error) || !visible.length}
              onClick={() => void exportPortfolio()}>{exporting ? t("Exportando…", "Exporting…") : t("Exportar cartera CSV", "Export portfolio CSV")}</button>
          </div>
          {exportError && <p role="alert">{exportError}</p>}
          {!visible.length ? <p role="status">{snapshot ? "Sin facturas abiertas para estos filtros." : restoring ? "" : "Todavía no hay una cartera guardada disponible."}</p> :
          <div className="table-scroll"><table>
            <thead><tr><th>{t("Cliente", "Customer")}</th><th>{t("Vendedor / Ruta", "Sales rep / Route")}</th><th>{t("Saldo", "Balance")}</th><th>{t("Atraso", "Overdue")}</th><th>{t("Factura", "Invoice")}</th><th>{t("Creación", "Created")}</th><th>{t("Vencimiento", "Due")}</th></tr></thead>
            <tbody key={currentPage} className="eva-page-enter">{visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((item) => <tr key={item.name} data-selected={selectedName === item.name || undefined}>
              <th scope="row"><button type="button" className="link" aria-pressed={selectedName === item.name} onClick={() => setSelected(item.name)}>{item.name}</button></th>
              <ActionTooltip label={item.seller}><td>{[item.seller.trim().split(/\s+/)[0], item.route].filter(Boolean).join(" / ") || t("Sin asignación", "Unassigned")}</td></ActionTooltip>
              <td>{metric(sum(item.invoices))}</td>
              <td>{age(item) ? <span className={styles.overdue}>{age(item)} {t("días", "days")}</span> : item.invoices.some((invoice) => !invoice.due) ? t("Sin fecha", "No date") : t("Al día", "Current")}</td>
              <td>{item.invoices.map((invoice) => <div key={invoice.number}><InvoiceLink invoice={invoice} /></div>)}</td>
              <td>{item.invoices.map((invoice) => <ActionTooltip key={invoice.number} label={invoice.created}><div className={styles.date}>{shortDate(invoice.created)}</div></ActionTooltip>)}</td>
              <td>{item.invoices.map((invoice) => <ActionTooltip key={invoice.number} label={invoice.due}><div className={styles.date}>{shortDate(invoice.due)}</div></ActionTooltip>)}</td>
            </tr>)}</tbody>
          </table></div>}
          {visible.length > pageSize && <div className="row">
            <button className="secondary" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}><Icon name="left" />{t("Anterior", "Previous")}</button>
            <span>Página {currentPage + 1} de {Math.ceil(visible.length / pageSize)}</span>
            <button className="secondary" disabled={(currentPage + 1) * pageSize >= visible.length} onClick={() => setPage(currentPage + 1)}>{t("Siguiente", "Next")}<Icon name="right" /></button>
          </div>}
        </section>
      </div>
      <aside className={styles.sidebar}>
        <section key={selected?.name ?? "priorities"} className={`${styles.card} eva-page-enter`}>
          <div className={styles.heading}><h2>{selected ? selected.name : t("Prioridades", "Priorities")}</h2>
            {selected && <ActionTooltip label={t("Volver a prioridades", "Back to priorities")}><button type="button" className="secondary" aria-label={t("Volver a prioridades", "Back to priorities")} onClick={() => setSelected(undefined)}><Icon name="close" /></button></ActionTooltip>}
          </div>
          {selected ? <>

            <ul>{selected.invoices.map((item) => <li key={item.number}>
              <strong><InvoiceLink invoice={item} /></strong>
              <span>{metric(item.balance)} · {item.due ? shortDate(item.due) : t("Sin vencimiento", "No due date")}{item.daysOpen && ` · ${item.daysOpen} ${t("días abierta", "days open")}`}</span>
            </li>)}</ul>
          </> : <ul>{visible.filter((item) => age(item) > 0).slice(0, 4).map((item) => <li key={item.name}>
            <button type="button" className="link" onClick={() => setSelected(item.name)}>{item.name}</button><span>{age(item)} {t("días de atraso", "days overdue")}</span>
          </li>)}</ul>}
          {!selected && !visible.some((item) => age(item) > 0) && <p className={styles.muted}>{t("Sin vencimientos verificados.", "No verified overdue invoices.")}</p>}
        </section>
        <section className={styles.card}>
          <WorkbenchChart title={t("Antigüedad del saldo", "Balance aging")}
            items={snapshot ? aging.map(({ label, rows }) => ({ label, value: sum(rows) })) : []}
            format={metric} empty={t("Sin cartera sincronizada.", "No synced portfolio.")} />
        </section>
      </aside>
    </div>
    </div>
  </section>;
}

function InvoiceLink({ invoice }: { invoice: OpenInvoice }) {
  const t = usePortalText();
  const href = transactionLink(invoice.number, invoice.id);
  return href ? <ActionTooltip label={invoice.id ? "Abrir factura en NetSuite" : "Buscar este número exacto en NetSuite"}><a target="_blank" rel="noreferrer" href={href}>{invoice.number}</a></ActionTooltip> : <span>{invoice.number}</span>;
}
