"use client";

import { usePortalText } from "./account-menu";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { supabase, message } from "./client";
import { submitEvent } from "./retry-event";
import { CustomerDialog, customerName, type Customer } from "./customer-catalog";
import { exactDocumentMoney, findExactDocuments, type ExactDocument } from "./exact-documents";
import { DeliveryRow, EmptyState, StatusBadge } from "./executive-components";
import { CustomerCue, CustomerSummary } from "./customer-cue";
import { Icon } from "./eva-icon";
import { CompactDateNavigation } from "./workspace-controls";
import { WorkbenchChart } from "./workbench-chart";
import { useRouteCatalog } from "./route-catalog";
import { InternalTab } from "./internal-tab";
import routeStyles from "./driver-route.module.css";
import styles from "./sales-visit-board.module.css";

type Stop = {
  sheet_id: string; row_key: string; route: string; customer: string; invoice: string;
  outcome: string | null; payment: string | null; amount: number | null; notes: string | null;
  returned: boolean | null; complaint: boolean | null;
};
const outcomes = { delivered: "Entregada", partial: "Entrega parcial", failed: "No entregada" };
const activityLabels: Record<string, string> = {
  en_route: "En camino", rescheduled: "Reprogramada", promise: "Promesa de pago",
  issue: "Incidencia", return: "Devolución", arrival: "Llegada al cliente", message: "Mensaje al vendedor",
  rejected: "Entrega rechazada", finished: "Actividad finalizada",
  delivery: "Resultado registrado", delivery_corrected: "Entrega corregida",
};
type Activity = { sheet_id: string; row_key: string; kind: string; recorded_at: string };
type RouteNotice = { id: number; day: string; route: string; stops: number; event: string; read_at: string | null; created_at?: string };
const payments = { pending: "Pendiente", unpaid: "No pagó", cash: "Efectivo", check: "Cheque", transfer: "Transferencia", invoice: "Factura", other: "Otro" };
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const today = () => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "America/New_York" }).format(new Date());

type RouteStop = Pick<Stop, "sheet_id" | "row_key" | "route" | "customer" | "invoice"> & {
  customer_id: string | null; fields: Customer["fields"] | null;
};

