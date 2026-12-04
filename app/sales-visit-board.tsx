"use client";

import { usePortalText } from "./account-menu";
import { useEffect, useState, type FormEvent } from "react";
import { message, supabase } from "./client";
import { CustomerDialog, type Customer } from "./customer-catalog";
import { Loading } from "./dashboard-ui";
import { Icon } from "./eva-icon";
import styles from "./sales-visit-board.module.css";

type Stop = { customer_id: string; customer_name: string; seller: string; route: string; location: string };
type Visit = Stop & { id: string; visit_date: string; outcome: string; payment: string; amount: number | null; notes: string; needs_followup: boolean };
const outcomes = { planned: "Programada", visited: "Visitado", not_visited: "No visitado" };
const payments = { pending: "Pendiente", unpaid: "No pagó", cash: "Efectivo", check: "Cheque", transfer: "Transferencia", other: "Otro" };
const dateFormat = new Intl.DateTimeFormat("es", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const dateInNY = () => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "America/New_York" }).format(new Date());

function offsetDate(day: string, offset: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function monday(day: string) {
  return offsetDate(day, -((new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7));
}

export function SalesVisitBoard({ companyId, canEdit, showSummary = false, personal = false, account = null }: { companyId: string; canEdit: boolean; showSummary?: boolean; personal?: boolean; account?: string | null }) {
  const t = usePortalText();
  const [anchor, setAnchor] = useState(dateInNY);
  const [period, setPeriod] = useState<"day" | "week" | "month">("week");
  const start = period === "week" ? monday(anchor) : period === "month" ? anchor.slice(0, 7) + "-01" : anchor;
  const end = period === "week" ? offsetDate(start, 6) : period === "month"
    ? new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 0)).toISOString().slice(0, 10) : start;
  const shift = (direction: number) => {
    const adjacent = direction < 0 ? offsetDate(start, -1) : offsetDate(end, 1);
    setAnchor(adjacent); setPicked(undefined); setEditing(undefined);
  };
  const [loading, setLoading] = useState(true);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [query, setQuery] = useState("");
  const [choices, setChoices] = useState<Stop[]>([]);
  const [picked, setPicked] = useState<Stop>();
  const [editing, setEditing] = useState<Visit>();
  const [seller, setSeller] = useState("");
  const [onlyFollowups, setOnlyFollowups] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [customer, setCustomer] = useState<Customer>();
  const [dragged, setDragged] = useState<Visit>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setVisits([]);
    async function load() {
      const pageSize = 500;
      const collected: Visit[] = [];
      for (let offset = 0; active; offset += pageSize) {
        const result = await supabase!.from("sales_route_visits").select("*").eq("company_id", companyId)
          .gte("visit_date", start).lte("visit_date", end)
          .order("visit_date").order("seller").order("visit_order").order("customer_name").order("id")
          .range(offset, offset + pageSize - 1);
        if (!active) return;
        if (result.error) { setError(result.error.message); setLoading(false); return; }
        collected.push(...result.data);
        if (result.data.length < pageSize) { setVisits(collected); setLoading(false); return; }
      }
    }
    void load();
    return () => { active = false; };
  }, [companyId, start, end, revision]);

  async function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice(""); setChoices([]);
    try {
      const { data, error } = await supabase!.rpc("sales_route_visit_customers", { target_company: companyId, term: query.trim() });
      if (error) throw new Error(error.message);
      setChoices(data);
      if (!data.length) setNotice("Sin clientes asignados que coincidan.");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  async function save(day: string, stop: Stop, outcome: string, payment: string, amount: number | null, notes: string, followup: boolean, teamNotes: Record<string, string> = {}, reminderAt: string | null = null) {
    setBusy(true); setError(""); setNotice("");
    try {
      const { error } = await supabase!.rpc("save_sales_visit_result", {
        target_company: companyId, target_customer: stop.customer_id, target_date: day, visit_outcome: outcome,
        payment_method: payment, payment_amount: amount, visit_notes: notes, followup, team_notes: teamNotes, reminder_at: reminderAt,
      });
      if (error) throw new Error(error.message);
      setAnchor(day); setRevision((value) => value + 1);
      setPicked(undefined); setEditing(undefined); setChoices([]); setQuery("");
      setNotice(outcome === "planned" ? "Visita programada." : "Resultado de la visita guardado.");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  async function openCustomer(id: string) {
    setError("");
    const result = await supabase!.from("customers").select("internal_id,fields")
      .eq("company_id", companyId).eq("internal_id", id).maybeSingle();
    if (result.error || !result.data) setError(result.error?.message || "El cliente ya no está disponible en tu cartera.");
    else setCustomer(result.data as Customer);
  }

  async function moveVisit(visit: Visit, target: Visit) {
    if (!personal || busy || visit.id === target.id || visit.visit_date !== target.visit_date) return;
    const ids = visits.filter(({ visit_date }) => visit_date === visit.visit_date).map(({ id }) => id);
    const index = ids.indexOf(target.id);
    ids.splice(ids.indexOf(visit.id), 1);
    ids.splice(index, 0, visit.id);
    setBusy(true); setError(""); setNotice("");
    try {
      const { error } = await supabase!.rpc("reorder_sales_visits", {
        target_company: companyId, target_day: visit.visit_date, ordered_ids: ids,
      });
      if (error) throw new Error(error.message);
      setRevision((value) => value + 1);
      setNotice("Orden de visitas guardado.");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  const sellers = [...new Set(visits.map((visit) => visit.seller))].sort();
  const visible = visits.filter((visit) => (!seller || visit.seller === seller) && (!onlyFollowups || visit.needs_followup));
  const rangeLabel = [start, ...(start === end ? [] : [end])].map((day) => dateFormat.format(new Date(day + "T00:00Z"))).join(" – ");
  const days = Array.from({ length: (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1 }, (_, index) => offsetDate(start, index));

  return <section className={styles.board} aria-label="Rutas y visitas">
    <div className={styles.toolbar}>
      <h2>{personal ? "Mi rutero" : showSummary ? "Ventas · actividad de campo" : "Rutas y visitas"}</h2>
      <label>Vista<select value={period} onChange={(event) => {
        setPeriod(event.target.value as typeof period); setPicked(undefined); setEditing(undefined);
      }}><option value="day">Día</option><option value="week">Semana</option><option value="month">Mes</option></select></label>
      <button type="button" className="secondary" aria-label="Período anterior" onClick={() => shift(-1)}><Icon name="left" /></button>
      <strong>{rangeLabel}</strong>
      <button type="button" className="secondary" aria-label="Período siguiente" onClick={() => shift(1)}><Icon name="right" /></button>
      <button type="button" className="secondary" onClick={() => { setAnchor(dateInNY()); setPicked(undefined); setEditing(undefined); }}>Hoy</button>
      {!personal && <label>{t("Vendedor", "Sales rep")}<select value={seller} onChange={(event) => setSeller(event.target.value)}>
        <option value="">{t("Todos", "All")}</option>{sellers.map((name) => <option key={name}>{name}</option>)}
      </select></label>}
      <label className={styles.check}><input type="checkbox" checked={onlyFollowups} onChange={(event) => setOnlyFollowups(event.target.checked)} /> Por atender</label>
    </div>
    {showSummary && <div className={styles.summary}>
      <div><Icon name="calendar" /> Programadas <strong>{visible.filter((visit) => visit.outcome === "planned").length}</strong></div>
      <div><Icon name="done" /> Realizadas <strong>{visible.filter((visit) => visit.outcome === "visited").length}</strong></div>
      <div><Icon name="wallet" /> Cobrado <strong>{new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
        visible.reduce((total, visit) => total + Number(visit.amount ?? 0), 0))}</strong></div>
    </div>}
    {canEdit && <form className={styles.toolbar} onSubmit={find}>
      <label>Buscar cliente o ruta<input id="route-customer-search" type="search" required minLength={2} maxLength={100} value={query}
        onChange={(event) => { setQuery(event.target.value); setChoices([]); }} /></label>
      <button disabled={busy} aria-busy={busy}><Icon name={busy ? "refresh" : "search"} />{t("Buscar", "Search")}</button>
    </form>}
    {canEdit && choices.length > 0 && <div className={styles.results}>{choices.map((stop) =>
      <button key={stop.customer_id} type="button" className="secondary" onClick={() => { setPicked(stop); setEditing(undefined); setChoices([]); }}>
        <Icon name="plus" />{stop.customer_name} · {stop.route} · {stop.seller}
      </button>)}</div>}
    {picked && canEdit && <form className={styles.toolbar} key={picked.customer_id} onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const day = String(data.get("day"));
      if (visits.some((visit) => visit.customer_id === picked.customer_id && visit.visit_date === day)) {
        setError("Ese cliente ya tiene una visita en la fecha seleccionada. Edita la visita existente."); return;
      }
      void save(day, picked, "planned", "pending", null, "", false);
    }}>
      <strong>{picked.customer_name} · {picked.route}</strong>
      <label>Fecha de visita<input name="day" type="date" defaultValue={anchor}
        min={start} max={end} required /></label>
      <button disabled={busy}><Icon name="plus" />{t("Programar", "Schedule")}</button>
      <button type="button" className="secondary" onClick={() => setPicked(undefined)}>{t("Cancelar", "Cancel")}</button>
    </form>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {loading ? <Loading>Cargando visitas…</Loading> : <div key={start + end} className={`${styles.days} eva-page-enter`}>
      {days.map((day) => {
        const todayVisits = visible.filter((visit) => visit.visit_date === day);
        return <section className={styles.day} key={day}>
          <h3><Icon name="calendar" /> {dateFormat.format(new Date(day + "T00:00Z"))}</h3>
          {!todayVisits.length && <small>Sin visitas</small>}
          {canEdit && <button type="button" className="secondary" onClick={() => {
            setAnchor(day); setPicked(undefined); setEditing(undefined);
            document.getElementById("route-customer-search")?.focus();
          }}><Icon name="plus" /> Agregar cliente</button>}
          {todayVisits.map((visit, index) => <article className={styles.visit} key={visit.id}
            onDragOver={(event) => { if (dragged?.visit_date === day) event.preventDefault(); }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragged) void moveVisit(dragged, visit);
              setDragged(undefined);
            }}>
            {personal && <div className={styles.visitActions}>
              <span draggable={!busy && !onlyFollowups} className={styles.dragHandle} aria-hidden="true"
                onDragStart={(event) => {
                  event.dataTransfer.setData("text/plain", visit.id);
                  event.dataTransfer.effectAllowed = "move";
                  setDragged(visit);
                }} onDragEnd={() => setDragged(undefined)}><Icon name="menu" /> {index + 1}</span>
              <button type="button" className="secondary" disabled={busy || !index || onlyFollowups}
                aria-label="Subir visita" onClick={() => void moveVisit(visit, todayVisits[index - 1])}>↑</button>
              <button type="button" className="secondary" disabled={busy || index === todayVisits.length - 1 || onlyFollowups}
                aria-label="Bajar visita" onClick={() => void moveVisit(visit, todayVisits[index + 1])}>↓</button>
              <button type="button" className="secondary" onClick={() => void openCustomer(visit.customer_id)}>
                <Icon name="view" /> Ficha
              </button>
            </div>}
            <strong>{visit.route} · {visit.seller}</strong><span>{visit.customer_name}</span>
            <small>{outcomes[visit.outcome as keyof typeof outcomes]} · {payments[visit.payment as keyof typeof payments]}
              {visit.amount != null ? ` · $${Number(visit.amount).toFixed(2)}` : ""}</small>
            {visit.notes && <span>{visit.notes}</span>}
            {visit.needs_followup && <small className={styles.followup}><Icon name="bell" /> Por atender</small>}
            {canEdit && <button type="button" className="secondary" onClick={() => { setEditing(visit); setPicked(undefined); }}>Registrar resultado</button>}
          </article>)}
        </section>;
      })}
    </div>}
    {customer && <CustomerDialog customer={customer} companyId={companyId} account={account} showHistory={personal} onClose={() => setCustomer(undefined)} />}
    {editing && canEdit && <VisitEditor key={editing.id} visit={editing} busy={busy} cancel={() => setEditing(undefined)} save={save} />}
  </section>;
}

function VisitEditor({ visit, busy, cancel, save }: {
  visit: Visit; busy: boolean; cancel: () => void;
  save: (day: string, stop: Stop, outcome: string, payment: string, amount: number | null, notes: string, followup: boolean, teamNotes: Record<string, string>, reminderAt: string | null) => Promise<void>;
}) {
  const [outcome, setOutcome] = useState(visit.outcome);
  const [payment, setPayment] = useState(visit.payment);
  const paid = !["pending", "unpaid"].includes(payment);
  return <form className={styles.editor} onSubmit={(event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const reminder = String(fields.get("reminder") ?? "");
    const teamNotes = Object.fromEntries(["billing", "collections", "sales"].map((team) => [team, String(fields.get(team) ?? "").trim()]));
    void save(visit.visit_date, visit, outcome, payment, paid ? Number(fields.get("amount")) : null,
      String(fields.get("notes") ?? "").trim(), fields.has("followup"), teamNotes, reminder ? new Date(reminder).toISOString() : null);
  }}>
    <h3>{visit.customer_name}</h3>
    <div className={styles.toolbar}>
      <label>Visita<select value={outcome} onChange={(event) => {
        setOutcome(event.target.value);
        if (event.target.value !== "visited") setPayment("pending");
      }}>{Object.entries(outcomes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>Pago<select disabled={outcome !== "visited"} value={payment} onChange={(event) => setPayment(event.target.value)}>
        {Object.entries(payments).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {paid && <label>Monto<input name="amount" type="number" min=".01" max="9999999999.99" step=".01" required defaultValue={visit.amount ?? ""} /></label>}
      <label className={styles.check}><input name="followup" type="checkbox" defaultChecked={visit.needs_followup} /> Avisar a Cobranzas</label>
    </div>
    <label>Comentario<textarea name="notes" rows={2} maxLength={2000} defaultValue={visit.notes} /></label>
    <details>
      <summary>Comentarios para equipos</summary>
      <div className={styles.teamNotes}>
        <label>Facturación<textarea name="billing" rows={2} maxLength={2000} /></label>
        <label>Cuentas por Cobrar<textarea name="collections" rows={2} maxLength={2000} /></label>
        <label>Ventas<textarea name="sales" rows={2} maxLength={2000} /></label>
      </div>
    </details>
    <label>Recordatorio personal<input name="reminder" type="datetime-local" /></label>
    <div className={styles.toolbar}><button disabled={busy}><Icon name="save" />Guardar</button>
      <button type="button" className="secondary" disabled={busy} onClick={cancel}>Cancelar</button></div>
  </form>;
}
