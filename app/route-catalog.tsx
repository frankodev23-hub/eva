"use client";

import { WindowClose } from "./ui/window-close";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { usePortalText } from "./account-menu";
import { message, supabase } from "./client";
import { Icon } from "./eva-icon";
import { operationSaved, showOperationNotice } from "./operation-feedback";

export type CatalogEntry = {
  kind: "route" | "driver" | "vehicle" | "seller";
  label: string;
  territory: string | null;
  display_name: string;
};

export function useRouteCatalog(companyId: string) {
  const [entries, setEntries] = useState<CatalogEntry[]>([]);
  const [error, setError] = useState("");
  const request = useRef(0);
  const reload = useCallback(async () => {
    const id = ++request.current;
    const result = await supabase!.rpc("eva_logistics_picker", { c: companyId });
    if (request.current !== id) return;
    if (result.error) setError(result.error.message);
    else {
      setEntries((result.data as CatalogEntry[]).filter((entry) =>
        entry.kind !== "driver" || Boolean(entry.territory?.trim())));
      setError("");
    }
  }, [companyId]);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") void reload(); };
    void reload();
    const timer = window.setInterval(refresh, 20_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      ++request.current;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [reload]);
  return { entries, error, reload };
}

export function RouteCatalogAdmin({ companyId }: { companyId: string }) {
  const t = usePortalText();
  const { entries, reload, error } = useRouteCatalog(companyId);
  const [kind, setKind] = useState<"route" | "seller">("route");
  const [territory, setTerritory] = useState("");
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const visible = entries.filter((entry) => entry.kind === kind &&
    (!territory || entry.territory === territory) && entry.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setSaving(true);
    setSaveError("");
    try {
      const result = await supabase!.rpc("add_route_catalog_at_territory", {
        target_company: companyId, entry_kind: "route", entry_label: fields.get("label"), entry_territory: fields.get("territory"),
      });
      if (result.error) throw new Error(result.error.message);
      form.reset();
      operationSaved(form);
      dialog.current?.close();
      showOperationNotice(t("Ruta guardada.", "Route saved."));
      await reload();
    } catch (reason) { setSaveError(message(reason)); }
    finally { setSaving(false); }
  }

  return <section className="card">
    <div className="billing-route-heading"><h2><Icon name="route" /> {t("Catálogo de rutas", "Route catalog")}</h2>
      <button type="button" onClick={() => { setSaveError(""); dialog.current?.showModal(); }}>
        <Icon name="plus" />{t("Agregar ruta", "Add route")}
      </button>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="row catalog-filters">
      <label>{t("Tipo", "Type")}<select value={kind} onChange={(event) => setKind(event.target.value as "route" | "seller")}>
        <option value="route">{t("Ruta", "Route")}</option><option value="seller">{t("Vendedor", "Sales rep")}</option>
      </select></label>
      <label>{t("Territorio", "Territory")}<select value={territory} onChange={(event) => setTerritory(event.target.value)}>
        <option value="">{t("Todos los territorios", "All territories")}</option>
        {catalogTerritories(entries).map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <label>{t("Buscar", "Search")}<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
    </div>
    <div className="table-scroll"><table><thead><tr><th>{t("Nombre", "Name")}</th><th>{t("Territorio", "Territory")}</th></tr></thead>
      <tbody>{visible.map((entry) => <tr key={JSON.stringify([entry.label, entry.territory])}>
        <th scope="row">{entry.label}</th><td>{entry.territory || "—"}</td>
      </tr>)}</tbody>
    </table></div>
    <dialog ref={dialog} className="eva-profile-dialog" aria-label={t("Agregar ruta", "Add route")}
      onCancel={(event) => { if (saving) event.preventDefault(); }}>
      <header><h2>{t("Agregar ruta", "Add route")}</h2>
        <WindowClose label={t("Cerrar", "Close")}
          disabled={saving} onClick={() => dialog.current?.close()} />
      </header>
      <form onSubmit={(event) => void save(event)}>
        <label>{t("Nombre", "Name")}<input name="label" required maxLength={120} /></label>
        <label>{t("Territorio", "Territory")}<input name="territory" list="catalog-territories" maxLength={120} /></label>
        <datalist id="catalog-territories">{catalogTerritories(entries).map((name) => <option key={name} value={name} />)}</datalist>
        {saveError && <p role="alert">{saveError}</p>}
        <footer><button className="secondary" type="button" disabled={saving} onClick={() => dialog.current?.close()}>{t("Cancelar", "Cancel")}</button>
          <button disabled={saving} type="submit">{t("Guardar", "Save")}</button></footer>
      </form>
    </dialog>
  </section>;
}

export function catalogTerritories(entries: CatalogEntry[]) {
  return [...new Set(entries.flatMap((entry) => entry.territory ? [entry.territory] : []))].sort();
}
