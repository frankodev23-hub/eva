"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "./client";
import { DeliveryTable, DispatchRoutes, DriverRouteHistory } from "./driver-workspace";
import { Icon } from "./eva-icon";
import { confirmOperation, showOperationNotice } from "./operation-feedback";
import { driverAccountIssue, useDriverLinkDirectory, type DriverAccount } from "./driver-account-links";
import { InternalTab } from "./internal-tab";

type Tab = "routes" | "drivers" | "fleet" | "incidents";
type Resource = {
  id: string; kind: "driver" | "vehicle"; label: string; name: string; location: string | null;
  plate: string | null; usual_driver: string | null; employee: string | null; active: boolean; ambiguous: boolean;
};
type Route = {
  sheet_id: string; route: string; vehicle: string; driver: string | null; driver_id: string | null;
  locations: string[]; stops: number; recorded: number; delivered: number; latest_activity: string | null;
  incidents: number; status: "draft" | "pending_account" | "assigned" | "in_progress" | "completed";
};
type Activity = { row_key: string | null; kind: string; details: { invoice?: string; notes?: string; due?: string }; recorded_at: string };
const tabs = [["routes", "Rutas asignadas", "route"], ["drivers", "Conductores", "people"],
  ["fleet", "Flota", "truck"], ["incidents", "Incidencias", "alert"]] as const;
const statuses = { draft: "Borrador", pending_account: "Asignada sin cuenta EVA", assigned: "Asignada", in_progress: "En curso", completed: "Paradas registradas" };
const kinds: Record<string, string> = { assigned: "Asignación", en_route: "En camino", promise: "Promesa de pago", issue: "Incidencia",
  return: "Devolución", rescheduled: "Reprogramada", delivery: "Entrega / cobro informado" };
const dateInNY = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York", dateStyle: "short" }).format(new Date());
const locationKey = (value: string) => value.trim().toLocaleLowerCase();