function shiftDay(day: string, offset: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function monthStart(day: string, offset = 0) {
  const date = new Date(day.slice(0, 7) + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 10);
}

function weekStart(day: string) {
  const date = new Date(day + "T00:00:00Z");
  return shiftDay(day, -((date.getUTCDay() + 6) % 7));
}

export function DriverWorkspace({ companyId, account }: { companyId: string; account: string | null }) {
  const t = usePortalText();
  const [day, setDay] = useState(today);
  const [link, setLink] = useState<string | null>();
  const [result, setResult] = useState<{ day: string; stops: RouteStop[]; error?: string }>();
  const [customer, setCustomer] = useState<RouteStop>();
  const [editing, setEditing] = useState<RouteStop>();
  const [cancelled, setCancelled] = useState<RouteNotice>();
  const [activity, setActivity] = useState<{ day: string; rows: Activity[]; error?: string }>();
  const [routeDates, setRouteDates] = useState<{ first: string; days: string[]; error?: string }>();
  const [revision, setRevision] = useState(0);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [notices, setNotices] = useState<RouteNotice[]>([]);
  const [noticeError, setNoticeError] = useState(false);
  const [noticesOpen, setNoticesOpen] = useState(false);
  const currentDay = today();
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("day");
    if (requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) && requested.slice(0,4) >= "0002" &&
      Number.isFinite(Date.parse(requested)) && new Date(requested + "T00:00:00Z").toISOString().slice(0,10) === requested) setDay(requested);
  }, []);
  const future = day > currentDay;
  const first = weekStart(monthStart(day));
  const last = shiftDay(weekStart(shiftDay(monthStart(day, 1), -1)), 6);
  const days = Array.from({ length: (Date.parse(last) - Date.parse(first)) / 86400000 + 1 },
    (_, index) => shiftDay(first, index));
  const locale = t("es", "en");
  const monthLabel = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  const dayLabel = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "UTC" });
  const weekdayLabel = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const current = result?.day === day ? result : undefined;
  const visibleDates = routeDates?.first === first ? routeDates : undefined;
  const previousRoute = visibleDates?.days.find((date) => date < day);
  const recorded = useDeliveries(companyId, day, null, revision, false, !future);
  const deliveries = new Map(recorded?.rows.map((row) => [JSON.stringify([row.sheet_id,row.row_key]),row]));
  const routes = new Map<string, RouteStop[]>();
  const latestActivity = new Map<string, Activity>();
  const operationalStatus = new Map<string, string>();
  for (const event of activity?.day === day ? activity.rows : []) {
    const key = JSON.stringify([event.sheet_id, event.row_key]);
    if (!latestActivity.has(key)) latestActivity.set(key, event);
    if (!operationalStatus.has(key) && ["en_route", "rescheduled", "delivery"].includes(event.kind)) {
      operationalStatus.set(key, event.kind);
    }
  }
  for (const stop of current?.stops ?? []) {
    const rows = routes.get(stop.sheet_id) ?? [];
    rows.push(stop);
    routes.set(stop.sheet_id, rows);
  }
  const totalStops = current?.stops.length ?? 0;
  const deliveredCount = current?.stops.filter(({sheet_id,row_key}) =>
    deliveries.get(JSON.stringify([sheet_id,row_key]))?.outcome === "delivered").length ?? 0;
  useEffect(() => {
    function refresh() {
      if (!document.hidden) setRevision((value) => value + 1);
    }
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("eva_route_notices", { c: companyId }).abortSignal(controller.signal).then(({data,error}) => {
      if (controller.signal.aborted) return;
      setNoticeError(Boolean(error));
      if (!error) setNotices(data ?? []);
    });
    return () => controller.abort();
  }, [companyId, revision]);

  useEffect(() => {
    if (future) return;
    const controller = new AbortController();
    void supabase!.rpc("eva_driver_activity", { c: companyId, d: day })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (!controller.signal.aborted) setActivity({ day, rows: data ?? [], error: error?.message });
      });
    return () => controller.abort();
  }, [companyId, day, revision, future]);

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
    void supabase!.rpc("driver_route_dates", { target_company: companyId, first_day: first, last_day: last })
      .abortSignal(controller.signal).then(({data,error}) => {
        if (!controller.signal.aborted) setRouteDates({ first, days: (data ?? []).map(({route_day}: {route_day: string}) => route_day), error: error?.message });
      });
    return () => controller.abort();
  }, [companyId, first, last, revision]);

  function changeDay(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.slice(0, 4) < "0002") return;
    setEditing(undefined); setCustomer(undefined); setDay(value);
  }

  const unread = notices.filter((notice) => !notice.read_at).length;
  return <section className={routeStyles.workspace}>
    <div className={routeStyles.heading}>
      <h2><Icon name="truck" /> {t("Mi ruta", "My route")}</h2>
      <CompactDateNavigation day={day} onChange={changeDay} onStep={(direction)=>changeDay(shiftDay(day,direction))}
        dateTrigger={<button type="button" className="secondary" aria-haspopup="dialog" aria-expanded={calendarOpen}
          aria-label={t("Elegir fecha de ruta", "Choose route date")} onClick={() => setCalendarOpen(true)}>
          <Icon name="calendar" />{new Intl.DateTimeFormat(locale,{day:"numeric",month:"short",timeZone:"UTC"}).format(new Date(day + "T00:00:00Z"))}
        </button>}/>
      <button type="button" className={`secondary eva-notification-bell ${routeStyles.noticeBell}`}
        aria-haspopup="dialog" aria-label={t("Avisos de rutas", "Route notices") + (unread ? ` · ${unread}` : "")}
        onClick={() => setNoticesOpen(true)}><Icon name="bell" />{!!unread && <span>{unread}</span>}</button>
    </div>
    {calendarOpen && <DeliveryDialog title={t("Calendario de rutas", "Route calendar")} onClose={() => setCalendarOpen(false)} compact>
      <div className={routeStyles.calendar}>
    <div className={routeStyles.controls}>
      <input type="date" aria-label={t("Fecha de ruta", "Route date")} lang={locale} value={day} onChange={(event) => changeDay(event.target.value)} />
      {[[-1, t("Ayer", "Yesterday")], [0, t("Hoy", "Today")], [1, t("Mañana", "Tomorrow")]].map(([offset, label]) =>
        <InternalTab key={offset} active={day === shiftDay(currentDay, Number(offset))}
          onClick={() => { changeDay(shiftDay(currentDay, Number(offset))); setCalendarOpen(false); }}>{label}</InternalTab>)}
      <button type="button" className="secondary" aria-label={t("Actualizar rutas", "Refresh routes")}
        onClick={() => setRevision((value) => value + 1)}><Icon name="refresh" /></button>
    </div>
    <div className={routeStyles.controls}>
      <button className="secondary" type="button" onClick={() => changeDay(monthStart(day, -1))}>{t("Mes anterior", "Previous month")}</button>
      <button className="secondary" type="button" onClick={() => changeDay(shiftDay(day, -7))}>{t("Semana anterior", "Previous week")}</button>
      <strong>{monthLabel.format(new Date(day + "T00:00:00Z"))}</strong>
      <button className="secondary" type="button" onClick={() => changeDay(shiftDay(day, 7))}>{t("Semana siguiente", "Next week")}</button>
      <button className="secondary" type="button" onClick={() => changeDay(monthStart(day, 1))}>{t("Mes siguiente", "Next month")}</button>
    </div>
    <nav className={routeStyles.week} aria-label={t("Calendario de rutas", "Route calendar")}>
      {days.slice(0, 7).map((value) => <small key={value}>{weekdayLabel.format(new Date(value + "T00:00:00Z"))}</small>)}
      {days.map((value) => {
        const date = new Date(value + "T00:00:00Z");
        const hasRoute = visibleDates?.days.includes(value) ?? false;
        return <InternalTab key={value} active={day === value} data-outside={!value.startsWith(day.slice(0, 7))}
          data-route={hasRoute} aria-label={dayLabel.format(date) + (hasRoute ? t(", con ruta", ", route assigned") : "")}
          onClick={() => { changeDay(value); setCalendarOpen(false); }}><strong>{date.getUTCDate()}</strong></InternalTab>;
      })}
    </nav>
    {visibleDates?.error && <p role="status">{t("No se pudieron marcar los días con rutas.", "Route dates could not be marked.")}</p>}
    </div></DeliveryDialog>}
    {noticesOpen && <DeliveryDialog title={t("Avisos de rutas", "Route notices")} onClose={() => setNoticesOpen(false)} compact>
      {noticeError && <p role="status">{t("No se pudieron cargar los avisos.", "Route notices could not be loaded.")}</p>}
      {!noticeError && !notices.length && <p>{t("No hay avisos de ruta.", "No route notices.")}</p>}
      <ul className={routeStyles.noticeList}>{notices.map((notice) => <li key={notice.id}>
        <button type="button" className="secondary" data-tone={notice.event==="cancelled" ? "error" : notice.event==="assigned" ? "success" : "info"}
          data-unread={!notice.read_at} onClick={async () => {
        if (notice.event === "cancelled" || notice.event === "reassigned") setCancelled(notice);
        else changeDay(notice.day);
        setNoticesOpen(false);
        if (notice.read_at) return;
        const { error } = await supabase!.rpc("eva_read_route_notice", { c: companyId, notice_id: notice.id });
        if (error) setNoticeError(true);
        else setNotices((previous) => previous.map((item) => item.id === notice.id ? { ...item, read_at: new Date().toISOString() } : item));
      }}>
        <Icon name={notice.event==="cancelled" ? "alert" : "route"} /><span>{notice.event === "assigned" ? t("Asignada", "Assigned") : notice.event === "cancelled" ? t("Cancelada", "Cancelled")
          : notice.event === "reassigned" ? t("Reasignada", "Reassigned") : t("Actualizada", "Updated")} · {notice.route}</span>
        <small>{dayLabel.format(new Date(notice.day + "T00:00:00Z"))}
          {!["cancelled","reassigned"].includes(notice.event) && <> · {notice.stops} {t("paradas", "stops")}</>}</small>
      </button></li>)}</ul>
    </DeliveryDialog>}
    {cancelled && <DeliveryDialog title={cancelled.event === "cancelled" ? t("Ruta cancelada", "Route cancelled") : t("Ruta reasignada", "Route reassigned")}
      onClose={() => setCancelled(undefined)} compact>
      <p>{dayLabel.format(new Date(cancelled.day + "T00:00:00Z"))}</p>
      {cancelled.created_at && <p className="muted">{new Date(cancelled.created_at).toLocaleString(locale,{timeZone:"America/New_York"})}</p>}
    </DeliveryDialog>}
    {future && <p role="status">{t("Ruta futura. Podrás registrar actividad desde la fecha de la ruta.", "Future route. Activity opens on the route date.")}</p>}
    {!current ? <p role="status">Cargando ruta…</p> : current.error ? <p role="alert">{current.error}</p>
      : !routes.size && <div className={routeStyles.empty}>
        <Icon name="route" /> <span>{link === null ? "Conductor sin vincular en Equipo." : "Sin rutas para este día."}</span>
        {previousRoute && <button type="button" className="secondary" onClick={() => changeDay(previousRoute)}>Ver ruta anterior</button>}
      </div>}
    {!future && totalStops > 0 && recorded && !recorded.error && <section className={routeStyles.progress}>
      <strong>{t("Entregadas", "Delivered")} · {deliveredCount}/{totalStops}</strong>
      <progress aria-label={t("Progreso de entregas", "Delivery progress")} value={deliveredCount} max={totalStops} />
    </section>}
    {activity?.day === day && activity.error && <p role="alert">No se pudo consultar la actividad de la ruta.</p>}
    {[...routes].map(([sheet, stops]) => {
      const nextStop = day === currentDay && recorded && !recorded.error
        ? stops.findIndex(({row_key}) => !deliveries.get(JSON.stringify([sheet,row_key]))?.outcome) : -1;
      const cards = stops.map((stop,index) => {
            const entry = stop.customer_id && stop.fields ? { internal_id: stop.customer_id, fields: stop.fields } : null;
            const name = entry ? customerName(entry) : stop.customer;
            const rawAddress = String(stop.fields?.["Shipping Address"] ?? stop.fields?.["Billing Address"] ?? "").trim();
            const address = rawAddress.toLowerCase().startsWith(name.toLowerCase()) ?
              rawAddress.slice(name.length).replace(/^[,\s]+/,"") : rawAddress;
            const stopKey = JSON.stringify([sheet,stop.row_key]);
            const delivery = deliveries.get(stopKey);
            const event = latestActivity.get(stopKey);
            const operation = operationalStatus.get(stopKey);
            const state = delivery?.outcome ?? (event?.kind === "issue" ? "issue" : operation ?? "pending");
            const status = outcomes[delivery?.outcome as keyof typeof outcomes] ??
              (operation === "rescheduled" ? activityLabels[operation] : t("Pendiente", "Pending"));
            return <article className={routeStyles.stop} key={stop.row_key} data-state={state} data-next={index === nextStop}>
              <div className={routeStyles.stopInfo}>
                {index === nextStop && <small className={routeStyles.nextLabel}>Próxima parada</small>}
                <h4 title={name}><span className={routeStyles.marker} aria-hidden="true" />{index + 1}. {name}</h4>
                <p>{stop.invoice} · {status}</p>
                <p title={address}><Icon name="mapPin" />{address || "Dirección sin registrar"}</p>
                {event && <small>{activityLabels[event.kind] ?? event.kind} · {new Date(event.recorded_at).toLocaleString("es-US")}</small>}
              </div>
              <div className={routeStyles.actions} role="group" aria-label={t("Acciones de parada", "Stop actions")}>
                {address ? <a aria-label={t("Navegar a", "Navigate to") + " " + name}
                  href={navigationUrl(address)} target="_blank" rel="noreferrer"><Icon name="mapPin" /></a>
                  : <button type="button" className="secondary" disabled aria-label={t("Dirección sin registrar", "No address registered")}><Icon name="mapPin" /></button>}
                <button type="button" className="secondary" aria-label={t("Ficha del cliente", "Customer card") + " · " + name}
                  onClick={() => setCustomer(stop)}><Icon name="store" /></button>
                <button type="button" className="secondary" data-register disabled={future}
                  aria-label={(delivery?.outcome ? t("Editar entrega de", "Edit delivery for") : t("Registrar entrega de", "Record delivery for")) + " " + name}
                  onClick={() => setEditing(stop)}><Icon name="delivery" /></button>
              </div>
            </article>;
          });
      const groups: { indexes: number[]; key: string; completed: boolean }[] = [];
      stops.forEach((stop,index) => {
        const complete = deliveries.get(JSON.stringify([sheet,stop.row_key]))?.outcome === "delivered";
        const address = stop.fields?.["Shipping Address"] ?? stop.fields?.["Billing Address"];
        const groupKey = stop.customer_id && address ? JSON.stringify([stop.customer_id,address]) : stop.row_key;
        const prior = groups.at(-1);
        if (prior?.key === groupKey && prior.completed === complete) prior.indexes.push(index);
        else groups.push({ indexes: [index], key: groupKey, completed: complete });
      });
      function renderStops(complete: boolean) {
        return groups.filter((group) => group.completed === complete).map(({indexes}) => indexes.length === 1 ? cards[indexes[0]]
          : <details className={routeStyles.completed} key={stops[indexes[0]].row_key} open={indexes.includes(nextStop) || undefined}>
            <summary>{stops[indexes[0]].customer} · {indexes.length} {t("documentos", "documents")}</summary>
            <div className={routeStyles.stops}>{indexes.map((index) => cards[index])}</div>
          </details>);
      }
      const completed = renderStops(true);
      const pending = renderStops(false);
      return <section key={sheet} className={routeStyles.group}>
        <h3><Icon name="route" /> {stops[0].route || t("Hoja de ruta", "Route sheet")} <small>{stops.length}</small></h3>
        <div className={routeStyles.stops}>{pending}</div>
        {completed.length > 0 && <details className={routeStyles.completed}>
          <summary>{t("Entregas completadas", "Completed deliveries")} · {groups.filter((group) => group.completed).reduce((count, group) => count + group.indexes.length,0)}</summary>
          <div className={routeStyles.stops}>{completed}</div>
        </details>}
      </section>;
    })}
    {!future && editing && <DeliveryEditor key={JSON.stringify([day,editing.sheet_id,editing.row_key])} companyId={companyId} day={day} stop={editing}
      onClose={() => setEditing(undefined)} onSave={() => { setEditing(undefined); setRevision((value) => value + 1); }} />}
    {customer && <DriverStopCard companyId={companyId} day={day} stop={customer} defaultNANP={account === "5616726"} onClose={() => setCustomer(undefined)} />}
  </section>;

}

