"use client";

import { usePortalText } from "./account-menu";
import { useEffect, useState, type FormEvent } from "react";
import { supabase, message } from "./client";
import { Icon } from "./eva-icon";
import { useRouteCatalog } from "./route-catalog";
import styles from "./sales-visit-board.module.css";

type Stop = {
  sheet_id: string; row_key: string; route: string; customer: string; invoice: string;
  outcome: string | null; payment: string | null; amount: number | null; notes: string | null;
  returned: boolean | null; complaint: boolean | null;
};
const outcomes = { delivered: "Entregada", partial: "Entrega parcial", failed: "No entregada" };
const payments = { pending: "Pendiente", unpaid: "No pagó", cash: "Efectivo", check: "Cheque", transfer: "Transferencia", other: "Otro" };
const today = () => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "America/New_York" }).format(new Date());

export function DriverWorkspace({ companyId }: { companyId: string }) {
  const t = usePortalText();
  const [day, setDay] = useState(today);
  const [stops, setStops] = useState<Stop[]>([]);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<Stop>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void supabase!.rpc("driver_delivery_stops", { target_company: companyId, target_day: day }).then(({ data, error }) => {
      if (!active) return;
      if (error) setError(error.message);
      else setStops(data as Stop[]);
      setLoading(false);
    });
    return () => { active = false; };
  }, [companyId, day, revision]);

  async function save(event: FormEvent<HTMLFormElement>, stop: Stop) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true); setError(""); setNotice("");
    try {
      const payment = String(fields.get("payment"));
      const { error } = await supabase!.rpc("save_driver_delivery", {
        target_company: companyId, target_day: day, target_sheet: stop.sheet_id, target_row: stop.row_key,
        outcome: fields.get("outcome"), payment,
        amount: ["pending", "unpaid"].includes(payment) ? null : Number(fields.get("amount")),
        notes: String(fields.get("notes") ?? "").trim(), returned: fields.has("returned"), complaint: fields.has("complaint"),
      });
      if (error) throw new Error(error.message);
      setEditing(undefined);
      setRevision((value) => value + 1);
      setNotice("Entrega guardada.");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  return <section className={styles.board}>
    <header className={styles.toolbar}><h2><Icon name="truck" /> Mis entregas</h2>
      <label>{t("Fecha", "Date")}<input type="date" value={day} disabled={busy} onChange={(event) => {
        if (!event.target.value) return;
        setEditing(undefined); setStops([]); setLoading(true); setNotice(""); setDay(event.target.value);
      }} /></label>
    </header>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {loading && <p role="status">Cargando hoja de ruta…</p>}
    {!loading && !error && !stops.length && <p>Sin facturas asignadas para esta fecha.</p>}
    <div className={styles.days}>
      {stops.map((stop) => <article className={styles.day} key={JSON.stringify([stop.sheet_id, stop.row_key])}>
        <h3>{stop.customer}</h3>
        <p>{stop.invoice} · {stop.route || "Sin ruta"}</p>
        <p>{stop.outcome ? outcomes[stop.outcome as keyof typeof outcomes] : "Pendiente"}</p>
        {editing === stop ? <DeliveryForm stop={stop} busy={busy} save={save} cancel={() => setEditing(undefined)} /> :
          <button type="button" className="secondary" disabled={busy} onClick={() => setEditing(stop)}><Icon name="delivery" /> Registrar entrega</button>}
      </article>)}
    </div>
  </section>;
}

