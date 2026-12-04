"use client";

import { usePortalText } from "./account-menu";
import { useEffect, useState, type FormEvent } from "react";
import { message, supabase } from "./client";
import { transactionLink } from "./document-links";
import { DashboardPeriod } from "./dashboard-period";
import { Loading } from "./dashboard-ui";
import { DeliveryResults } from "./driver-workspace";
import { SalesVisitBoard } from "./sales-visit-board";
import { Icon } from "./eva-icon";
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

export function ReceivablesDashboard({ companyId, scoped = false, revision = 0 }: { companyId: string; scoped?: boolean; revision?: number }) {
  const today = dateInNY();
  const t = usePortalText();
  const [period, setPeriod] = useState(() => dateInNY().slice(0, 7));
  const [allDates, setAllDates] = useState(true);
  const [tab, setTab] = useState<"invoices" | "visits" | "deliveries">("invoices");
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [restoring, setRestoring] = useState(true);
  const [location, setLocation] = useState("");
  const [seller, setSeller] = useState("");
  const [route, setRoute] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [selectedName, setSelected] = useState<string>();
  const [error, setError] = useState("");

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

  function refresh(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    window.dispatchEvent(new CustomEvent("eva-sync-request", { detail: companyId }));
  }

  const customers = allDates ? snapshot?.customers ?? [] : (snapshot?.customers ?? []).flatMap((customer) => {
    const invoices = customer.invoices.filter((invoice) => invoice.created.startsWith(period + "-"));
    return invoices.length ? [{ ...customer, invoices }] : [];
  });
  const selected = customers.find((customer) => customer.name === selectedName);
  const byLocation = customers.filter((item) => !location || item.location === location);
  const bySeller = byLocation.filter((item) => !seller || item.seller === seller);
  const filtered = bySeller.filter((item) => (!route || item.route === route) &&
    item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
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

  return <section className={styles.dashboard} aria-label="Cuentas por cobrar">
    <div className={styles.heading}><h1>{t("Cuentas por cobrar", "Accounts receivable")}</h1>
      {tab === "invoices" && <form className={styles.sync} onSubmit={refresh}>
        <span className={styles.muted}>{snapshot ? `EVA · ${new Date(snapshot.updated).toLocaleString("es-US", { timeZone: "America/New_York" })}` : "EVA"}</span>
        <button><Icon name="refresh" />{t("Actualizar", "Refresh")}</button>
      </form>}
    </div>
    <nav className={styles.filters} aria-label="Cuentas por cobrar">
      <button type="button" className="secondary" aria-pressed={tab === "invoices"} onClick={() => setTab("invoices")}><Icon name="invoice" />{t("Facturas abiertas", "Open invoices")}</button>
      <button type="button" className="secondary" aria-pressed={tab === "visits"} onClick={() => setTab("visits")}><Icon name="route" />{t("Rutas y visitas", "Routes and visits")}</button>
      <button type="button" className="secondary" aria-pressed={tab === "deliveries"} onClick={() => setTab("deliveries")}><Icon name="truck" />{t("Entregas", "Deliveries")}</button>
    </nav>
    {tab === "visits" && <SalesVisitBoard companyId={companyId} canEdit={!scoped} />}
    {tab === "deliveries" && <DeliveryResults companyId={companyId} />}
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
      <label>{t("Locación", "Location")}<select value={location} onChange={(event) => { setLocation(event.target.value); setSeller(""); setRoute(""); setPage(0); }}>
        <option value="">{t("Todas", "All")}</option>{filterOptions(customers.map((item) => item.location)).map((option) => <option key={option}>{option}</option>)}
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
          <div><span><Icon name="calendar" /> {t("Saldo vencido", "Overdue balance")}</span><strong>{invoices.length > 0 && unknown.length === invoices.length ? "—" : metric(sum(overdue))}</strong></div>
          <div><span><Icon name="people" /> {t("Clientes con saldo", "Customers with balance")}</span><strong>{snapshot ? filtered.length : "—"}</strong></div>
          <div><span><Icon name="invoice" /> {t("Facturas abiertas", "Open invoices")}</span><strong>{snapshot ? invoices.length : "—"}</strong></div>
    </div>
    <div className={styles.grid}>
      <div className={styles.main}>
        <section className={styles.card}>
          <div className={styles.heading}><h2>{t("Cartera de clientes", "Customer portfolio")}</h2>
            <button type="button" className="secondary" aria-pressed={onlyOverdue} onClick={() => { setOnlyOverdue(!onlyOverdue); setPage(0); }}>{onlyOverdue ? t("Ver todos", "Show all") : t("Solo vencidos", "Overdue only")}</button>
          </div>
          {!visible.length ? <p role="status">{snapshot ? "Sin facturas abiertas para estos filtros." : restoring ? "" : "Todavía no hay una cartera guardada disponible. Un administrador puede sincronizarla desde Actualizar datos."}</p> :
          <div className="table-scroll"><table>
            <thead><tr><th>{t("Cliente", "Customer")}</th><th>{t("Vendedor / Ruta", "Sales rep / Route")}</th><th>{t("Saldo", "Balance")}</th><th>{t("Atraso", "Overdue")}</th><th>{t("Factura", "Invoice")}</th><th>{t("Creación", "Created")}</th><th>{t("Vencimiento", "Due")}</th></tr></thead>
            <tbody key={currentPage} className="eva-page-enter">{visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((item) => <tr key={item.name} data-selected={selectedName === item.name || undefined}>
              <th scope="row"><button type="button" className="link" aria-pressed={selectedName === item.name} onClick={() => setSelected(item.name)}>{item.name}</button></th>
              <td title={item.seller}>{[item.seller.trim().split(/\s+/)[0], item.route].filter(Boolean).join(" / ") || t("Sin asignación", "Unassigned")}</td>
              <td>{metric(sum(item.invoices))}</td>
              <td>{age(item) ? <span className={styles.overdue}>{age(item)} {t("días", "days")}</span> : item.invoices.some((invoice) => !invoice.due) ? t("Sin fecha", "No date") : t("Al día", "Current")}</td>
              <td>{item.invoices.map((invoice) => <div key={invoice.number}><InvoiceLink invoice={invoice} /></div>)}</td>
              <td>{item.invoices.map((invoice) => <div key={invoice.number} className={styles.date} title={invoice.created}>{shortDate(invoice.created)}</div>)}</td>
              <td>{item.invoices.map((invoice) => <div key={invoice.number} className={styles.date} title={invoice.due}>{shortDate(invoice.due)}</div>)}</td>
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
            {selected && <button type="button" className="secondary" aria-label={t("Volver a prioridades", "Back to priorities")}
              title={t("Volver a prioridades", "Back to priorities")} onClick={() => setSelected(undefined)}><Icon name="close" /></button>}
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
        <section className={styles.card}><h2>{t("Antigüedad del saldo", "Aging")}</h2>
          {aging.map(({ label, rows }, index) => <div className={styles.aging} key={label}>
            <span>{label}</span><strong>{metric(sum(rows))}</strong>
            <progress className={styles[`age${index}`]} aria-label={label} value={sum(rows)} max={sum(invoices) || 1} />
          </div>)}
        </section>
      </aside>
    </div>
    </div>
  </section>;
}

function InvoiceLink({ invoice }: { invoice: OpenInvoice }) {
  const t = usePortalText();
  const href = transactionLink(invoice.number, invoice.id);
  return href ? <a target="_blank" rel="noreferrer" href={href}
    title={invoice.id ? "Abrir factura en NetSuite" : "Buscar este número exacto en NetSuite"}>{invoice.number}</a> : <span>{invoice.number}</span>;
}
