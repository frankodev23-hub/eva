"use client";

import { usePortalText } from "./account-menu";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { supabase, message } from "./client";
import { submitEvent } from "./retry-event";
import { CustomerDialog, customerName, type Customer } from "./customer-catalog";
import type { DriverFinanceStop } from "./customer-finances";
import { Icon } from "./eva-icon";
import { WorkbenchChart } from "./workbench-chart";
import { useTeamDriverCatalog } from "./route-catalog";
import routeStyles from "./driver-route.module.css";
import styles from "./sales-visit-board.module.css";

type Stop = {
  sheet_id: string; row_key: string; route: string; customer: string; invoice: string;
  outcome: string | null; payment: string | null; amount: number | null; notes: string | null;
  returned: boolean | null; complaint: boolean | null;
};
const outcomes = { delivered: "Entregada", partial: "Entrega parcial", failed: "No entregada" };
const payments = { pending: "Pendiente", unpaid: "No pagó", cash: "Efectivo", check: "Cheque", transfer: "Transferencia", invoice: "Factura", other: "Otro" };
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const today = () => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "America/New_York" }).format(new Date());

type RouteStop = Pick<Stop, "sheet_id" | "row_key" | "route" | "customer" | "invoice"> & {
  customer_id: string | null; fields: Customer["fields"] | null;
};

