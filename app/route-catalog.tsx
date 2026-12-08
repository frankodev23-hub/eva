"use client";

import { usePortalText } from "./account-menu";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "./eva-icon";
import { message, supabase } from "./client";

type EditableKind = "route" | "driver" | "vehicle";
export type CatalogEntry = { kind: EditableKind | "seller"; label: string; territory: string | null };
const labels = { route: "Ruta", driver: "Chofer", vehicle: "Vehículo" };

export function useRouteCatalog(companyId: string) {
  const [entries, setEntries] = useState<CatalogEntry[]>([]);
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    const result = await supabase!.rpc("list_route_catalog_by_territory", { target_company: companyId });
    if (result.error) setError(result.error.message);
    else {
      setEntries((result.data as CatalogEntry[]).filter((entry) =>
        !["driver", "vehicle"].includes(entry.kind) || Boolean(entry.territory?.trim())));
      setError("");
    }
  }, [companyId]);
  useEffect(() => { void reload(); }, [reload]);
  return { entries, error, reload };
}

export function useTeamDriverCatalog(companyId: string) {
  const [drivers, setDrivers] = useState<{ label: string; territory: string | null }[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("list_team_driver_catalog", { target_company: companyId }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error) setError(error.message);
      else { setDrivers(data ?? []); setError(""); }
    });
    return () => controller.abort();
  }, [companyId]);
  return { drivers, error };
}

export function CatalogEditor({ companyId, reload, territories = [], initialTerritory = "", fleetOnly = false }: { companyId: string; reload: () => Promise<void>; territories?: string[]; initialTerritory?: string; fleetOnly?: boolean }) {
  const t = usePortalText();
  const [territory, setTerritory] = useState(initialTerritory);
  const [kind, setKind] = useState<EditableKind>(fleetOnly ? "driver" : "route");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!label.trim()) return;
    setBusy(true); setStatus(""); setError("");
    try {
      const result = await supabase!.rpc("add_route_catalog_at_territory", {
        target_company: companyId, entry_kind: kind, entry_label: label.trim(), entry_territory: territory.trim(),
      });
      if (result.error) throw new Error(result.error.message);
      setLabel("");
      await reload();
      setStatus("Guardado en el catálogo.");
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }
  return <>
    <form className="row" onSubmit={(event) => void add(event)}>
      <label>{t("Tipo", "Type")}<select value={kind} onChange={(event) => setKind(event.target.value as EditableKind)} disabled={busy}>
        {Object.entries(labels).filter(([value]) => !fleetOnly || value !== "route").map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
      <label>{t("Nombre", "Name")}<input required maxLength={120} value={label} onChange={(event) => setLabel(event.target.value)} disabled={busy} /></label>
      <label>{t("Territorio", "Territory")}<input list="catalog-territories" value={territory} maxLength={120} required={kind !== "route"}
        onChange={(event) => setTerritory(event.target.value)} disabled={busy} /></label>
      <datalist id="catalog-territories">{territories.map((name) => <option key={name} value={name} />)}</datalist>
      <button disabled={busy || !label.trim()}><Icon name="plus" />{busy ? "Guardando…" : "Agregar al catálogo"}</button>
    </form>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
  </>;
}

export function CatalogAddDialog(props: Parameters<typeof CatalogEditor>[0]) {
  const t = usePortalText();
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button type="button" className="secondary icon-button" aria-label="Agregar ruta, chofer o vehículo"
      title="Agregar ruta, chofer o vehículo" onClick={() => dialog.current?.showModal()}><Icon name="plus" /></button>
    <dialog ref={dialog} className="customer-dialog" aria-label="Agregar ruta, chofer o vehículo">
      <div className="dialog-title">
        <h2>Agregar ruta, chofer o vehículo</h2>
        <button type="button" className="secondary icon-button" aria-label={t("Cerrar", "Close")} title={t("Cerrar", "Close")}
          onClick={() => dialog.current?.close()}><Icon name="close" /></button>
      </div>
      <CatalogEditor {...props} />
    </dialog>
  </>;
}