export function LogisticsCenter({ companyId, locations, management = true, onManageEmployees }: {
  companyId: string; onManageEmployees?: () => void;
  locations: string[]; management?: boolean;
}) {
  const [tab, setTab] = useState<Tab>("routes");
  const [day, setDay] = useState(dateInNY);
  const [driver, setDriver] = useState("");
  const [location, setLocation] = useState("");
  const [status, setStatus] = useState("");
  const [revision, setRevision] = useState(0);
  const [inventory, setInventory] = useState<Resource[]>();
  const [catalogError, setCatalogError] = useState("");
  const [routes, setRoutes] = useState<{ day: string; rows: Route[]; error?: string }>();
  const [selected, setSelected] = useState<{ route: Route; day: string; incidentsOnly: boolean }>();
  const [editor, setEditor] = useState<{ kind: Resource["kind"]; row?: Resource }>();
  const catalogTab = tab === "drivers" || tab === "fleet";
  const resourceType = tab === "drivers" ? "driver" : "vehicle";
  const { directory, error: linkError } = useDriverLinkDirectory(companyId, management && tab === "drivers", revision);

  useEffect(() => {
    if (!catalogTab) return;
    const controller = new AbortController();
    void supabase!.rpc("eva_logistics_catalog", { c: companyId }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      setCatalogError(error ? "No se pudo consultar el catálogo." : "");
      if (!error) setInventory(data ?? []);
    });
    return () => controller.abort();
  }, [companyId, catalogTab, revision]);

  useEffect(() => {
    if (catalogTab) return;
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const { data, error } = await supabase!.rpc("eva_logistics_routes", { c: companyId, d: day }).abortSignal(controller.signal);
        if (!controller.signal.aborted) setRoutes((old) => ({
          day, rows: error && old?.day === day ? old.rows : data ?? [],
          error: error ? "No se pudo actualizar el seguimiento." : undefined,
        }));
      } finally { pending = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [companyId, day, catalogTab, revision]);

  const current = routes?.day === day ? routes : undefined;
  const visible = (current?.rows ?? []).filter((route) =>
    (route.status !== "draft" || route.stops > 0) && (!driver || route.driver === driver) && (!location || route.locations.includes(location)) && (!status || route.status === status)
      && (tab !== "incidents" || route.incidents > 0));
  const locOptions = [...new Set((current?.rows ?? []).flatMap((route) => route.locations))].sort();
  const driverOptions = [...new Set((current?.rows ?? []).flatMap((route) => route.driver ? [route.driver] : []))].sort();
  const totals = visible.reduce((sum, route) => ({
    recorded: sum.recorded + route.recorded, delivered: sum.delivered + route.delivered, incidents: sum.incidents + route.incidents,
    assigned: sum.assigned + Number(route.status !== "draft"),
  }), { recorded: 0, delivered: 0, incidents: 0, assigned: 0 });

  return <section aria-label="Operaciones logísticas">
    <div className="eva-page-heading"><h1><Icon name="truck" /> Conductores</h1></div>
    <nav className="eva-button-group" aria-label="Operaciones logísticas">
      {tabs.filter(([value]) => management || (value !== "drivers" && value !== "fleet")).map(([value, title, icon]) =>
        <InternalTab key={value} active={tab === value} onClick={() => setTab(value)}><Icon name={icon} />{title}</InternalTab>)}
    </nav>
    {catalogTab ? <section className="card">
      <div className="eva-dashboard-heading"><h2>{resourceType === "driver" ? "Administración de conductores" : "Flota"}</h2>
        <button type="button" onClick={() => setEditor({ kind: resourceType })}><Icon name="plus" />{resourceType === "driver" ? "Nuevo conductor" : "Nuevo vehículo"}</button>
      </div>
      {catalogError && <p role="alert">{catalogError}</p>}
      {tab === "drivers" && linkError && <p role="alert">{linkError}</p>}
      {!inventory && !catalogError && <p role="status">Consultando catálogo…</p>}
      <div className="table-scroll"><table><thead><tr>
        <th>Nombre o identificación</th><th>Locación</th><th>{resourceType === "driver" ? "Empleado vinculado" : "Placa / conductor habitual"}</th>
        <th>Estado</th><th>Acciones</th>
      </tr></thead><tbody>{inventory?.filter((row) => row.kind === resourceType).map((row) => <tr key={row.id}>
        <th scope="row">{row.name}</th><td>{row.location || "Sin locación"}</td>
        <td>{resourceType === "driver" ? directory?.accounts.find(({ id }) => id === row.employee)?.email ?? (row.employee ? "Cuenta vinculada" : "Sin cuenta EVA")
          : [row.plate, inventory.find(({ id }) => id === row.usual_driver)?.name].filter(Boolean).join(" · ") || "—"}</td>
        <td>{row.ambiguous ? "Referencia histórica ambigua" : row.active ? "Activo" : "Inactivo"}</td>
        <td><button type="button" className="secondary" disabled={row.ambiguous}
          onClick={() => setEditor({ kind: row.kind, row })}><Icon name="edit" />Editar</button></td>
      </tr>)}</tbody></table></div>
    </section> : <section className="card">
      <div className="eva-dashboard-heading"><h2>{tabs.find(([value]) => value === tab)?.[1]}</h2></div>
      <div className="row">
        <label>Fecha<input type="date" value={day} onChange={(event) => { if (event.target.value) setDay(event.target.value); }} /></label>
        <label>Conductor<select value={driver} onChange={(event) => setDriver(event.target.value)}>
          <option value="">Todos</option>{[...new Set([driver, ...driverOptions])].filter(Boolean).map((name) => <option key={name}>{name}</option>)}
        </select></label>
        <label>Locación<select value={location} onChange={(event) => setLocation(event.target.value)}>
          <option value="">Todas</option>{[...new Set([location, ...locOptions])].filter(Boolean).map((name) => <option key={name}>{name}</option>)}
        </select></label>
        <label>Estado<select value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">Todos</option>{Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      </div>
      {tab === "routes" && current && <div className="row eva-logistics-metrics">
        <span><b>{totals.assigned}</b> Rutas asignadas</span><span><b>{totals.recorded}</b> Paradas registradas</span>
        <span><b>{totals.delivered}</b> Entregadas</span><span><b>{totals.incidents}</b> Incidencias</span>
      </div>}
      {current?.error && <p role="alert">{current.error} Si hay datos visibles, corresponden a la última consulta exitosa.</p>}
      {!current ? <p role="status">Consultando rutas…</p> : !visible.length ? <p>Sin rutas para estos filtros.</p> :
        <div className="table-scroll"><table><thead><tr>
          <th>Ruta</th><th>Conductor</th><th>Vehículo</th><th>Fecha</th><th>Locaciones</th><th>Progreso</th><th>Estado</th><th>Última actividad</th><th>Detalle</th>
        </tr></thead><tbody>{visible.map((route) => <tr key={route.sheet_id}>
          <th scope="row">{route.route || "Hoja de ruta"}<br/><small>{route.locations.join(", ") || "Sin locación registrada"}</small></th><td>{route.driver || "Sin asignar"}</td><td>{route.vehicle || "—"}</td>
          <td>{day}</td><td>{route.locations.join(", ") || "—"}</td>
          <td>{route.recorded}/{route.stops}{route.stops > 0 && <progress aria-label="Paradas registradas" value={route.recorded} max={route.stops} />}</td>
          <td><span className="eva-status-tag eva-tone" data-tone={route.status === "completed" ? "success"
            : route.status === "in_progress" ? "working" : route.status === "pending_account" ? "warning"
            : route.status === "assigned" ? "scheduled" : "info"}>{statuses[route.status]}</span></td>
          <td>{route.latest_activity ? new Date(route.latest_activity).toLocaleString("es-US") : "—"}</td>
          <td><button type="button" className="secondary" onClick={() => setSelected({ route, day, incidentsOnly: tab === "incidents" })}>Ver detalle</button></td>
        </tr>)}</tbody></table></div>}
    </section>}
    {tab === "routes" && <details><summary>Asignar conductor o vehículo</summary>
      <DispatchRoutes companyId={companyId} selectedDay={day} onAssigned={() => setRevision((value) => value + 1)} />
    </details>}
    {tab === "routes" && management && <details><summary>Historial de rutas</summary><DriverRouteHistory companyId={companyId} /></details>}
    {selected && <RouteActivityDialog companyId={companyId} {...selected} onClose={() => setSelected(undefined)} />}
    {editor && <ResourceEditor companyId={companyId} {...editor} locations={locations} accounts={directory?.accounts} linkError={linkError}
      onManageEmployees={onManageEmployees}
      resources={inventory ?? []} onClose={() => setEditor(undefined)} onSaved={() => {
        setEditor(undefined); setRevision((value) => value + 1); showOperationNotice("Registro guardado.");
      }} />}
  </section>;
}

