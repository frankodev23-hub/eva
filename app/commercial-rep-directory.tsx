"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { usePortalText } from "./account-menu";
import { supabase } from "./client";
import { showOperationNotice } from "./operation-feedback";

type Rep = { rep_id: string; seller: string; linked: number; customers: number; locations: string[];
  phone: string | null; alternate_phone: string | null; email: string | null;
  delivery_routes: { day: string; route: string; stops: number }[] };

export function CommercialRepDirectory({ companyId }: { companyId: string }) {
  const t = usePortalText();
  const [rows, setRows] = useState<Rep[]>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<Rep>();
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("eva_commercial_rep_directory", { c: companyId }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      setError(error?.message ?? "");
      if (!error) setRows(data ?? []);
    });
    return () => controller.abort();
  }, [companyId, revision]);
  useEffect(() => { if (selected && !dialog.current?.open) dialog.current?.showModal(); }, [selected]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || saving) return;
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    setFormError("");
    try {
      const {error} = await supabase!.rpc("eva_save_rep_contact", {
        c: companyId, rep: selected.rep_id, primary_phone: fields.get("phone"),
        secondary_phone: fields.get("alternate"), contact_email: fields.get("email"),
      });
      if (error) { setFormError(error.message); return; }
      dialog.current?.close();
      showOperationNotice(t("Contacto actualizado.", "Contact updated."));
      setRevision((value) => value + 1);
    } finally { setSaving(false); }
  }

  return <section className="card">
    <h2>{t("Catálogo comercial", "Commercial directory")}</h2>
    {error ? <p role="alert">{error}</p> : !rows ? <p role="status">{t("Cargando vendedores…", "Loading sales reps…")}</p> :
    <div className="table-scroll"><table><thead><tr>
      <th>{t("Vendedor", "Sales rep")}</th><th>{t("Cuenta EVA", "EVA account")}</th>
      <th>{t("Cartera y locaciones", "Portfolio and locations")}</th><th>{t("Rutas de entrega", "Delivery routes")}</th><th>{t("Contacto", "Contact")}</th>
    </tr></thead><tbody>{rows.map((rep) => <tr key={rep.rep_id}>
      <th scope="row">{rep.seller}<br/><small>NetSuite · {rep.rep_id}</small></th>
      <td>{rep.linked ? t("Cuenta vinculada", "Linked account") : t("Sin cuenta identificada", "No matching account")}</td>
      <td>{rep.customers} · {rep.locations.join(", ") || "—"}</td>
      <td>{rep.delivery_routes.length ? <details>
        <summary>{rep.delivery_routes.length} {t("hojas guardadas", "saved sheets")}</summary>
        <ul>{rep.delivery_routes.map((route,index) => <li key={index}>{route.day} · {route.route || "—"} · {route.stops} {t("paradas", "stops")}</li>)}</ul>
      </details> : "—"}</td>
      <td><button type="button" className="secondary" onClick={() => { setFormError(""); setSelected(rep); }}>{t("Editar contacto", "Edit contact")}</button></td>
    </tr>)}</tbody></table></div>}
    {selected && <dialog ref={dialog} className="eva-profile-dialog" aria-label={selected.seller} onClose={() => setSelected(undefined)}
      onCancel={(event) => { if (saving) event.preventDefault(); }}>
      <header><h2>{selected.seller}</h2><button className="secondary eva-dialog-close" type="button"
        aria-label={t("Cerrar", "Close")} disabled={saving} onClick={() => dialog.current?.close()}>×</button></header>
      <form onSubmit={(event) => void save(event)}>
        <label>{t("Teléfono principal", "Primary phone")}<input name="phone" type="tel" maxLength={40} defaultValue={selected.phone ?? ""}/></label>
        <label>{t("Teléfono secundario", "Secondary phone")}<input name="alternate" type="tel" maxLength={40} defaultValue={selected.alternate_phone ?? ""}/></label>
        <label>{t("Correo de contacto", "Contact email")}<input name="email" type="email" maxLength={254} defaultValue={selected.email ?? ""}/></label>
        {formError && <p role="alert">{formError}</p>}
        <footer><button type="submit" disabled={saving}>{t("Guardar", "Save")}</button></footer>
      </form>
    </dialog>}
  </section>;
}
