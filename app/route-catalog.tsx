"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { message, supabase } from "./client";

type EditableKind = "route" | "driver" | "vehicle";
export type CatalogEntry = { kind: EditableKind | "seller"; label: string };
const labels = { route: "Ruta", driver: "Chofer", vehicle: "Vehículo" };

export function useRouteCatalog(companyId: string) {
  const [entries, setEntries] = useState<CatalogEntry[]>([]);
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    const result = await supabase!.rpc("list_route_catalog", { target_company: companyId });
    if (result.error) setError(result.error.message);
    else {
      setEntries(result.data as CatalogEntry[]);
      setError("");
    }
  }, [companyId]);
  useEffect(() => { void reload(); }, [reload]);
  return { entries, error, reload };
}

export function CatalogEditor({ companyId, reload }: { companyId: string; reload: () => Promise<void> }) {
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
      const result = await supabase!.rpc("add_route_catalog", {
        target_company: companyId, entry_kind: kind, entry_label: label.trim(),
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
      <button disabled={busy || !label.trim()}>{busy ? "Guardando…" : "Agregar al catálogo"}</button>
    </form>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
  </>;
}

export function RouteCatalogAdmin({ companyId }: { companyId: string }) {
  const { entries, reload, error } = useRouteCatalog(companyId);
  return <section className="card">
    <h2>Catálogo de rutas</h2>
    <CatalogEditor companyId={companyId} reload={reload} />
    {error && <p role="alert">{error}</p>}
    <dl>{Object.entries({ ...labels, seller: "Vendedor" }).map(([kind, label]) => <div key={kind}>
      <dt><strong>{label}</strong></dt>
      <dd>{entries.filter((entry) => entry.kind === kind).map((entry) => entry.label).join(", ") || "Sin registros"}</dd>
    </div>)}</dl>
  </section>;
}
