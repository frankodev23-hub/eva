"use client";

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

export function CatalogEditor({ companyId, reload, territories = [], initialTerritory = "" }: { companyId: string; reload: () => Promise<void>; territories?: string[]; initialTerritory?: string }) {
  const [territory, setTerritory] = useState(initialTerritory);
  const [kind, setKind] = useState<EditableKind>("route");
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
      <label>Tipo<select value={kind} onChange={(event) => setKind(event.target.value as EditableKind)} disabled={busy}>
        {Object.entries(labels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
      <label>Nombre<input required maxLength={120} value={label} onChange={(event) => setLabel(event.target.value)} disabled={busy} /></label>
      <label>Territorio<input list="catalog-territories" value={territory} maxLength={120} required={kind !== "route"}
        onChange={(event) => setTerritory(event.target.value)} disabled={busy} /></label>
      <datalist id="catalog-territories">{territories.map((name) => <option key={name} value={name} />)}</datalist>
      <button disabled={busy || !label.trim()}><Icon name="plus" />{busy ? "Guardando…" : "Agregar al catálogo"}</button>
    </form>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
  </>;
}

export function CatalogAddDialog(props: Parameters<typeof CatalogEditor>[0]) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button type="button" className="secondary icon-button" aria-label="Agregar ruta, chofer o vehículo"
      title="Agregar ruta, chofer o vehículo" onClick={() => dialog.current?.showModal()}><Icon name="plus" /></button>
    <dialog ref={dialog} className="customer-dialog" aria-label="Agregar ruta, chofer o vehículo">
      <div className="dialog-title">
        <h2>Agregar ruta, chofer o vehículo</h2>
        <button type="button" className="secondary icon-button" aria-label="Cerrar" title="Cerrar"
          onClick={() => dialog.current?.close()}><Icon name="close" /></button>
      </div>
      <CatalogEditor {...props} />
    </dialog>
  </>;
}

export function RouteCatalogAdmin({ companyId }: { companyId: string }) {
  const { entries, reload, error } = useRouteCatalog(companyId);
  const [filterKind, setFilterKind] = useState<CatalogEntry["kind"]>("route");
  const [filterTerritory, setFilterTerritory] = useState("");
  const [filterText, setFilterText] = useState("");
  const types = { ...labels, seller: "Vendedor" };
  const visible = entries.filter((entry) => entry.kind === filterKind &&
    (!filterTerritory || entry.territory === filterTerritory) &&
    entry.label.toLowerCase().includes(filterText.trim().toLowerCase()));
  return <section className="card">
    <div className="billing-route-heading">
      <h2><Icon name="route" /> Catálogo de rutas</h2>
      <CatalogAddDialog companyId={companyId} reload={reload} territories={catalogTerritories(entries)} />
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="row catalog-filters">
      <label>Tipo<select value={filterKind} onChange={(event) => setFilterKind(event.target.value as CatalogEntry["kind"])}>
        {Object.entries(types).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
      <label>Territorio<select value={filterTerritory} onChange={(event) => setFilterTerritory(event.target.value)}>
        <option value="">Todos los territorios</option>
        {catalogTerritories(entries).map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <label>Buscar<input value={filterText} onChange={(event) => setFilterText(event.target.value)} /></label>
    </div>
    <div className="table-scroll"><table aria-label="Catálogo de rutas">
      <thead><tr><th scope="col">Nombre</th><th scope="col">Territorio</th></tr></thead>
      <tbody>{visible.map((entry) => <tr key={JSON.stringify([entry.kind, entry.label, entry.territory])}>
        <td>{entry.label}</td><td>{entry.territory || "Sin asignar"}</td>
      </tr>)}
      {!visible.length && <tr><td colSpan={2}>Sin registros.</td></tr>}</tbody>
    </table></div>
  </section>;
}

export function catalogTerritories(entries: CatalogEntry[]) {
  return [...new Set(entries.flatMap((entry) => entry.territory ? [entry.territory] : []))].sort();
}
