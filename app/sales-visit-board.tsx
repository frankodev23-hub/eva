"use client";

import { DatePicker, DateTimePicker } from "./ui/date-picker";
import { usePortalText } from "./account-menu";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { message, supabase } from "./client";
import { submitEvent } from "./retry-event";
import { CustomerDialog, type Customer } from "./customer-catalog";
import { Loading } from "./dashboard-ui";
import { Icon } from "./eva-icon";
import { WorkbenchChart } from "./workbench-chart";
import { Badge } from "./ui/shadcn/badge";
import { Button } from "./ui/shadcn/button";
import { Card, CardContent } from "./ui/shadcn/card";
import { Checkbox } from "./ui/shadcn/checkbox";
import { Progress } from "./ui/shadcn/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { CalendarDays, Ellipsis, Plus, Trash2 } from "lucide-react";
import { SharedModal } from "./shared-modal";
import { toast } from "sonner";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "./ui/shadcn/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/shadcn/dropdown-menu";
import { InternalTab } from "./internal-tab";
import { CompactDateNavigation, CompactMetrics } from "./workspace-controls";
import type { CatalogEntry } from "./route-catalog";
import { CommercialRepDirectory } from "./commercial-rep-directory";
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

export function SalesVisitBoard({ companyId, canEdit, showSummary = false, personal = false, account = null, performance, onManageEmployee, receivables = false, allowedLocations, catalogLocations }: {
  companyId: string; canEdit: boolean; showSummary?: boolean; personal?: boolean; account?: string | null; performance?: ReactNode; onManageEmployee?: (userId: string) => void; receivables?: boolean; allowedLocations?: string[]; catalogLocations?: string[];
}) {
  const t = usePortalText();
  const [anchor, setAnchor] = useState(dateInNY);
  const [period, setPeriod] = useState<"day" | "week" | "month">(personal ? "day" : "week");
  const start = period === "week" ? monday(anchor) : period === "month" ? anchor.slice(0, 7) + "-01" : anchor;
  const end = period === "week" ? offsetDate(start, 6) : period === "month"
    ? new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 0)).toISOString().slice(0, 10) : start;
  const shift = (direction: number) => {
    const adjacent = direction < 0 ? offsetDate(start, -1) : offsetDate(end, 1);
    setAnchor(adjacent); setPickerDay(undefined); setEditing(undefined);
  };
  const [loading, setLoading] = useState(true);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [pickerDay, setPickerDay] = useState<string>();
  const [editing, setEditing] = useState<Visit>();
  const [removing, setRemoving] = useState<Visit>();
  const [deleting, setDeleting] = useState(false);
  const deleteLock = useRef(false);

  async function removeVisit() {
    if (!removing || deleteLock.current) return;
    deleteLock.current = true;
    setDeleting(true);
    try {
      const { error } = await supabase!.rpc("eva_remove_planned_sales_visit", {c:companyId,d:removing.visit_date,v:removing.id});
      if (error) throw error;
      setVisits(rows=>rows.filter(row=>row.id!==removing.id));
      setRemoving(undefined);
      setRevision(value=>value+1);
      toast.success(t("Cliente retirado del rutero.","Customer removed from the schedule."));
    } catch (reason) {
      const code = typeof reason === "object" && reason && "code" in reason ? reason.code : undefined;
      toast.error(code==="PGRST202" ? t("La base de datos aún no tiene instalado el procedimiento para retirar visitas del rutero.","The database does not yet have the route-plan removal procedure installed.")
        : code==="23514" ? t("La visita ya tiene actividad o pertenece a una fecha anterior.","This visit has activity or belongs to a past date.")
        : t("No se pudo retirar el cliente. La planificación sigue igual.","Could not remove the customer. The schedule is unchanged."));
    } finally {
      deleteLock.current=false;
      setDeleting(false);
    }
  }
  const [seller, setSeller] = useState("");
  const [view, setView] = useState("activity");
  const [layout, setLayout] = useState<"calendar" | "table" | "map">("calendar");
  const [routeCatalog, setRouteCatalog] = useState<CatalogEntry[]>([]);
  const [territory, setTerritory] = useState("");
  const [catalog, setCatalog] = useState<{seller: string; locations: string[]; territories: string[]}[]>([]);
  const [options, setOptions] = useState<{ location: string[]; route: string[]; seller: string[] }>();
  const [catalogError, setCatalogError] = useState(false);
  useEffect(() => {
    if ((!showSummary && !receivables) || personal) return;
    const controller = new AbortController();
    void Promise.all([
      !allowedLocations ? supabase!.rpc("eva_admin_rep_catalog", { c: companyId }).abortSignal(controller.signal) : Promise.resolve({data:[]}),
      showSummary && !receivables && !allowedLocations ? supabase!.rpc("eva_logistics_picker", { c: companyId }).abortSignal(controller.signal) : Promise.resolve({data:[]}),
      supabase!.rpc("customer_catalog_filter_options", { target_company: companyId, shared_catalog: false }).abortSignal(controller.signal),
    ]).then(([reps, routes, filters]) => {
      if (controller.signal.aborted) return;
      setCatalog(reps.data ?? []);
      setRouteCatalog((routes.data ?? []).filter((item: CatalogEntry) => item.kind === "route"));
      setOptions(filters.data ?? undefined);
      if (filters.data?.location?.length === 1) setLocation(filters.data.location[0]);
      setCatalogError(Boolean(filters.error));
    });
    return () => controller.abort();
  }, [companyId, personal, showSummary, receivables, Boolean(allowedLocations)]);
  const [location, setLocation] = useState("");
  const [route, setRoute] = useState("");
  const [outcome, setOutcome] = useState("");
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
    setError("");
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

  async function save(day: string, stop: Stop, outcome: string, payment: string, amount: number | null, notes: string, followup: boolean, teamNotes: Record<string, string> = {}, reminderAt: string | null = null) {
    setBusy(true); setError(""); setNotice("");
    try {
      const { error } = await submitEvent(supabase!, "eva_save_sales_visit_once", {
        target_company: companyId, target_customer: stop.customer_id, target_date: day, visit_outcome: outcome,
        payment_method: payment, payment_amount: amount, visit_notes: notes, followup, team_notes: teamNotes, reminder_at: reminderAt,
      });
      if (error) throw new Error(error.message);
      setAnchor(day); setRevision((value) => value + 1);
      setPickerDay(undefined); setEditing(undefined);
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

  const selectedRep = catalog.find((rep) => rep.seller === seller);
  const sellers = [...new Set([...catalog.filter((rep) => !location || !rep.locations.length || rep.locations.includes(location))
    .map((rep) => rep.seller), ...(options?.seller ?? []).filter((name) => !location || !catalog.some((rep) => rep.seller === name))])].sort();
  const locationOptions = (allowedLocations ?? options?.location ?? []).filter((item) => !selectedRep?.locations.length || selectedRep.locations.includes(item));
  const routeOptions = [...new Set(routeCatalog.filter((item) => !territory || item.territory === territory)
    .filter((item) => !selectedRep?.territories.length || !item.territory || selectedRep.territories.includes(item.territory))
    .map((item) => item.label))].sort();
  const territoryOptions = [...new Set((options?.route ?? []).filter((item) => !selectedRep?.territories.length || selectedRep.territories.includes(item)))];
  const visitLocations = allowedLocations ?? catalogLocations ?? options?.location ?? [...new Set(visits.map(row=>row.location).filter(Boolean))].sort();
  const visitLocation = visitLocations.length===1 ? visitLocations[0] : visitLocations.includes(location) ? location : "";
  const authorizedVisits = receivables||allowedLocations ? visits.filter(row=>(!allowedLocations || allowedLocations.includes(row.location)) && (!visitLocation || row.location===visitLocation)) : visits;
  const visitSellers = [...new Set([
    ...catalog.filter(rep=>!visitLocation||rep.locations.includes(visitLocation)).map(rep=>rep.seller),
    ...(options?.seller??[]).filter(name=>!visitLocation||!catalog.some(rep=>rep.seller===name)),
  ])].sort((a,b)=>a.localeCompare(b,"es"));
  const matching = authorizedVisits.filter((visit) => (!seller || visit.seller === seller) &&
    (receivables || !location || visit.location === location) && (!territory || visit.route === territory || routeCatalog.some((item) => item.label === visit.route && item.territory === territory)) && (!route || visit.route === route) && (!outcome || visit.outcome === outcome));
  const visible = matching.filter((visit) => (!(onlyFollowups || (performance && view === "issues")) || visit.needs_followup));
  const rangeLabel = [start, ...(start === end ? [] : [end])].map((day) => dateFormat.format(new Date(day + "T00:00Z"))).join(" – ");
  const days = Array.from({ length: (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1 }, (_, index) => offsetDate(start, index));

  function visitDialogs() { return <>
    {pickerDay && canEdit && <VisitCustomerPicker companyId={companyId} start={start} end={end} initialDay={pickerDay}
      visits={visits} onClose={() => setPickerDay(undefined)} onSaved={() => setRevision((value) => value + 1)} />}
    {editing && canEdit && <RouteDialog title="Registrar resultado" busy={busy} onClose={() => setEditing(undefined)}>
      {error && <p role="alert">{error}</p>}
      <VisitEditor key={editing.id} visit={editing} busy={busy} cancel={() => setEditing(undefined)} save={save} />
    </RouteDialog>}
  </>; }

  if (receivables) return <section className="grid min-w-0 gap-3" aria-label={t("Rutas y visitas","Routes and visits")}>
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <h2 className="m-0 mr-auto text-base font-semibold">{t("Rutas y visitas","Routes and visits")}</h2>
      <CompactDateNavigation day={anchor} onStep={shift} onChange={value=>{setAnchor(value);setPickerDay(undefined);setEditing(undefined);}}>
        <VisitSelect label={t("Vista","View")} value={period} includeAll={false} options={[["day",t("Día","Day")],["week",t("Semana","Week")],["month",t("Mes","Month")]]}
          onChange={value=>{setPeriod(value as typeof period);setPickerDay(undefined);setEditing(undefined);}}/>
      </CompactDateNavigation>
      <Button type="button" variant="outline" onClick={()=>{setAnchor(dateInNY());setPickerDay(undefined);setEditing(undefined);}}>{t("Hoy","Today")}</Button>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <VisitSelect label={t("Locación","Location")} value={visitLocation} options={visitLocations.map(value=>[value,value])} disabled={visitLocations.length<=1}
        onChange={value=>{setLocation(value);setSeller("");setRoute("");}}/>
      <VisitSelect label={t("Vendedor","Sales rep")} value={seller} options={visitSellers.map(value=>[value,value])}
        onChange={value=>{setSeller(value);setRoute("");}}/>
      <VisitSelect label={t("Ruta","Route")} value={route} options={[...new Set(authorizedVisits.filter(row=>!seller||row.seller===seller).map(row=>row.route).filter(Boolean))].sort().map(value=>[value,value])} onChange={setRoute}/>
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={onlyFollowups} onCheckedChange={checked=>setOnlyFollowups(checked===true)}/>{t("Por atender","Needs follow-up")}</label>
    </div>
    {catalogError && <p role="alert">{t("No se pudo consultar el catálogo de vendedores.","Could not load the sales rep catalog.")}</p>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {loading ? <Loading>{t("Cargando visitas…","Loading visits…")}</Loading> : !error && days.map(day=>{
      const entries=visible.filter(visit=>visit.visit_date===day);
      if(!entries.length && period!=="day" && !canEdit) return null;
      const done=entries.filter(visit=>visit.outcome==="visited").length;
      return <Card key={day} className="gap-2 py-3 shadow-none"><CardContent className="grid gap-2 px-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="m-0 mr-auto flex items-center gap-2 text-sm font-semibold"><CalendarDays className="size-4"/>{dateFormat.format(new Date(day+"T00:00Z"))}</h3>
          {entries.length>0 && <Badge variant="secondary">{done} / {entries.length}</Badge>}
          {canEdit && <Button type="button" variant="outline" size="sm" onClick={()=>{setPickerDay(day);setEditing(undefined);}}><Plus/>{t("Agregar cliente","Add customer")}</Button>}
        </div>
        {entries.length>0 && <Progress value={100*done/entries.length} aria-label={t("Visitas realizadas","Completed visits")}/>}
        {!entries.length && <p className="m-0 text-xs text-muted-foreground">{t("Sin visitas programadas.","No visits scheduled.")}</p>}
        {entries.map(visit=><div key={visit.id} className="flex min-w-0 flex-wrap items-center gap-2 border-t border-border pt-2">
          <div className="min-w-0 flex-1"><p className="m-0 break-words text-sm font-medium">{visit.customer_name}</p>
            <p className="m-0 break-words text-xs text-muted-foreground">{[visit.seller,visit.route,visit.location].filter(Boolean).join(" · ")}</p>
            {visit.notes && <p className="m-0 whitespace-pre-line break-words text-xs text-muted-foreground">{visit.notes}</p>}
            {visit.amount!=null && <p className="m-0 text-xs tabular-nums">{new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(visit.amount)} · {payments[visit.payment as keyof typeof payments] ?? visit.payment}</p>}
          </div>
          <Badge variant="outline">{outcomes[visit.outcome as keyof typeof outcomes] ?? visit.outcome}</Badge>
          {visit.needs_followup && <Badge variant="secondary">{t("Seguimiento","Follow-up")}</Badge>}
          {canEdit && <Button type="button" variant="ghost" size="sm" onClick={()=>{setEditing(visit);setPickerDay(undefined);}}>{t("Editar","Edit")}</Button>}
        </div>)}
      </CardContent></Card>;
    })}
    {!loading && !error && !visible.length && !canEdit && period!=="day" && <p role="status">{t("Sin visitas para estos filtros.","No visits match these filters.")}</p>}
    {visitDialogs()}
  </section>;

  return <section className={styles.board} aria-label="Rutas y visitas">
    {!!performance && <nav className="eva-button-group" aria-label={t("Centro de vendedores", "Sales rep center")}>
      {[
        ["activity",t("Actividad comercial","Commercial activity")], ["sellers",t("Vendedores","Sales reps")],
        ["performance",t("Rendimiento","Performance")], ["issues",t("Incidencias","Issues")],
      ].map(([id,label]) => <InternalTab key={id} active={view === id} onClick={() => {
        setView(id); setPickerDay(undefined); setEditing(undefined);
      }}>{label}</InternalTab>)}
    </nav>}
    {performance && view === "performance" ? performance : performance && view === "sellers" ?
      <CommercialRepDirectory companyId={companyId} routes={routeCatalog} onManageEmployee={onManageEmployee} /> : <>
    <div className={styles.toolbar}>
      <h2>{personal ? "Mi rutero" : showSummary ? "Ventas · actividad de campo" : "Rutas y visitas"}</h2>
      <CompactDateNavigation day={anchor} onStep={shift} onChange={(value)=>{setAnchor(value);setPickerDay(undefined);setEditing(undefined);}}>
      <select aria-label={t("Vista","View")} value={period} onChange={(event) => {
        setPeriod(event.target.value as typeof period); setPickerDay(undefined); setEditing(undefined);
      }}><option value="day">{t("Día","Day")}</option><option value="week">{t("Semana","Week")}</option><option value="month">{t("Mes","Month")}</option></select>
      </CompactDateNavigation>
      {period !== "day" && <small>{rangeLabel}</small>}
      <button type="button" className="secondary" onClick={() => { setAnchor(dateInNY()); setPickerDay(undefined); setEditing(undefined); }}>Hoy</button>
      {!personal && <label>{t("Vendedor", "Sales rep")}<select value={seller} onChange={(event) => { setSeller(event.target.value); setTerritory(""); setRoute(""); }}>
        <option value="">{t("Todos", "All")}</option>{sellers.map((name) => <option key={name}>{name}</option>)}
      </select></label>}
      {!!performance && <>
        <label>{t("Locación","Location")}<select value={location} onChange={(event) => { setLocation(event.target.value); setSeller(""); setTerritory(""); setRoute(""); }}>
          {options?.location.length !== 1 && <option value="">{t("Todas","All")}</option>}
          {locationOptions.map((item)=><option key={item}>{item}</option>)}
        </select></label>
        <label>{t("Territorio","Territory")}<select value={territory} onChange={(event) => { setTerritory(event.target.value); setRoute(""); }}>
          <option value="">{t("Todos","All")}</option>{territoryOptions.map((item) => <option key={item}>{item}</option>)}
        </select></label>
        <label>{t("Ruta","Route")}<select value={route} onChange={(event) => setRoute(event.target.value)}>
          <option value="">{t("Todas","All")}</option>
          {routeOptions.map((item)=><option key={item}>{item}</option>)}
        </select></label>
        <label>{t("Estado","Status")}<select value={outcome} onChange={(event) => setOutcome(event.target.value)}>
          <option value="">{t("Todos","All")}</option>
          {Object.entries(outcomes).map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select></label>
      </>}
      <label className={styles.check}><input type="checkbox" checked={onlyFollowups} onChange={(event) => setOnlyFollowups(event.target.checked)} /> Por atender</label>
    </div>
    {showSummary && <CompactMetrics items={[
      { icon:"calendar",label:t("Programadas","Scheduled"),value:visible.filter((visit) => visit.outcome === "planned").length },
      { icon:"done",label:t("Realizadas","Completed"),value:visible.filter((visit) => visit.outcome === "visited").length },
      { icon:"wallet",label:t("Cobrado","Collected"),value:new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(
        visible.reduce((total,visit)=>total+Number(visit.amount ?? 0),0)) },
    ]}/>}
    {showSummary && (!performance || view === "activity") && !loading && !error && visible.length > 0 && <section className="card">
      <WorkbenchChart title={t("Volumen de visitas por fecha", "Visits by date")}
        items={days.map((day) => ({ label: dateFormat.format(new Date(day + "T00:00Z")),
          value: visible.filter((visit) => visit.visit_date === day).length })).filter(({ value }) => value > 0)} />
    </section>}
    {catalogError && <p role="alert">{t("No se pudieron cargar los filtros comerciales.", "Could not load commercial filters.")}</p>}
    {performance && view === "activity" && <nav className="eva-button-group" aria-label={t("Vista de actividad", "Activity view")}>
      <InternalTab active={layout === "calendar"} onClick={() => setLayout("calendar")}>{t("Calendario", "Calendar")}</InternalTab>
      <InternalTab active={layout === "table"} onClick={() => setLayout("table")}>{t("Tabla", "Table")}</InternalTab>
      <InternalTab active={layout === "map"} onClick={() => setLayout("map")}>{t("Mapa", "Map")}</InternalTab>
    </nav>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {loading ? <Loading>Cargando visitas…</Loading> : performance && view === "activity" && layout === "map" ?
      <p role="status">{t("Las visitas registradas no tienen coordenadas verificadas para mostrarlas en un mapa.", "Recorded visits have no verified coordinates to display on a map.")}</p> :
      performance && (view === "issues" || layout === "table") ?
      <div className="table-scroll"><table>
        <thead><tr><th>{t("Vendedor","Sales rep")}</th><th>{t("Cliente","Customer")}</th>
          <th>{t("Fecha","Date")}</th><th>{t("Locación","Location")}</th><th>{t("Ruta","Route")}</th><th>{t("Estado","Status")}</th></tr></thead>
        <tbody>{visible.map((visit)=><tr key={visit.id}>
          <th scope="row">{visit.seller}</th><td>{visit.customer_name}</td><td>{visit.visit_date}</td>
          <td>{visit.location}</td><td>{visit.route}</td><td>{outcomes[visit.outcome as keyof typeof outcomes] ?? visit.outcome}</td>
        </tr>)}</tbody>
      </table>{!visible.length && <p>{t("Sin visitas para estos filtros.","No visits match these filters.")}</p>}</div>
      : <div key={start + end} className={`${styles.days} eva-page-enter`}>
      {days.map((day) => {
        const todayVisits = visible.filter((visit) => visit.visit_date === day);
        return <section className={styles.day} key={day}>
          <h3><Icon name="calendar" /> {dateFormat.format(new Date(day + "T00:00Z"))}</h3>
          {!todayVisits.length && <p className="eva-dense-empty">{t("No hay visitas programadas.","No visits scheduled.")}</p>}
          {canEdit && <button type="button" className="secondary" onClick={() => {
            setPickerDay(day); setEditing(undefined);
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
              {canEdit && visit.visit_date>=dateInNY() && visit.outcome==="planned" && visit.payment==="pending" && visit.amount==null && !visit.needs_followup && !visit.notes?.trim() && <DropdownMenu>
                <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" aria-label={t("Acciones de visita","Visit actions")}><Ellipsis/></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end"><DropdownMenuItem variant="destructive" onSelect={()=>setRemoving(visit)}>
                  <Trash2/>{t("Eliminar del rutero","Remove from schedule")}
                </DropdownMenuItem></DropdownMenuContent>
              </DropdownMenu>}
            </div>}
            <strong>{visit.customer_name}</strong><small>{visit.route}{!personal && ` · ${visit.seller}`}</small>
            <small>{outcomes[visit.outcome as keyof typeof outcomes]} · {payments[visit.payment as keyof typeof payments]}
              {visit.amount != null ? ` · $${Number(visit.amount).toFixed(2)}` : ""}</small>
            {visit.notes && <span>{visit.notes}</span>}
            {visit.needs_followup && <small className={styles.followup}><Icon name="bell" /> Por atender</small>}
            {canEdit && <button type="button" className="secondary" onClick={() => { setError(""); setEditing(visit); setPickerDay(undefined); }}>Registrar resultado</button>}
          </article>)}
        </section>;
      })}
    </div>}
    </>}
    {customer && <CustomerDialog customer={customer} companyId={companyId} account={account} showHistory={personal} internalOnly={personal} onClose={() => setCustomer(undefined)} />}
    {visitDialogs()}
    <AlertDialog open={Boolean(removing)} onOpenChange={open=>{if(!open&&!deleting)setRemoving(undefined);}}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Eliminar del rutero","Remove from schedule")}</AlertDialogTitle>
          <AlertDialogDescription>{removing?.customer_name} · {removing?.visit_date}. {t("Se retirará únicamente esta visita planificada.","Only this planned visit will be removed.")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>{t("Cancelar","Cancel")}</AlertDialogCancel>
          <Button type="button" variant="destructive" disabled={deleting} onClick={()=>void removeVisit()}>{deleting?t("Eliminando…","Removing…"):t("Eliminar del rutero","Remove from schedule")}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>;
}

function VisitSelect({label,value,options,onChange,disabled,includeAll=true}: {
  label:string;value:string;options:string[][];onChange:(value:string)=>void;disabled?:boolean;includeAll?:boolean;
}) {
  const t=usePortalText();
  return <Select value={value || "*"} onValueChange={next=>onChange(next==="*"?"":next)} disabled={disabled}>
    <SelectTrigger aria-label={label} className="max-w-full"><SelectValue placeholder={label}/></SelectTrigger>
    <SelectContent>{includeAll && <SelectItem value="*">{label} · {t("Todos","All")}</SelectItem>}
      {options.map(([key,text])=><SelectItem key={key} value={key}>{text}</SelectItem>)}
    </SelectContent>
  </Select>;
}

function RouteDialog({ title, children, busy = false, onClose }: {
  title: string; children: ReactNode; busy?: boolean; onClose: () => void;
}) {
  return <SharedModal title={title} busy={busy} mobileSheet onClose={onClose}>
    {children}
  </SharedModal>;
}

function VisitCustomerPicker({ companyId, initialDay, start, end, visits, onSaved, onClose }: {
  companyId: string; initialDay: string; start: string; end: string; visits: Visit[]; onSaved: () => void; onClose: () => void;
}) {
  const [day, setDay] = useState(initialDay);
  const [route, setRoute] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [routes, setRoutes] = useState<string[]>([]);
  const [routeError, setRouteError] = useState("");
  const [result, setResult] = useState<{ key: string; rows: Customer[]; error?: string }>();
  const [pending, setPending] = useState<string>();
  const [saved, setSaved] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState("");
  const key = JSON.stringify([route,query,page]);
  const current = result?.key === key ? result : undefined;
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("customer_catalog_filter_options", { target_company: companyId, shared_catalog: false })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) setRouteError(error.message);
        else setRoutes(data?.route ?? []);
      });
    return () => controller.abort();
  }, [companyId]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void supabase!.rpc("filtered_customer_catalog", {
        target_company: companyId, query_text: query, page_number: page, shared_catalog: false,
        filter_location: null, filter_route: route, filter_seller: null, filter_terms: null,
      }).abortSignal(controller.signal).then(({ data, error }) => {
        if (!controller.signal.aborted) setResult({ key, rows: data ?? [], error: error?.message });
      });
    }, query ? 200 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [companyId, key, query, page, route]);

  async function add(customer: Customer) {
    const savedKey = JSON.stringify([day,customer.internal_id]);
    setPending(savedKey); setError("");
    try {
      const { error } = await supabase!.rpc("schedule_sales_route_customer", {
        target_company: companyId, target_customer: customer.internal_id, target_day: day,
      });
      if (error) throw new Error(error.message);
      setSaved((previous) => new Set(previous).add(savedKey));
      onSaved();
    } catch (reason) { setError(message(reason)); }
    finally { setPending(undefined); }
  }

  return <RouteDialog title="Agregar clientes al rutero" busy={Boolean(pending)} onClose={onClose}>
    <div className={styles.pickerFilters}>
      <div><DatePicker label="Fecha de visita" min={start} max={end} value={day} disabled={Boolean(pending)}
        onChange={(value)=>{if (value >= start && value <= end) setDay(value);}} /></div>
      <label>Ruta<select value={route} onChange={(event) => { setRoute(event.target.value); setPage(0); }}>
        <option value="">Todas mis rutas</option>{routes.map((value) => <option key={value}>{value}</option>)}
      </select></label>
      <label className={styles.pickerSearch}>Buscar cliente<input type="search" value={query} maxLength={120}
        onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label>
    </div>
    {(error || routeError) && <p role="alert">{error || routeError}</p>}
    {!current ? <Loading>Cargando clientes…</Loading> : current.error ? <p role="alert">{current.error}</p> :
      !current.rows.length ? <p>Sin clientes para estos filtros.</p> : <ul className={styles.pickerList}>
        {current.rows.slice(0,25).map((customer) => {
          const savedKey = JSON.stringify([day,customer.internal_id]);
          const checked = saved.has(savedKey) || visits.some((visit) => visit.visit_date === day && visit.customer_id === customer.internal_id);
          const name = String(customer.fields["Company Name"] || customer.fields.Name || customer.internal_id);
          return <li key={customer.internal_id}>
            <span><strong>{name}</strong><small>{String(customer.fields["CAD Territory"] || "Sin ruta")}</small></span>
            <button type="button" className="secondary" disabled={checked || Boolean(pending)} aria-pressed={checked}
              aria-label={checked ? `${name} agregado` : `Agregar a ${name}`} onClick={() => void add(customer)}>
              <Icon name={checked ? "done" : pending === savedKey ? "refresh" : "plus"} />
            </button>
          </li>;
        })}
      </ul>}
    {(page > 0 || (current?.rows.length ?? 0) > 25) && <div className={styles.toolbar}>
      <button type="button" className="secondary" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</button>
      <button type="button" className="secondary" disabled={(current?.rows.length ?? 0) <= 25} onClick={() => setPage(page + 1)}>Siguiente</button>
    </div>}
  </RouteDialog>;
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
    <DateTimePicker label="Recordatorio personal" name="reminder" />
    <div className={styles.toolbar}><button disabled={busy}><Icon name="save" />Guardar</button>
      <button type="button" className="secondary" disabled={busy} onClick={cancel}>Cancelar</button></div>
  </form>;
}