type Delivery = Stop & { receipt_name: string | null; delivery_day: string };

function useDeliveries(companyId: string, day: string, sheet: string | null, revision = 0, logistics = false, enabled = true) {
  const [result, setResult] = useState<{ day: string; sheet: string | null; rows: Delivery[]; error?: string }>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const request = logistics ? supabase!.rpc("eva_logistics_stops", { c: companyId, d: day, s: sheet })
      : supabase!.rpc("eva_delivery_detail", { target_company: companyId, target_day: day, target_sheet: sheet });
    void request
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (!controller.signal.aborted) setResult({ day, sheet, rows: data ?? [], error: error?.message });
      });
    return () => controller.abort();
  }, [companyId, day, sheet, revision, logistics, enabled]);
  return enabled && result?.day === day && result.sheet === sheet ? result : undefined;
}

function DeliveryDialog({ title, onClose, busy = false, children, compact = false }: {
  title: string; onClose: () => void; busy?: boolean; children: ReactNode; compact?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return <dialog ref={ref} className={compact ? "eva-profile-dialog" : "customer-dialog"} aria-label={title} onClose={onClose}
    onCancel={(event) => { if (busy) event.preventDefault(); }}
    style={compact ? undefined : { width: "min(60rem, calc(100% - 2rem))", maxHeight: "90dvh" }}>
    <header className={compact ? undefined : styles.toolbar}><h2>{title}</h2>
      <button type="button" className={compact ? "secondary eva-dialog-close" : "secondary"} disabled={busy} onClick={onClose} aria-label="Cerrar"><Icon name="close" /></button>
    </header>
    {children}
  </dialog>;
}

function navigationUrl(address: string) {
  return "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(address);
}

function phoneNumber(value: string, defaultNANP: boolean, internationalOnly = false) {
  const plain = value.trim().replace(/\s*(?:ext\.?|x|#)\s*\d+$/i, "");
  if (!/^(?:\+|00)?[\d\s().-]+$/.test(plain)) return null;
  const digits = plain.replace(/\D/g, "");
  if (plain.startsWith("+") && /^[1-9]\d{7,14}$/.test(digits)) return "+" + digits;
  if (plain.startsWith("00") && /^00[1-9]\d{7,14}$/.test(digits)) return "+" + digits.slice(2);
  if (defaultNANP && /^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return "+1" + digits;
  if (defaultNANP && /^1[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return "+" + digits;
  return !internationalOnly && /^\d{7,15}$/.test(digits) && !plain.startsWith("+") && !plain.startsWith("00") ? digits : null;
}

type StopCard = {
  customer: string; address: string | null; phone: string | null; terms: string | null; discount: number | null;
  business_hours: string | null; delivery_hours: string | null; account_balance: number | null; overdue_balance?: number | null; account_balance_at: string | null;
  seller: string | null; seller_phone: string | null; seller_alternate_phone: string | null;
  route_net: number | null;
  territory?: string | null; location?: string | null; customer_comment?: string | null;
  notes?: { id: string; body: string; origin: string; created_at: string }[];
  financial?: { kind: "invoices" | "credits"; documents: { id?: string; number: string; cents: number; memo?: string }[] }[];
  documents: { number: string; type: string; date: string | null; original: number | null; available: number | null; status: string | null; memo?: string | null }[];
};

function DriverStopCard({ companyId, day, stop, defaultNANP, onClose }: {
  companyId: string; day: string; stop: RouteStop; defaultNANP: boolean; onClose: () => void;
}) {
  const t = usePortalText();
  const [result, setResult] = useState<{ data: StopCard | null }>();
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("eva_driver_stop_card", { c: companyId, d: day, s: stop.sheet_id, r: stop.row_key })
      .abortSignal(controller.signal).then(({data,error}) => {
        if (!controller.signal.aborted) setResult({data:error ? null : data});
      });
    return () => controller.abort();
  }, [companyId,day,stop]);
  const card = result?.data;
  const cod = /^(COD(?:HOT)?|CASHONDELIVERY)$/.test(card?.terms?.toUpperCase().replace(/[^A-Z0-9]/g,"") ?? "");
  const storePhone = card?.phone ? phoneNumber(card.phone, defaultNANP) : null;
  const value = (amount: number | null | undefined) => amount == null ? "—" : money.format(amount);
  return <DeliveryDialog title={card?.customer || stop.customer || t("Ficha del cliente","Customer card")} onClose={onClose} compact>
    {!result ? <p role="status">{t("Consultando parada…","Loading stop…")}</p> : !card ? <p role="alert">{t("Parada no disponible.","Stop unavailable.")}</p> :
      <div className={routeStyles.customerCard}>
        <section>
          <h3><CustomerCue icon="wallet" tone={cod ? "success" : "neutral"}>{t("Términos de pago","Payment terms")}</CustomerCue></h3>
          {cod ? <span className="eva-tone eva-status-tag" data-tone="success">{t("Cobrar al momento de la entrega","Collect on delivery")}</span>
            : <p>{card.terms || t("Sin registrar","Not recorded")}</p>}
        </section>
        <section className={routeStyles.stopFinances} aria-label={t("Resumen financiero", "Financial summary")}>
          <div data-card-tone="balance">
            <small><CustomerCue icon="wallet" tone="information">{t("Balance general", "Account balance")}</CustomerCue></small><strong>{value(card.account_balance)}</strong>
            {card.overdue_balance != null && card.overdue_balance !== card.account_balance &&
              <small><CustomerCue icon="alert" tone="warning">{t("Vencido", "Overdue")} · {value(card.overdue_balance)}</CustomerCue></small>}
          </div>
          {(["invoices", "credits"] as const).map((kind) => {
            const snapshot = card.financial?.find((entry) => entry.kind === kind);
            const docs = snapshot?.documents ?? [];
            const label = kind === "invoices" ? t("Facturas abiertas", "Open invoices") : t("Créditos disponibles", "Available credits");
            const total = snapshot ? value(Math.abs(docs.reduce((sum, document) => sum + document.cents, 0)) / 100) : "—";
            return <details key={kind} data-card-tone={kind === "invoices" ? "invoice" : "credit"}>
              <CustomerSummary icon={kind === "invoices" ? "invoice" : "credit"}
                tone={kind === "invoices" ? "information" : "credit"} amount={total}>{label}{snapshot && ` · ${docs.length}`}</CustomerSummary>
              {docs.length ? <ul className={routeStyles.documentList}>{docs.map((document) => <li key={document.id || document.number}>
                <strong>{document.number} · {value(Math.abs(document.cents) / 100)}</strong>
                {document.memo && <small className={routeStyles.stopMemo}>{t("Memo del documento", "Document memo")} · {document.memo}</small>}
              </li>)}</ul> : <small>{snapshot ? t("Sin documentos abiertos.", "No open documents.") : t("Sin cobertura confirmada.", "Coverage unavailable.")}</small>}
            </details>;
          })}
        </section>
        <section data-card-tone="discount"><h3><CustomerCue icon="tag">{t("Descuento autorizado","Authorized discount")}</CustomerCue></h3>
          <strong>{card.discount == null ? t("Sin registrar", "Not set") : `${card.discount} %`}</strong></section>
        {(card.customer_comment || Boolean(card.notes?.length)) && <section data-card-tone="instructions">
          <h3><CustomerCue icon="message" tone="warning">{t("Comentarios e instrucciones", "Comments and instructions")}</CustomerCue></h3>
          {card.customer_comment && <><small>NetSuite</small><p className={routeStyles.stopMemo}>{card.customer_comment}</p></>}
          {card.notes?.map((note) => <div key={note.id}><small>{note.origin === "workbook" ? t("Importación", "Import") : "EVA"} ·
            {" "}{new Date(note.created_at).toLocaleDateString(t("es-US","en-US"))}</small><p className={routeStyles.stopMemo}>{note.body}</p></div>)}
        </section>}
        <section>
          <h3><CustomerCue icon="folder">{t("Documentos de esta entrega","Delivery documents")}</CustomerCue></h3>
          {card.documents?.length ? <ul className={routeStyles.documentList}>{card.documents.map((item,index) => {
            const credit = item.type === "CREDIT";
            const remaining = credit ? t("Crédito disponible", "Available credit") : t("Saldo pendiente", "Remaining balance");
            return <li key={index} data-card-tone={credit ? "credit" : "invoice"}>
              <strong><Icon name={credit ? "credit" : "invoice"} /> {item.number} · {credit ? t("Crédito","Credit") : t("Factura","Invoice")}</strong>
              <small>{[item.date,item.status].filter(Boolean).join(" · ")}</small>
              <span>{item.original != null && item.available != null && item.original !== item.available
                ? <>{t("Original","Original")} {value(item.original)} · {remaining} {value(item.available)}</>
                : <>{item.available != null ? remaining : t("Importe original","Original amount")} {value(item.available ?? item.original)}</>}</span>
              {item.memo && <small className={routeStyles.stopMemo}>{t("Memo del documento","Document memo")} · {item.memo}</small>}
            </li>;
          })}</ul> : <p>{t("Sin documentos verificados.","No verified documents.")}</p>}
          <p><strong>{t("Importe neto de la hoja","Net route-sheet amount")} · {value(card.route_net)}</strong></p>
        </section>
        <details><CustomerSummary icon="mapPin">{t("Dirección y datos de la tienda", "Address and store details")}</CustomerSummary>
          <dl className="eva-document-fields">
            <div><dt>{t("Dirección","Address")}</dt><dd>{card.address || "—"}
              {card.address && <a className={routeStyles.call} href={navigationUrl(card.address)} target="_blank" rel="noreferrer">
                <Icon name="mapPin" /> {t("Navegar","Navigate")}</a>}</dd></div>
            <div><dt>{t("Teléfono de la tienda","Store phone")}</dt><dd>{storePhone ? <a className={routeStyles.call} href={"tel:"+storePhone}>
              <Icon name="phone" /> {card.phone}</a> : "—"}</dd></div>
            <div><dt><CustomerCue icon="clock">{t("Horario de atención","Business hours")}</CustomerCue></dt><dd>{card.business_hours || "—"}</dd></div>
            <div><dt><CustomerCue icon="truck">{t("Horario de entrega","Delivery hours")}</CustomerCue></dt><dd>{card.delivery_hours || "—"}</dd></div>
            <div><dt>{t("Territorio","Territory")}</dt><dd>{card.territory || "—"}</dd></div>
            <div><dt>{t("Locación","Location")}</dt><dd>{card.location || "—"}</dd></div>
          </dl>
        </details>
        <section data-card-tone="seller">
          <h3><CustomerCue icon="people">{t("Vendedor asignado","Assigned sales rep")}</CustomerCue></h3>
          <p>{card.seller || "—"}</p>
          {[...new Set([card.seller_phone,card.seller_alternate_phone])].filter((phone):phone is string=>Boolean(phone)).map((phone)=>{
            const international=phoneNumber(phone,defaultNANP,true);
            const dial=international??phoneNumber(phone,defaultNANP);
            return <div className={routeStyles.repContacts} key={phone}>
              {dial ? <a className={routeStyles.call} href={"tel:"+dial} aria-label={t("Llamar al vendedor","Call sales rep")+" "+phone}>
                <Icon name="phone" />{phone}</a> : <span>{phone}</span>}
              {international && <a className={routeStyles.call} href={"https://wa.me/"+international.slice(1)} target="_blank" rel="noreferrer"
                aria-label={"WhatsApp · "+phone}><Icon name="message" />WhatsApp</a>}
            </div>;
          })}
          {!card.seller_phone && !card.seller_alternate_phone && <p className="muted">{t("Sin teléfono comercial registrado.","No sales phone on file.")}</p>}
        </section>
      </div>}
  </DeliveryDialog>;
}

function DriverEventForm({ companyId, day, stop, onSave, pending, onPending }: {
  companyId: string; day: string; stop: RouteStop; onSave: () => void; pending: boolean; onPending: (pending: boolean) => void;
}) {
  const [action, setAction] = useState("");
  const [notes, setNotes] = useState("");
  const [due, setDue] = useState("");
  const [error, setError] = useState("");
  const needsDue = action === "promise" || action === "rescheduled";
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!action || pending) return;
    onPending(true);
    setError("");
    try {
      const { error } = await submitEvent(supabase!, "eva_driver_event", {
        c: companyId, d: day, s: stop.sheet_id, r: stop.row_key, action, notes,
        due: needsDue ? new Date(due).toISOString() : null,
      });
      if (error) throw new Error(error.message);
      onSave();
    } catch (failure) {
      setError(message(failure));
    } finally {
      onPending(false);
    }
  }
  return <form className={routeStyles.eventForm} onSubmit={save}>
      <label>Actividad<select required value={action} onChange={(event) => setAction(event.target.value)}>
        <option value="">Seleccionar</option>
        {Object.entries(activityLabels).filter(([key]) => !["delivery","delivery_corrected","en_route"].includes(key)).map(([key, label]) =>
          <option key={key} value={key}>{label}</option>)}
      </select></label>
      {needsDue && <label>Fecha y hora local del dispositivo
        <input type="datetime-local" required value={due} onChange={(event) => setDue(event.target.value)} />
      </label>}
      <label>{action === "message" ? "Mensaje" : "Observaciones"}<textarea value={notes} maxLength={2000} required={["issue","return","message","rejected"].includes(action)}
        onChange={(event) => setNotes(event.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={pending || !action}>{pending ? "Guardando…" : action === "message" ? "Enviar mensaje" : "Registrar actividad"}</button>
    </form>;
}

type DispatchData = {
  routes: { id: string; label: string | null; driver_id: string | null; vehicle?: string | null; stops: number;
    recorded: number; delivered: number; partial: number; failed: number }[];
  drivers: { user_id: string; label: string }[];
};

export function DispatchRoutes({ companyId, selectedDay, onAssigned }: {
  companyId: string; selectedDay?: string; onAssigned?: () => void;
}) {
  const [localDay, setDay] = useState(today);
  const day = selectedDay ?? localDay;
  const [result, setResult] = useState<{ day: string; data: DispatchData | null; error?: string }>();
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const t = usePortalText();
  const { entries } = useRouteCatalog(companyId);
  const unlocatedVehicles = entries.filter(({kind, territory}) => kind === "vehicle" && !territory?.trim());
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("eva_dispatch_candidates", { c: companyId, d: day })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (!controller.signal.aborted) setResult({ day, data, error: error?.message });
      });
    return () => controller.abort();
  }, [companyId, day, revision]);
  async function assign(event: FormEvent<HTMLFormElement>, sheet: string) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const updatingVehicle = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("name") === "saveVehicle";
    const driver = fields.get("driver");
    const vehicle = fields.get("vehicle");
    if (busy || (updatingVehicle ? !vehicle : !driver)) return;
    setBusy(true);
    setStatus("");
    setFailure("");
    try {
      const { error } = updatingVehicle
        ? await supabase!.rpc("eva_dispatch_set_unlocated_vehicle", { c: companyId, d: day, s: sheet, vehicle })
        : await submitEvent(supabase!, "eva_dispatch_assign", { c: companyId, d: day, s: sheet, driver });
      if (error) throw new Error(error.message);
      setStatus("Asignación registrada.");
      if (updatingVehicle) setStatus(t("Vehículo guardado.", "Vehicle saved."));
      setRevision((value) => value + 1);
      onAssigned?.();
    } catch (error) {
      setFailure(message(error));
    } finally {
      setBusy(false);
    }
  }
  const current = result?.day === day ? result : undefined;
  return <section className="card" aria-label="Despachos">
    <h2><Icon name="truck" /> Despachos</h2>
    {!selectedDay && <label>Fecha de ruta <input type="date" value={day} disabled={busy} onChange={(event) => {
      if (event.target.value) setDay(event.target.value);
      setStatus(""); setFailure("");
    }} /></label>}
    <button type="button" className="secondary" disabled={busy} onClick={() => setRevision((value) => value + 1)}>Actualizar progreso</button>
    {!current ? <p role="status">Cargando rutas…</p> : current.error ? <p role="alert">{current.error}</p> :
      !current.data ? <p role="status">Sin permiso para publicar rutas.</p> :
        !current.data.routes.length && <p role="status">No hay hojas de ruta autorizadas para esta fecha.</p>}
    {current?.data?.routes.map((route) => <form key={`${day}:${route.id}:${route.driver_id}:${route.vehicle}`}
      className={routeStyles.dispatchRow} onSubmit={(event) => void assign(event, route.id)}>
      <strong>{route.label || route.id} · {route.stops} documentos</strong>
      <span>{route.recorded}/{route.stops} registradas · {route.delivered} entregadas · {route.partial} parciales · {route.failed} no entregadas</span>
      <select name="driver" aria-label="Conductor" required defaultValue={route.driver_id ?? ""} disabled={busy}>
        <option value="">Seleccionar conductor</option>
        {current.data?.drivers.map((driver) => <option key={driver.user_id} value={driver.user_id}>{driver.label}</option>)}
      </select>
      <button type="submit" disabled={busy || !route.stops || !current.data?.drivers.length}>
        {route.driver_id ? "Reasignar ruta" : "Publicar ruta"}
      </button>
      {unlocatedVehicles.length > 0 && <>
        <select name="vehicle" aria-label={t("Vehículo sin locación", "Vehicle without location")}
          defaultValue={unlocatedVehicles.some(({label}) => label === route.vehicle) ? route.vehicle ?? "" : ""} disabled={busy}>
          <option value="">{route.vehicle || t("Seleccionar vehículo", "Select vehicle")}</option>
          {unlocatedVehicles.map(({label, display_name}) => <option key={label} value={label}>{display_name}</option>)}
        </select>
        <button type="submit" name="saveVehicle" formNoValidate className="secondary" disabled={busy}>
          {t("Guardar vehículo", "Save vehicle")}
        </button>
      </>}
    </form>)}
    {status && <p role="status">{status}</p>}
    {failure && <p role="alert">{failure}</p>}
  </section>;
}