const driverDate = new Intl.DateTimeFormat("es-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
function shiftDay(day: string, offset: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function DriverWorkspace({ companyId, account }: { companyId: string; account: string | null }) {
  const [day, setDay] = useState(today);
  const [link, setLink] = useState<string | null>();
  const [result, setResult] = useState<{ day: string; stops: RouteStop[]; error?: string }>();
  const [customer, setCustomer] = useState<{ details: Customer; stop: DriverFinanceStop }>();
  const [editing, setEditing] = useState<RouteStop>();
  const [sellerStop, setSellerStop] = useState<RouteStop>();
  const [routeDates, setRouteDates] = useState<string[]>([]);
  const [revision, setRevision] = useState(0);
  const currentDay = today();
  const monday = shiftDay(day, -((new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, index) => shiftDay(monday, index)).filter((value) => value <= currentDay);
  const current = result?.day === day ? result : undefined;
  const previousRoute = routeDates.find((date) => date < day);
  const recorded = useDeliveries(companyId, day, null, revision);
  const deliveries = new Map(recorded?.rows.map((row) => [JSON.stringify([row.sheet_id,row.row_key]),row]));
  const routes = new Map<string, RouteStop[]>();
  for (const stop of current?.stops ?? []) {
    const rows = routes.get(stop.sheet_id) ?? [];
    rows.push(stop);
    routes.set(stop.sheet_id, rows);
  }
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("driver_route_day", { target_company: companyId, target_day: day })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (!controller.signal.aborted) setResult({ day, stops: (data ?? []) as RouteStop[], error: error?.message });
      });
    return () => controller.abort();
  }, [companyId, day, revision]);

  useEffect(() => {
    const controller = new AbortController();
    void supabase!.from("driver_route_assignments").select("route_label").eq("company_id",companyId)
      .abortSignal(controller.signal).maybeSingle().then(({data,error}) => {
        if (!controller.signal.aborted && !error) setLink(data?.route_label ?? null);
      });
    return () => controller.abort();
  },[companyId,revision]);

  useEffect(() => {
    const controller = new AbortController();
    const last = today();
    const first = shiftDay(last, -366);
    void supabase!.rpc("driver_route_dates", { target_company: companyId, first_day: first, last_day: last })
      .abortSignal(controller.signal).then(({data,error}) => {
        if (!controller.signal.aborted && !error) setRouteDates((data ?? []).map(({route_day}: {route_day: string}) => route_day));
      });
    return () => controller.abort();
  }, [companyId, revision]);

  function changeDay(value: string) {
    if (!value || value > currentDay) return;
    setEditing(undefined); setSellerStop(undefined); setDay(value);
  }

  return <section className={routeStyles.workspace}>
    <div className={routeStyles.heading}>
      <h2><Icon name="truck" /> Mi ruta</h2>{link && <span>{link}</span>}
    </div>
    <div className={routeStyles.controls}>
      <button type="button" className="secondary" aria-label="Semana anterior" title="Semana anterior" onClick={() => changeDay(shiftDay(monday,-7))}><Icon name="left" /></button>
      <input type="date" aria-label="Fecha de ruta" value={day} max={currentDay} onChange={(event) => changeDay(event.target.value)} />
      <button type="button" className="secondary" aria-label="Semana siguiente" title="Semana siguiente"
        disabled={shiftDay(monday,7)>currentDay} onClick={() => changeDay(shiftDay(monday,7))}><Icon name="right" /></button>
      <button type="button" className="secondary" onClick={() => changeDay(currentDay)}>Hoy</button>
      <button type="button" className="secondary" aria-label="Actualizar rutas" title="Actualizar rutas"
        onClick={() => setRevision((value) => value + 1)}><Icon name="refresh" /></button>
    </div>
    <nav className={routeStyles.week} aria-label="Días de la semana">
      {days.map((value) => {
        const date = new Date(value + "T00:00:00Z");
        const hasRoute = routeDates.includes(value);
        return <button type="button" className="secondary" key={value} aria-pressed={day === value}
          data-route={hasRoute} aria-label={driverDate.format(date) + (hasRoute ? ", con ruta" : "")}
          onClick={() => changeDay(value)}>
          <small>{new Intl.DateTimeFormat("es-US", { weekday: "short", timeZone: "UTC" }).format(date)}</small>
          <strong>{date.getUTCDate()}</strong>
        </button>;
      })}
    </nav>
    {!current ? <p role="status">Cargando ruta…</p> : current.error ? <p role="alert">{current.error}</p>
      : !routes.size && <div className={routeStyles.empty}>
        <Icon name="route" /> <span>{link === null ? "Conductor sin vincular en Equipo." : "Sin rutas para este día."}</span>
        {previousRoute && <button type="button" className="secondary" onClick={() => changeDay(previousRoute)}>Ver ruta anterior</button>}
      </div>}
    {current && !current.error && recorded && !recorded.error && routes.size > 0 && <section className="card">
      <WorkbenchChart title="Paradas por registrar y registradas"
        items={[...routes.values()].reduce((counts, stops) => {
          for (const stop of stops) {
            const index = deliveries.get(JSON.stringify([stop.sheet_id, stop.row_key]))?.outcome ? 1 : 0;
            counts[index].value++;
          }
          return counts;
        }, [{ label: "Por registrar", value: 0 }, { label: "Registradas", value: 0 }])} />
    </section>}
    {[...routes].map(([sheet, stops]) => {
      const lastRecorded = stops.findLastIndex(({row_key}) => deliveries.get(JSON.stringify([sheet,row_key]))?.outcome);
      const nextStop = stops.findIndex(({row_key}) => !deliveries.get(JSON.stringify([sheet,row_key]))?.outcome);
      return <section key={sheet} className={routeStyles.group}>
        <h3><Icon name="route" /> {stops[0].route || "Hoja de ruta"} <small>{stops.length}</small></h3>
        <div className={routeStyles.stops}>
          {stops.map((stop,index) => {
            const entry = stop.customer_id && stop.fields ? { internal_id: stop.customer_id, fields: stop.fields } : null;
            const name = entry ? customerName(entry) : stop.customer;
            const rawAddress = String(stop.fields?.["Shipping Address"] ?? stop.fields?.["Billing Address"] ?? "").trim();
            const address = rawAddress.toLowerCase().startsWith(name.toLowerCase()) ?
              rawAddress.slice(name.length).replace(/^[,\s]+/,"") : rawAddress;
            const delivery = deliveries.get(JSON.stringify([sheet,stop.row_key]));
            const missed = !delivery?.outcome && index < lastRecorded;
            const state = delivery?.outcome ?? (missed ? "missed" : "pending");
            const status = missed ? "Falta registrar esta parada" : outcomes[delivery?.outcome as keyof typeof outcomes] ?? "Pendiente";
            return <article className={routeStyles.stop} key={stop.row_key} data-state={state} data-next={index === nextStop}>
              <div className={routeStyles.stopInfo}>
                {index === nextStop && <small className={routeStyles.nextLabel}>Próxima parada</small>}
                <h4 title={name}><span className={routeStyles.marker} role="img" aria-label={status} title={status} />{name}</h4>
                <p title={address}><Icon name="mapPin" />{address || "Dirección sin registrar"}</p>
              </div>
              <div className={routeStyles.actions}>
                <button type="button" className="secondary" disabled={!entry} aria-label={`Ver ficha de ${name}`} title="Ver ficha"
                  onClick={() => entry && setCustomer({ details: entry, stop: { day, sheet, row: stop.row_key } })}><Icon name="view" /></button>
                <button type="button" className="secondary" disabled={!entry} aria-label={`Llamar al vendedor de ${name}`} title="Llamar al vendedor"
                  onClick={() => setSellerStop(stop)}><Icon name="people" /></button>
                <button type="button" className="secondary" data-register aria-label={delivery?.outcome ? `Editar entrega de ${name}` : `Registrar entrega de ${name}`}
                  title={missed ? "Falta registrar" : delivery?.outcome ? "Editar entrega" : "Registrar entrega"}
                  onClick={() => setEditing(stop)}><Icon name={missed ? "alert" : delivery?.outcome ? "edit" : "delivery"} /></button>
              </div>
            </article>;
          })}
        </div>
      </section>;
    })}
    {editing && <DeliveryEditor key={JSON.stringify([day,editing.sheet_id,editing.row_key])} companyId={companyId} day={day} stop={editing}
      onClose={() => setEditing(undefined)} onSave={() => { setEditing(undefined); setRevision((value) => value + 1); }} />}
    {sellerStop && <DriverSellerContact companyId={companyId} day={day} stop={sellerStop} onClose={() => setSellerStop(undefined)} />}
    {customer && <CustomerDialog customer={customer.details} driverStop={customer.stop} companyId={companyId} account={account} readOnly internalOnly onClose={() => setCustomer(undefined)} />}
  </section>;

}