export function RouteCatalogAdmin({ companyId, fleetOnly = false, initialKind }: { companyId: string; fleetOnly?: boolean; initialKind?: CatalogEntry["kind"] }) {
  const t = usePortalText();
  const { entries, reload, error } = useRouteCatalog(companyId);
  const [filterKind, setFilterKind] = useState<CatalogEntry["kind"]>(initialKind ?? (fleetOnly ? "driver" : "route"));
  const [filterTerritory, setFilterTerritory] = useState("");
  const [filterText, setFilterText] = useState("");
  const [editing, setEditing] = useState<CatalogEntry>();
  const [editError, setEditError] = useState("");
  const [saving, setSaving] = useState(false);

  async function saveVehicle(event: FormEvent<HTMLFormElement>, vehicle: CatalogEntry) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setSaving(true); setEditError("");
    try {
      const { error } = await supabase!.rpc("edit_catalog_vehicle", {
        target_company: companyId, old_label: vehicle.label, old_territory: vehicle.territory,
        new_label: fields.get("label"), new_territory: fields.get("territory"),
      });
      if (error) throw new Error(error.message);
      await reload();
      setEditing(undefined);
    } catch (reason) { setEditError(message(reason)); }
    finally { setSaving(false); }
  }
  const types = { ...labels, seller: "Vendedor" };
  const [selectedKey, setSelectedKey] = useState("");
  const entryKey = (entry: CatalogEntry) => JSON.stringify([entry.kind, entry.label, entry.territory]);
  const visible = entries.filter((entry) => entry.kind === filterKind &&
    (!filterTerritory || entry.territory === filterTerritory) &&
    entry.label.toLowerCase().includes(filterText.trim().toLowerCase()));
  const selected = visible.find((entry) => entryKey(entry) === selectedKey);
  return <section className="card">
    <div className="billing-route-heading">
      <h2><Icon name={fleetOnly ? "truck" : "route"} /> {fleetOnly ? t("Choferes y vehículos", "Drivers and vehicles") : t("Catálogo de rutas", "Route catalog")}</h2>
      <CatalogAddDialog companyId={companyId} reload={reload} territories={catalogTerritories(entries)} fleetOnly={fleetOnly} />
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="row catalog-filters">
      <label>{t("Tipo", "Type")}<select value={filterKind} onChange={(event) => setFilterKind(event.target.value as CatalogEntry["kind"])}>
        {Object.entries(types).filter(([kind]) => !fleetOnly || kind === "driver" || kind === "vehicle").map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
      <label>{t("Territorio", "Territory")}<select value={filterTerritory} onChange={(event) => setFilterTerritory(event.target.value)}>
        <option value="">{t("Todos los territorios", "All territories")}</option>
        {catalogTerritories(entries).map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <label>{t("Buscar", "Search")}<input value={filterText} onChange={(event) => setFilterText(event.target.value)} /></label>
    </div>
    {editing && <form className="row" key={JSON.stringify(editing)} onSubmit={(event) => void saveVehicle(event,editing)}>
      <label>Vehículo<input name="label" defaultValue={editing.label} maxLength={120} required /></label>
      <label>Territorio<input name="territory" defaultValue={editing.territory ?? ""} maxLength={120} required /></label>
      <button disabled={saving}>Guardar vehículo</button>
      <button type="button" className="secondary" disabled={saving} onClick={() => { setEditing(undefined); setEditError(""); }}>Cancelar</button>
      {editError && <p role="alert">{editError}</p>}
    </form>}
    <div className={selected ? "eva-workbench-pair eva-workbench-directory" : undefined}>
    <div className="table-scroll"><table aria-label={t("Catálogo de rutas", "Route catalog")}>
      <thead><tr><th scope="col">{t("Nombre", "Name")}</th><th scope="col">{t("Territorio", "Territory")}</th>{fleetOnly && filterKind === "vehicle" && <th>Acciones</th>}</tr></thead>
      <tbody>{visible.map((entry) => <tr key={entryKey(entry)}>
        <td><button type="button" className="link eva-record-select" aria-pressed={selected === entry} onClick={() => setSelectedKey(entryKey(entry))}>{entry.label}</button></td><td>{entry.territory || "Sin asignar"}</td>
        {fleetOnly && entry.kind === "vehicle" && <td><button type="button" className="secondary" disabled={saving}
          onClick={() => { setEditing(entry); setEditError(""); }}><Icon name="edit" /> Editar</button></td>}
      </tr>)}
      {!visible.length && <tr><td colSpan={fleetOnly && filterKind === "vehicle" ? 3 : 2}>{t("Sin registros.", "No records.")}</td></tr>}</tbody>
    </table></div>
    {selected && <aside className="eva-record-detail">
      <h3>{selected.label}</h3>
      <dl className="eva-document-fields">
        <div><dt>{t("Tipo", "Type")}</dt><dd>{types[selected.kind]}</dd></div>
        <div><dt>{t("Territorio", "Territory")}</dt><dd>{selected.territory || t("Sin asignar", "Unassigned")}</dd></div>
      </dl>
      {fleetOnly && selected.kind === "vehicle" && <button type="button" className="secondary" disabled={saving}
        onClick={() => { setEditing(selected); setEditError(""); }}><Icon name="edit" />{t("Editar vehículo", "Edit vehicle")}</button>}
    </aside>}
    </div>
  </section>;
}

export function catalogTerritories(entries: CatalogEntry[]) {
  return [...new Set(entries.flatMap((entry) => entry.territory ? [entry.territory] : []))].sort();
}