async function deliveryEvidence(file: File): Promise<{ blob: Blob; name: string }> {
  const limit = 1_048_576;
  if (["application/pdf", "image/jpeg", "image/png"].includes(file.type) && file.size <= limit) return { blob: file, name: file.name };
  if (!file.type.startsWith("image/") || file.size > 25 * limit) throw new Error("Adjunta un PDF de hasta 1 MB o una fotografía de hasta 25 MB.");
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const ratio = Math.min(1, 1600 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * ratio));
    canvas.height = Math.max(1, Math.round(image.height * ratio));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("No se pudo preparar la fotografía.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [.8, .65, .5, .35]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob && blob.size <= limit) return { blob, name: "foto-entrega.jpg" };
    }
    throw new Error("No se pudo reducir la fotografía a 1 MB.");
  } finally { image.close(); }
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
  const [mode, setMode] = useState<"delivery" | "activities">("delivery");
  const payment = paymentChoice ?? existing?.payment ?? "unpaid";
  const paid = !["pending","unpaid"].includes(payment);
  const correction = Boolean(existing?.outcome);
  const requiresCollections = correction && (paid || Number(existing?.amount ?? 0) > 0);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError(""); setBusy(true);
    try {
      if (correction) {
        const {error} = await submitEvent(supabase!, "eva_correct_delivery", {
          c: companyId, d: day, s: stop.sheet_id, r: stop.row_key, new_outcome: fields.get("outcome"),
          new_notes: fields.get("notes"), reason: fields.get("reason"),
        });
        if (error) throw new Error(error.message);
        onSave();
        return;
      }
      const uploads = [fields.get("camera"), fields.get("receipt")].filter((file): file is File => file instanceof File && file.size > 0);
      if (uploads.length > 1) throw new Error("Selecciona una sola evidencia para esta entrega.");
      const attachment = uploads[0] ? await deliveryEvidence(uploads[0]) : undefined;
      let content: string | null = null;
      if (attachment) {
        const bytes = new Uint8Array(await attachment.blob.arrayBuffer());
        let binary = "";
        for (let start = 0; start < bytes.length; start += 8192) binary += String.fromCharCode(...bytes.subarray(start,start+8192));
        content = btoa(binary);
      }
      const { data, error } = await submitEvent(supabase!, "eva_record_driver_delivery_once", {
        target_company: companyId, target_day: day, target_sheet: stop.sheet_id, target_row: stop.row_key,
        outcome: fields.get("outcome"), payment, amount: paid ? Number(fields.get("amount")) : null,
        notes: fields.get("notes"), notify_seller: true, notify_collections: true,
        attachment: content, attachment_type: attachment?.blob.type ?? null, attachment_name: attachment?.name ?? null,
      });
      if (error) throw new Error(error.message);
      setNotice(data ? `Entrega guardada. Aviso enviado a ${data} destinatario(s).` : "Entrega guardada. Sin destinatarios disponibles para el aviso.");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  return <DeliveryDialog title={`${stop.invoice} · ${stop.customer}`} onClose={notice ? onSave : onClose} busy={busy} compact>
    {notice ? <><p role="status">{notice}</p><button type="button" onClick={onSave}>Listo</button></> : <>
      <div className={routeStyles.controls}>
        <InternalTab active={mode==="delivery"} disabled={busy} onClick={() => setMode("delivery")}><Icon name="delivery" /> Entrega y cobro</InternalTab>
        <InternalTab active={mode==="activities"} disabled={busy} onClick={() => setMode("activities")}><Icon name="calendar" /> Otras actividades</InternalTab>
      </div>
      {mode==="activities" ? <DriverEventForm companyId={companyId} day={day} stop={stop} onSave={onSave} pending={busy} onPending={setBusy} /> :
        !result ? <p role="status">Cargando entrega…</p> : result.error ? <p role="alert">{result.error}</p> :
        requiresCollections ? <p role="status">Esta entrega tiene un cobro. Solicita a Cobranzas una corrección autorizada.</p> :
        <form className={styles.board} onSubmit={save}>
          <label>Estado<select required name="outcome" defaultValue={existing?.outcome ?? ""}>
            <option value="">Seleccionar estado</option>
            {Object.entries(outcomes).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          {correction && <label>Motivo de la corrección<textarea name="reason" required minLength={3} maxLength={500} /></label>}
          {!correction && <><label>Pago<select value={payment} onChange={(event) => choosePayment(event.target.value)}>
            {Object.entries(payments).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          {paid && <>
            <label>Monto pagado<input name="amount" type="number" inputMode="decimal" min=".01" max="9999999999.99" step=".01" defaultValue={existing?.amount ?? ""} required /></label>
          </>}
          <label>Tomar foto<input type="file" name="camera" accept="image/*" capture="environment" /></label>
          <label>Adjuntar archivo<input type="file" name="receipt" accept="image/*,application/pdf" /></label></>}
          {existing?.receipt_name && <small>Adjunto actual: {existing.receipt_name}</small>}
          <label>Comentarios<textarea name="notes" maxLength={2000} defaultValue={existing?.notes ?? ""} /></label>
          <button disabled={busy}><Icon name="save" /> {correction ? "Guardar corrección" : "Guardar entrega"}</button>
        </form>}
      {error && <p role="alert">{error}</p>}
    </>}
  </DeliveryDialog>;
}

export function DeliveryTable({ companyId, day, sheet = null, logistics = false }: { companyId: string; day: string; sheet?: string | null; logistics?: boolean }) {
  const result = useDeliveries(companyId, day, sheet, 0, logistics);
  const [error, setError] = useState("");
  async function download(row: Delivery) {
    setError("");
    const request = logistics ? supabase!.rpc("eva_logistics_receipt", { c: companyId, d: day, s: row.sheet_id, row_id: row.row_key })
      : supabase!.rpc("eva_delivery_receipt", {
      target_company: companyId,target_day: day,target_sheet: row.sheet_id,target_row: row.row_key,
    });
    const { data, error } = await request.maybeSingle<{ content: string; mime: string; name: string }>();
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

export function SellerDeliveries({ companyId, account }: { companyId: string; account?: string | null }) {
  const t = usePortalText();
  const [day,setDay] = useState(today);
  const [result,setResult] = useState<{day:string;error?:string;rows: {
    customer:string;document:string;route:string;driver:string|null;vehicle:string|null;outcome:string|null;
    payment:string|null;amount:number|null;last_activity:string|null;event:string|null;notes:string|null;promise_due:string|null;
    next_stop:boolean;portfolio_completed:number;portfolio_stops:number;
    related_documents:{number:string;type:string}[]|null;
  }[]}>();
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      if (document.hidden) return;
      const {data,error} = await supabase!.rpc("eva_seller_delivery_progress",{c:companyId,d:day}).abortSignal(controller.signal);
      if (!controller.signal.aborted) setResult({ day,rows:data??[],error:error?.message });
    }
    void load();
    const timer=window.setInterval(load,30_000);
    document.addEventListener("visibilitychange",load);
    return () => {controller.abort();window.clearInterval(timer);document.removeEventListener("visibilitychange",load);};
  },[companyId,day]);
  const current=result?.day===day?result:undefined;
  const [customer, setCustomer] = useState<Customer>();
  const [customerError, setCustomerError] = useState(false);
  const groups = new Map<string, NonNullable<typeof current>["rows"]>();
  for (const row of current?.rows ?? []) {
    const key = JSON.stringify([row.route,row.driver,row.vehicle]);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key,[row]);
  }
  async function openCustomer(label: string) {
    setCustomerError(false);
    const {data,error} = await supabase!.rpc("filtered_customer_catalog",{
      target_company:companyId,query_text:label,page_number:0,shared_catalog:false,
      filter_location:null,filter_route:null,filter_seller:null,filter_terms:null,
    });
    const matches = ((data ?? []) as Customer[]).filter((row) => customerName(row).trim().toLocaleLowerCase() === label.trim().toLocaleLowerCase());
    if (!error && matches.length === 1) setCustomer(matches[0]);
    else setCustomerError(true);
  }
  return <section className="card">
    <div className={styles.toolbar}>
      <h2><Icon name="truck" /> {t("Entregas de mis clientes","Customer deliveries")}</h2>
      <CompactDateNavigation day={day} onChange={setDay} onStep={(direction)=>setDay(shiftDay(day,direction))}/>
    </div>
    {!current ? <p role="status">{t("Consultando entregas…","Loading deliveries…")}</p> : current.error ?
      <p role="alert">{t("No se pudieron consultar las entregas.","Could not load deliveries.")}</p> : !current.rows.length ? <EmptyState icon="truck">{t("Sin entregas de tu cartera para esta fecha.","No portfolio deliveries on this date.")}</EmptyState> :
      <div className="eva-seller-delivery-groups">{[...groups.entries()].map(([key,rows]) => {
        const head = rows[0];
        const completed = rows.filter((row) => row.outcome === "delivered").length;
        const exceptions = rows.filter((row) => row.outcome === "failed" || row.outcome === "partial" || row.event === "issue").length;
        const status = completed === rows.length ? t("Completada","Completed") :
          exceptions ? t("Con incidencias","With exceptions") : completed ? t("En curso","In progress") : t("Programada","Scheduled");
        return <section className="eva-seller-delivery-group" key={key}>
          <header><div><h3><Icon name="route" /> {head.route || t("Ruta","Route")}</h3>
            <small>{[head.driver,head.vehicle,day].filter(Boolean).join(" · ")}</small></div>
            <StatusBadge tone={completed === rows.length ? "success" : exceptions ? "error" : "info"}>{status}</StatusBadge>
          </header>
          <div className="eva-seller-delivery-progress">
            <progress aria-label={t("Entregas completadas de mi cartera","Completed deliveries in my portfolio")} max={rows.length} value={completed}/>
            <small>{completed}/{rows.length} {t("entregadas","delivered")}</small>
          </div>
          <ul>{rows.map((row,index) => <DeliveryRow key={row.document+index} className={routeStyles.salesStop} data-next={row.next_stop} data-state={row.outcome ?? "pending"}>
            <div className="eva-seller-delivery-customer">
              <button type="button" className="link" onClick={() => void openCustomer(row.customer)}><Icon name="store"/> {row.customer}</button>
              <span className="eva-status-tag eva-tone" data-tone={row.outcome==="delivered"?"success":row.outcome==="failed"?"error":"warning"}>
                {outcomes[row.outcome as keyof typeof outcomes] ?? t("Pendiente","Pending")}</span>
            </div>
            {row.next_stop && <small className={routeStyles.nextLabel}>{t("Próxima parada","Next stop")}</small>}
            <details className="executive-delivery-documents"><summary><Icon name="invoice"/> {t("Documentos","Documents")} · {row.related_documents?.length || 1}</summary>
              {(row.related_documents?.length ? row.related_documents : [{number:row.document,type:""}]).map((doc) =>
                <SellerDeliveryDocument key={doc.number} companyId={companyId} number={doc.number} credit={doc.type==="CREDIT" || /^CM/i.test(doc.number)} />)}
            </details>
            {(row.event || row.amount != null || row.notes || row.promise_due) && <details>
              <summary><Icon name="delivery"/> {t("Detalle de actividad","Activity detail")}</summary>
              {row.event && <p>{activityLabels[row.event] ?? t("Actividad registrada","Recorded activity")}</p>}
              {row.last_activity && <small>{new Date(row.last_activity).toLocaleString(t("es","en"),{timeZone:"America/New_York"})}</small>}
              {row.amount != null && <p>{t("Cobro informado","Reported payment")} · {money.format(Number(row.amount))}</p>}
              {row.notes && <p>{row.notes}</p>}
              {row.promise_due && <p>{t("Promesa de pago","Payment promise")} · {new Date(row.promise_due).toLocaleString(t("es","en"),{timeZone:"America/New_York"})}</p>}
            </details>}
          </DeliveryRow>)}</ul>
        </section>;
      })}</div>}
    {customerError && <p role="alert">{t("No se pudo identificar una ficha única y autorizada para ese cliente.","Could not identify a unique authorized card for this customer.")}</p>}
    {customer && <CustomerDialog customer={customer} companyId={companyId} account={account ?? null} internalOnly showHistory
      onClose={() => setCustomer(undefined)} />}
  </section>;
}

function SellerDeliveryDocument({companyId,number,credit}: {companyId:string;number:string;credit:boolean}) {
  const t = usePortalText();
  const [document,setDocument] = useState<ExactDocument | null>();
  async function load() {
    try {
      const matches = await findExactDocuments(companyId,number,"sales");
      setDocument(matches.length === 1 ? matches[0] : null);
    } catch { setDocument(null); }
  }
  return <div className="eva-delivery-document" data-tone={credit?"added":"info"}>
    <strong>{credit?t("Crédito","Credit"):t("Factura","Invoice")} · {number}</strong>
    {document ? <small>{t("Importe","Amount")} {exactDocumentMoney(document.amount,document.currency)}
      {" · "}{t("Saldo","Balance")} {exactDocumentMoney(document.balance,document.currency)}</small>
      : document === null ? <small>{t("Importe y saldo no disponibles.","Amount and balance are unavailable.")}</small>
        : <button type="button" className="secondary" onClick={() => void load()}>{t("Ver importe y saldo","View amount and balance")}</button>}
  </div>;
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
