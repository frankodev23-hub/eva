"use client";

import { useEffect, useState } from "react";
import { message, supabase } from "./client";
import { netSuiteSyncReports } from "./master-sync";
import { usePortalText } from "./account-menu";

export function ManualSyncSettings({ companyId, roles }: {
  companyId: string;
  roles: { id: string; label: string }[];
}) {
  const t = usePortalText();
  const [settings, setSettings] = useState<Record<string, string[]>>();
  const [role, setRole] = useState("billing");
  const [enabled, setEnabled] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void supabase!.rpc("eva_netsuite_manual_settings", { target_company: companyId }).then(({ data, error }) => {
      if (!active) return;
      if (error) setError(error.message);
      else {
        setSettings(data);
        setSelection(data.billing ?? []);
        setEnabled(Boolean(data.billing?.length));
      }
    });
    return () => { active = false; };
  }, [companyId]);

  async function save() {
    const reports = enabled ? selection : [];
    setBusy(true); setError(""); setNotice("");
    try {
      const { error } = await supabase!.rpc("set_eva_netsuite_manual_reports", {
        target_company: companyId, target_role: role, reports,
      });
      if (error) throw error;
      setSettings((current) => ({ ...current, [role]: reports }));
      setNotice(t("Permisos guardados.", "Permissions saved."));
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  return <section className="card eva-settings-wide eva-sync-settings">
    <h2>{t("Actualización manual de NetSuite", "Manual NetSuite updates")}</h2>
    {error && <p className="eva-feedback" role="alert">{error}</p>}
    {notice && <p className="eva-feedback" role="status">{notice}</p>}
    <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <fieldset className="eva-sync-editor" disabled={!settings || busy}>
        <label>{t("Rol", "Role")}
          <select value={role} onChange={(event) => {
            const id = event.target.value;
            setRole(id); setSelection(settings?.[id] ?? []);
            setEnabled(Boolean(settings?.[id]?.length)); setNotice(""); setError("");
          }}>
            {roles.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          {t("Mostrar el botón Actualizar datos", "Show the Refresh data button")}
        </label>
        {enabled && <fieldset>
          <legend>{t("Datos que puede actualizar", "Data this role can refresh")}</legend>
          <div className="eva-sync-options">{netSuiteSyncReports.map(({ id, es, en }) => <label key={id}>
            <input type="checkbox" checked={selection.includes(id)} onChange={(event) => {
              setSelection(event.target.checked ? [...selection, id] : selection.filter((report) => report !== id));
            }} />
            {t(es, en)}
          </label>)}</div>
        </fieldset>}
        <button type="submit" className="secondary" disabled={enabled && !selection.length}>{t("Guardar permisos", "Save permissions")}</button>
      </fieldset>
    </form>
  </section>;
}