type Delivery = Stop & { receipt_name: string | null; delivery_day: string };

function useDeliveries(companyId: string, day: string, sheet: string | null, revision = 0) {
  const [result, setResult] = useState<{ day: string; sheet: string | null; rows: Delivery[]; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("eva_delivery_detail", { target_company: companyId, target_day: day, target_sheet: sheet })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (!controller.signal.aborted) setResult({ day, sheet, rows: data ?? [], error: error?.message });
      });
    return () => controller.abort();
  }, [companyId, day, sheet, revision]);
  return result?.day === day && result.sheet === sheet ? result : undefined;
}

function DeliveryDialog({ title, onClose, busy = false, children }: {
  title: string; onClose: () => void; busy?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="customer-dialog" aria-label={title} onClose={onClose}
    onCancel={(event) => { if (busy) event.preventDefault(); }}
    style={{ width: "min(60rem, calc(100% - 2rem))", maxHeight: "90dvh" }}>
    <header className={styles.toolbar}><h2>{title}</h2>
      <button type="button" className="secondary" disabled={busy} onClick={onClose} aria-label="Cerrar"><Icon name="close" /></button>
    </header>
    {children}
  </dialog>;
}

function DriverSellerContact({ companyId, day, stop, onClose }: {
  companyId: string; day: string; stop: RouteStop; onClose: () => void;
}) {
  const [result, setResult] = useState<{ seller?: string | null; phone?: string | null; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("driver_stop_seller", {
      target_company: companyId, target_day: day, target_sheet: stop.sheet_id, target_row: stop.row_key,
    }).abortSignal(controller.signal).maybeSingle<{ seller: string; phone: string | null }>()
      .then(({ data, error }) => {
        if (!controller.signal.aborted) setResult(error ? { error: error.message } : data ?? {});
      });
    return () => controller.abort();
  }, [companyId, day, stop]);
  return <DeliveryDialog title={result?.seller || "Vendedor"} onClose={onClose}>
    {!result ? <p role="status">Buscando contacto…</p> : result.error ? <p role="alert">{result.error}</p> :
      result.phone ? <a className={routeStyles.call} href={`tel:${result.phone}`}><Icon name="phone" /> Llamar al vendedor</a> :
      <p>Sin teléfono disponible para este vendedor.</p>}
  </DeliveryDialog>;
}