function ResourceEditor({ companyId, kind, row, locations, accounts, linkError, resources, onClose, onSaved, onManageEmployees }: {
  companyId: string; kind: Resource["kind"]; row?: Resource; locations: string[];
  accounts?: DriverAccount[]; linkError: string;
  resources: Resource[]; onClose: () => void; onSaved: () => void; onManageEmployees?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [location, setLocation] = useState(row?.location ?? "");
  const [employee, setEmployee] = useState(row?.employee ?? "");
  const [usualDriver, setUsualDriver] = useState(row?.usual_driver ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const selectedAccount = accounts?.find((account) => account.id === employee);
  const issue = kind === "driver" && employee && accounts ? driverAccountIssue(selectedAccount, location) : "";
  const previousResource = selectedAccount?.resource && selectedAccount.resource !== row?.id
    ? resources.find((resource) => resource.id === selectedAccount.resource)?.name ?? selectedAccount.link_label : "";
  const title = (row ? "Editar " : "Nuevo ") + (kind === "driver" ? "conductor" : "vehículo");
  useEffect(() => { dialog.current?.showModal(); }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const reassign = Boolean(employee && (previousResource || (row?.employee && row.employee !== employee)));
    if ((reassign || (row?.employee && !employee)) && !await confirmOperation("Cambiar vínculo",
      "El historial se conserva. La cuenta anterior perderá acceso a las rutas afectadas. Despachos puede publicar nuevamente las rutas vigentes.")) return;
    setSaving(true);
    setError("");
    try {
      const { error } = await supabase!.rpc("eva_save_logistics_resource_edit", {
        c: companyId, resource: row?.id ?? null, resource_kind: kind, resource_name: fields.get("name"),
        location, enabled: fields.get("active") === "yes", vehicle_plate: fields.get("plate"),
        customary_driver: usualDriver || null, linked_employee: employee || null, reassign,
      });
      if (error) setError(error.message);
      else onSaved();
    } finally { setSaving(false); }
  }
  return <dialog ref={dialog} className="eva-profile-dialog" aria-label={title} onClose={onClose}
    onCancel={(event) => { if (saving) event.preventDefault(); }}>
    <header><h2>{title}</h2><button className="secondary eva-dialog-close" type="button" aria-label="Cerrar"
      disabled={saving} onClick={() => dialog.current?.close()}><Icon name="close" /></button></header>
    <form onSubmit={(event) => void save(event)}>
      <label>{kind === "driver" ? "Nombre" : "Identificación"}<input name="name" defaultValue={row?.name} required maxLength={120} /></label>
      <label>Locación<select value={location} required={kind === "driver"} onChange={(event) => {
        setLocation(event.target.value); setUsualDriver("");
      }}>
        <option value="">{kind === "driver" ? "Seleccionar" : "Sin locación asignada"}</option>
        {[...new Set([...(row?.location ? [row.location] : []), ...locations])].map((value) => <option key={value}>{value}</option>)}
      </select></label>
      {kind === "driver" ? <><label>Empleado vinculado<select value={employee} disabled={!accounts || saving} onChange={(event) => setEmployee(event.target.value)}>
        <option value="">Sin cuenta EVA</option>
        {!accounts && employee && <option value={employee}>Cuenta vinculada</option>}
        {accounts?.map((item) => <option key={item.id} value={item.id}>
          {item.email}{item.resource || item.link_label ? " · Vinculada a " + (resources.find((resource) => resource.id === item.resource)?.name ?? item.link_label) : ""}
          {driverAccountIssue(item, location) ? " · Requiere revisión" : ""}
        </option>)}
      </select></label>
      {linkError && <p role="alert">{linkError}</p>}
      {issue && <p role="status">{issue}</p>}
      {issue && onManageEmployees && <button type="button" className="secondary" onClick={async () => {
        if (await confirmOperation("Abrir Equipo", "Los cambios sin guardar en este formulario se descartarán.")) onManageEmployees();
      }}>Abrir Equipo</button>}
      </> : <>
        <label>Placa<input name="plate" defaultValue={row?.plate ?? ""} maxLength={24} /></label>
        <label>Conductor habitual<select value={usualDriver} onChange={(event) => setUsualDriver(event.target.value)}>
          <option value="">Sin asignar</option>
          {resources.filter((item) => item.kind === "driver" && (item.id === usualDriver || (item.active && (!location || (item.location
            && locationKey(item.location) === locationKey(location)))))).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
      </>}
      <label>Estado<select name="active" defaultValue={row?.active === false ? "no" : "yes"}>
        <option value="yes">Activo</option><option value="no">Inactivo</option>
      </select></label>
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" className="secondary" disabled={saving} onClick={() => dialog.current?.close()}>Cancelar</button>
        <button type="submit" disabled={saving || (kind === "driver" && (!accounts || Boolean(issue) && (employee !== row?.employee || location !== row?.location)))}>{saving ? "Guardando…" : "Guardar"}</button></footer>
    </form>
  </dialog>;
}

function RouteActivityDialog({ companyId, route, day, incidentsOnly, onClose }: {
  companyId: string; route: Route; day: string; incidentsOnly: boolean; onClose: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [entries, setEntries] = useState<Activity[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    modal.current?.showModal();
    const controller = new AbortController();
    void supabase!.rpc("eva_logistics_stop_activity", { c: companyId, d: day, s: route.sheet_id })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) setError("No se pudo consultar la actividad de la ruta.");
        else setEntries(data ?? []);
      });
    return () => controller.abort();
  }, [companyId, day, route.sheet_id]);
  const visible = entries?.filter((entry) => !incidentsOnly || ["issue", "return", "rescheduled"].includes(entry.kind));
  return <dialog ref={modal} className="eva-profile-dialog eva-logistics-detail" onClose={onClose} aria-label="Detalle de ruta">
    <header><h2>{route.route || "Detalle de ruta"}</h2><button className="secondary eva-dialog-close" type="button"
      aria-label="Cerrar" onClick={() => modal.current?.close()}><Icon name="close" /></button></header>
    <p>{day} · {route.driver || "Sin conductor"} · {route.vehicle || "Sin vehículo"}</p>
    {!incidentsOnly && <DeliveryTable companyId={companyId} day={day} sheet={route.sheet_id} logistics />}
    <h3>{incidentsOnly ? "Incidencias y devoluciones" : "Actividad de la ruta"}</h3>
    {error ? <p role="alert">{error}</p> : !visible ? <p role="status">Consultando actividad…</p> :
      !visible.length ? <p>Sin registros para esta ruta.</p> :
        <ul>{visible.map((entry, index) => <li key={entry.recorded_at + ":" + index}>
          <strong>{kinds[entry.kind] ?? entry.kind}</strong>{" · "}
          <time dateTime={entry.recorded_at}>{new Date(entry.recorded_at).toLocaleString("es-US")}</time>
          {entry.details.invoice && <> · {entry.details.invoice}</>}{entry.details.notes && <> · {entry.details.notes}</>}
          {entry.details.due && <> · Para {new Date(entry.details.due).toLocaleString("es-US")}</>}
        </li>)}</ul>}
  </dialog>;
}