function DeliveryForm({ stop, busy, save, cancel }: {
  stop: Stop; busy: boolean; save: (event: FormEvent<HTMLFormElement>, stop: Stop) => Promise<void>; cancel: () => void;
}) {
  const [payment, setPayment] = useState(stop.payment || "pending");
  return <form className={styles.board} onSubmit={(event) => void save(event, stop)}>
    <label>Entrega<select name="outcome" defaultValue={stop.outcome || "delivered"}>
      {Object.entries(outcomes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    <label>Pago<select name="payment" value={payment} onChange={(event) => setPayment(event.target.value)}>
      {Object.entries(payments).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    {!["pending", "unpaid"].includes(payment) && <label>Monto<input name="amount" type="number" inputMode="decimal"
      min=".01" max="9999999999.99" step=".01" defaultValue={stop.amount ?? ""} required /></label>}
    <label className={styles.check}><input name="returned" type="checkbox" defaultChecked={Boolean(stop.returned)} /> Hubo devolución</label>
    <label className={styles.check}><input name="complaint" type="checkbox" defaultChecked={Boolean(stop.complaint)} /> El cliente presentó una queja</label>
    <label>Comentario<textarea name="notes" rows={3} maxLength={2000} defaultValue={stop.notes ?? ""} /></label>
    <div className={styles.toolbar}>
      <button disabled={busy}><Icon name="save" /> Guardar</button>
      <button type="button" disabled={busy} className="secondary" onClick={cancel}>Cancelar</button>
    </div>
  </form>;
}

export function DriverAssignments({ companyId, drivers }: { companyId: string; drivers: { user_id: string; email: string }[] }) {
  const t = usePortalText();
  const { entries, error: catalogError } = useRouteCatalog(companyId);
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [driver, setDriver] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const labels = [...new Set(entries.filter((entry) => entry.kind === "driver").map((entry) => entry.label))].sort();
  useEffect(() => {
    let active = true;
    void supabase!.from("driver_route_assignments").select("user_id,route_label").eq("company_id", companyId).then(({ data, error }) => {
      if (!active) return;
      if (error) setError(error.message);
      else setAssignments(Object.fromEntries(data.map((row) => [row.user_id, row.route_label])));
    });
    return () => { active = false; };
  }, [companyId]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setNotice(""); setError("");
    try {
      const table = supabase!.from("driver_route_assignments");
      const result = label ? await table.upsert({ company_id: companyId, user_id: driver, route_label: label })
        : await table.delete().eq("company_id", companyId).eq("user_id", driver);
      if (result.error) throw new Error(result.error.code === "23505" ? "Ese nombre de chofer ya está vinculado a otro empleado." : result.error.message);
      setAssignments((current) => ({ ...current, [driver]: label }));
      setNotice("Asignación guardada.");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  return <section className={styles.day}>
    <h3><Icon name="truck" /> {t("Conductores", "Drivers")}</h3>
    <form className={styles.toolbar} onSubmit={save}>
      <label>{t("Empleado", "Employee")}<select value={driver} required onChange={(event) => {
        setDriver(event.target.value); setLabel(assignments[event.target.value] ?? ""); setNotice("");
      }}><option value="">{t("Seleccionar", "Select")}</option>{drivers.map((item) => <option key={item.user_id} value={item.user_id}>{item.email}</option>)}</select></label>
      <label>{t("Chofer en hojas de ruta", "Route sheet driver")}<select value={label} onChange={(event) => setLabel(event.target.value)}>
        <option value="">{t("Sin vínculo", "Not linked")}</option>{[...new Set([...labels, ...(label ? [label] : [])])].map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <button disabled={busy || !driver}><Icon name="save" /> {t("Guardar", "Save")}</button>
    </form>
    {(error || catalogError) && <p role="alert">{error || catalogError}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}

export function DeliveryResults({ companyId }: { companyId: string }) {
  const t = usePortalText();
  const [day, setDay] = useState(today);
  const [stops, setStops] = useState<(Stop & { driver_id: string })[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void supabase!.rpc("receivables_delivery_results", { target_company: companyId, target_day: day }).then(({ data, error }) => {
      if (!active) return;
      if (error) setError(error.message);
      else setStops(data);
    });
    return () => { active = false; };
  }, [companyId, day]);
  return <section className={styles.board}>
    <header className={styles.toolbar}><h2><Icon name="truck" /> Entregas reportadas</h2>
      <label>{t("Fecha", "Date")}<input type="date" value={day} onChange={(event) => {
        if (!event.target.value) return;
        setStops(undefined); setError(""); setDay(event.target.value);
      }} /></label>
    </header>
    {error ? <p role="alert">{error}</p> : !stops ? <p role="status">Cargando entregas…</p> :
      stops.length === 0 ? <p>Sin resultados para esta fecha.</p> :
      <div className={styles.days}>{stops.map((stop) => <article className={styles.day} key={JSON.stringify([stop.driver_id, stop.sheet_id, stop.row_key])}>
        <h3>{stop.customer}</h3>
        <p>{[stop.invoice, stop.route, outcomes[stop.outcome as keyof typeof outcomes]].filter(Boolean).join(" · ")}</p>
        <p>{payments[stop.payment as keyof typeof payments]}{stop.amount != null && ` · $${Number(stop.amount).toFixed(2)}`}</p>
        {(stop.returned || stop.complaint) && <p className={styles.followup}>{[stop.returned && "Devolución", stop.complaint && "Queja"].filter(Boolean).join(" · ")}</p>}
        {stop.notes && <p>{stop.notes}</p>}
      </article>)}</div>}
  </section>;
}