function DeliveryEditor({ companyId, day, stop, onClose, onSave }: {
  companyId: string; day: string; stop: RouteStop; onClose: () => void; onSave: () => void;
}) {
  const result = useDeliveries(companyId, day, stop.sheet_id);
  const existing = result?.rows.find(({ row_key }) => row_key === stop.row_key);
  const [paymentChoice, choosePayment] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const payment = paymentChoice ?? existing?.payment ?? "unpaid";
  const paid = !["pending","unpaid"].includes(payment);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError(""); setBusy(true);
    try {
      const file = fields.get("receipt");
      const attachment = file instanceof File && file.size ? file : undefined;
      if (attachment && (attachment.size > 1048576 || !["application/pdf","image/jpeg","image/png"].includes(attachment.type))) {
        throw new Error("Adjunta un archivo JPG, PNG o PDF de hasta 1 MB.");
      }
      let content: string | null = null;
      if (attachment) {
        const bytes = new Uint8Array(await attachment.arrayBuffer());
        let binary = "";
        for (let start = 0; start < bytes.length; start += 8192) binary += String.fromCharCode(...bytes.subarray(start,start+8192));
        content = btoa(binary);
      }
      const notifySeller = fields.has("seller");
      const notifyCollections = fields.has("collections");
      const { data, error } = await submitEvent(supabase!, "eva_record_driver_delivery_once", {
        target_company: companyId, target_day: day, target_sheet: stop.sheet_id, target_row: stop.row_key,
        outcome: fields.get("outcome"), payment, amount: paid ? Number(fields.get("amount")) : null,
        notes: fields.get("notes"), notify_seller: notifySeller, notify_collections: notifyCollections,
        attachment: content, attachment_type: attachment?.type ?? null, attachment_name: attachment?.name ?? null,
      });
      if (error) throw new Error(error.message);
      if (notifySeller || notifyCollections) {
        setNotice(data ? `Entrega guardada. Aviso enviado a ${data} destinatario(s).` : "Entrega guardada. Sin destinatarios disponibles para el aviso.");
      } else onSave();
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  return <DeliveryDialog title={`${stop.invoice} · ${stop.customer}`} onClose={notice ? onSave : onClose} busy={busy}>
    {notice ? <><p role="status">{notice}</p><button type="button" onClick={onSave}>Listo</button></> : <>
      {!result ? <p role="status">Cargando entrega…</p> : result.error ? <p role="alert">{result.error}</p> :
        <form className={styles.board} onSubmit={save}>
          <label>Estado<select name="outcome" defaultValue={existing?.outcome ?? "delivered"}>
            {Object.entries(outcomes).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Pago<select value={payment} onChange={(event) => choosePayment(event.target.value)}>
            {Object.entries(payments).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          {paid && <>
            <label>Monto pagado<input name="amount" type="number" inputMode="decimal" min=".01" max="9999999999.99" step=".01" defaultValue={existing?.amount ?? ""} required /></label>
            <label>Comprobante<input type="file" name="receipt" accept="image/jpeg,image/png,application/pdf" /></label>
            {existing?.receipt_name && <small>Adjunto actual: {existing.receipt_name}</small>}
          </>}
          <label>Comentarios<textarea name="notes" maxLength={2000} defaultValue={existing?.notes ?? ""} /></label>
          <label className={styles.check}><input type="checkbox" name="seller" defaultChecked /> Avisar al vendedor</label>
          <label className={styles.check}><input type="checkbox" name="collections" defaultChecked /> Avisar a Cuentas por Cobrar</label>
          <button disabled={busy}><Icon name="save" /> Guardar entrega</button>
        </form>}
      {error && <p role="alert">{error}</p>}
    </>}
  </DeliveryDialog>;
}

function DeliveryTable({ companyId, day, sheet = null }: { companyId: string; day: string; sheet?: string | null }) {
  const result = useDeliveries(companyId, day, sheet);
  const [error, setError] = useState("");
  async function download(row: Delivery) {
    setError("");
    const { data, error } = await supabase!.rpc("eva_delivery_receipt", {
      target_company: companyId,target_day: day,target_sheet: row.sheet_id,target_row: row.row_key,
    }).maybeSingle<{ content: string; mime: string; name: string }>();
    if (error || !data) { setError(error?.message || "Comprobante no disponible."); return; }
    const bytes = Uint8Array.from(atob(data.content), (char) => char.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: data.mime }));
    const link = document.createElement("a");
    link.href=url; link.download=data.name; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (!result) return <p role="status">Cargando entregas…</p>;
  if (result.error) return <p role="alert">{result.error}</p>;
  if (!result.rows.length) return <p>Sin entregas asignadas para esta fecha.</p>;
  return <>
    {error && <p role="alert">{error}</p>}
    <div className="table-scroll"><table className="eva-mobile-records">
      <thead><tr><th>Factura</th><th>Cliente</th><th>Ruta</th><th>Entrega</th><th>Pago</th><th>Comentario</th><th>Comprobante</th></tr></thead>
      <tbody>{result.rows.map((row) => <tr key={JSON.stringify([row.sheet_id,row.row_key])}>
        <td data-label="Factura">{row.invoice}</td><td data-label="Cliente">{row.customer}</td><td data-label="Ruta">{row.route}</td>
        <td data-label="Entrega">{outcomes[row.outcome as keyof typeof outcomes] ?? "Sin registrar"}</td>
        <td data-label="Pago">{payments[row.payment as keyof typeof payments] ?? "—"}{row.amount != null && ` · ${money.format(Number(row.amount))}`}</td>
        <td data-label="Comentario">{row.notes || "—"}</td>
        <td data-label="Comprobante">{row.receipt_name ? <button type="button" className="secondary" onClick={() => void download(row)}>{row.receipt_name}</button> : "—"}</td>
      </tr>)}</tbody>
    </table></div>
  </>;
}

export function SellerDeliveries({ companyId }: { companyId: string }) {
  const [yesterday,setYesterday] = useState(false);
  return <section className="card">
    <div className={styles.toolbar}>
      <h2><Icon name="truck" /> Entregas de mis clientes</h2>
      <button type="button" className="secondary" aria-pressed={!yesterday} onClick={() => setYesterday(false)}>Hoy</button>
      <button type="button" className="secondary" aria-pressed={yesterday} onClick={() => setYesterday(true)}>Ayer</button>
    </div>
    <DeliveryTable companyId={companyId} day={shiftDay(today(),yesterday ? -1 : 0)} />
  </section>;
}

export function DriverAssignments({ companyId, drivers, onChange, onViewRoutes }: { companyId: string; drivers: { user_id: string; email: string; active: boolean }[]; onChange?: () => Promise<void>; onViewRoutes?: (label: string) => void }) {
  const t = usePortalText();
  const { drivers: catalog, error: catalogError } = useTeamDriverCatalog(companyId);
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [driver, setDriver] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const labels = catalog.map(({label}) => label);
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
      const result = await supabase!.rpc("set_team_driver_assignment", {
        target_company: companyId, target_user: driver, target_driver_label: label,
      });
      if (result.error) throw new Error(result.error.message);
      await onChange?.();
      setAssignments((current) => ({ ...current, [driver]: label }));
      setNotice("Asignación guardada.");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  return <section className={styles.day}>
    <h3><Icon name="truck" /> {t("Conductores", "Drivers")}</h3>
    <div className="table-scroll"><table className="eva-mobile-records">
      <thead><tr><th scope="col">Empleado</th><th scope="col">Nombre en Facturación</th><th scope="col">Estado</th>{onViewRoutes && <th scope="col">Rutas</th>}</tr></thead>
      <tbody>{drivers.map((item) => <tr key={item.user_id}>
        <td data-label="Empleado">{item.email}</td><td data-label="Facturación">{assignments[item.user_id] || "Sin vínculo"}</td>
        <td data-label="Estado">{item.active ? "Activo" : "Inactivo"}</td>
        {onViewRoutes && <td data-label="Rutas">{assignments[item.user_id] ?
          <a href="#historial-rutas-conductor" onClick={() => onViewRoutes(assignments[item.user_id])}><Icon name="route" /> Ver rutas</a> : "—"}</td>}
      </tr>)}{!drivers.length && <tr><td colSpan={onViewRoutes ? 4 : 3}>Sin empleados con rol de conductor.</td></tr>}</tbody>
    </table></div>
    <form className={styles.toolbar} onSubmit={save}>
      <label>{t("Empleado", "Employee")}<select value={driver} required onChange={(event) => {
        setDriver(event.target.value); setLabel(assignments[event.target.value] ?? ""); setNotice("");
      }}><option value="">{t("Seleccionar", "Select")}</option>{drivers.filter((item) => item.active).map((item) => <option key={item.user_id} value={item.user_id}>{item.email}</option>)}</select></label>
      <label>{t("Chofer en hojas de ruta", "Route sheet driver")}<select value={label} onChange={(event) => setLabel(event.target.value)}>
        <option value="">{t("Sin vínculo", "Not linked")}</option>{[...new Set([...labels, ...(label ? [label] : [])])].map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <button disabled={busy || !driver}><Icon name="save" /> {t("Guardar", "Save")}</button>
    </form>
    {(error || catalogError) && <p role="alert">{error || catalogError}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}

type RouteHistory = {
  route_day: string; sheet_id: string; sheet_name: string; driver: string; route: string | null;
  vehicle: string | null; stops: number;
};
const historyPageSize = 50;

export function DriverRouteHistory({ companyId, initialDriver = "" }: { companyId: string; initialDriver?: string }) {
  const [selected, setSelected] = useState<RouteHistory>();
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [driver, setDriver] = useState(initialDriver);
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: RouteHistory[]; error?: string }>();
  const [year, monthNumber] = month.split("-").map(Number);
  const first = month + "-01";
  const last = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
  const key = JSON.stringify([month, driver, page]);
  const current = result?.key === key ? result : undefined;
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("admin_driver_route_history", {
      target_company: companyId, first_day: first, last_day: last, driver_filter: driver, page_number: page,
    }).abortSignal(controller.signal).then(({ data, error }) => {
      if (!controller.signal.aborted) setResult({ key, rows: data ?? [], error: error?.message });
    });
    return () => controller.abort();
  }, [companyId, first, last, driver, page, key]);
  return <section id="historial-rutas-conductor" className="card">
    <h2><Icon name="route" /> Historial de rutas asignadas</h2>
    <div className={styles.toolbar}>
      <label>Mes<input type="month" value={month} onChange={(event) => {
        if (event.target.value) { setMonth(event.target.value); setPage(0); }
      }} /></label>
      <label>Conductor<input type="search" value={driver} onChange={(event) => { setDriver(event.target.value); setPage(0); }} /></label>
    </div>
    {!current ? <p role="status">Cargando hojas de Facturación…</p> : current.error ? <p role="alert">{current.error}</p> :
      <div className="table-scroll"><table>
        <thead><tr><th>Fecha</th><th>Conductor</th><th>Ruta</th><th>Vehículo</th><th>Hoja</th><th>Facturas</th><th>Detalle</th></tr></thead>
        <tbody>{current.rows.slice(0, historyPageSize).map((row) => <tr key={JSON.stringify([row.route_day,row.sheet_id])}>
          <td>{row.route_day}</td><td>{row.driver}</td><td>{row.route || "—"}</td><td>{row.vehicle || "—"}</td>
          <td>{row.sheet_name}</td><td>{row.stops}</td><td><button type="button" className="secondary" onClick={() => setSelected(row)}>Ver detalle</button></td>
        </tr>)}{!current.rows.length && <tr><td colSpan={7}>Sin hojas asignadas para estos filtros.</td></tr>}</tbody>
      </table></div>}
    {(page > 0 || (current?.rows.length ?? 0) > historyPageSize) && <div className="row">
      <button type="button" className="secondary" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</button>
      <span>Página {page + 1}</span>
      <button type="button" className="secondary" disabled={(current?.rows.length ?? 0) <= historyPageSize}
        onClick={() => setPage(page + 1)}>Siguiente</button>
    </div>}
    {selected && <DeliveryDialog title={`${selected.route_day} · ${selected.driver} · ${selected.sheet_name}`} onClose={() => setSelected(undefined)}>
      <DeliveryTable companyId={companyId} day={selected.route_day} sheet={selected.sheet_id} />
    </DeliveryDialog>}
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
