"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { usePortalText } from "./account-menu";
import { supabase } from "./client";
import type { CatalogEntry } from "./route-catalog";
import { Icon } from "./eva-icon";
import { showOperationNotice } from "./operation-feedback";

type Rep = { rep_id: string; seller: string; linked: number; customers: number; locations: string[];
  phone: string | null; alternate_phone: string | null; email: string | null;
  territories: string[] };
type Section = "profile" | "contact" | "customers" | "routes" | "sheets" | "link";
type Detail = Record<string, string | null>;

export function CommercialRepDirectory({ companyId, routes, onManageEmployee }: {
  companyId: string; routes: CatalogEntry[]; onManageEmployee?: (userId: string) => void;
}) {
  const t = usePortalText();
  const [rows, setRows] = useState<Rep[]>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<Rep>();
  const [section, setSection] = useState<Section>("profile");
  const [query, setQuery] = useState("");
  const [location, setLocation] = useState("");
  const [territory, setTerritory] = useState("");
  const [route, setRoute] = useState("");
  const [accounts, setAccounts] = useState<{user_id:string;email:string;sales_rep:string|null}[]>();
  const [linked, setLinked] = useState("");
  const [page, setPage] = useState(0);
  const [details, setDetails] = useState<Detail[]>();
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("eva_admin_rep_catalog", { c: companyId }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      setError(error?.message ?? "");
      if (!error) {
        setRows(data ?? []);
        const locations = new Set((data as Rep[] ?? []).flatMap((row) => row.locations));
        if (locations.size === 1) setLocation([...locations][0]);
      }
    });
    return () => controller.abort();
  }, [companyId, revision]);
  useEffect(() => { if (selected && !dialog.current?.open) dialog.current?.showModal(); }, [selected]);

  useEffect(() => {
    if (!selected || section === "link" || section === "profile" || section === "contact") return;
    const controller = new AbortController();
    setDetails(undefined);
    setFormError("");
    void supabase!.rpc("eva_admin_rep_details", { c: companyId, rep: selected.rep_id, section, page })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) setFormError("details");
        else setDetails(data ?? []);
      });
    return () => controller.abort();
  }, [companyId, selected, section, page]);

  useEffect(() => {
    if (!selected || section !== "link") return;
    const controller = new AbortController();
    void supabase!.from("company_members").select("user_id,email,sales_rep").eq("company_id",companyId).eq("active",true)
      .order("email").abortSignal(controller.signal).then(({data,error}) => {
        if (controller.signal.aborted) return;
        if (error) setFormError("details");
        else setAccounts(data ?? []);
      });
    return () => controller.abort();
  }, [companyId, selected, section]);

  function open(rep: Rep, view: Section) {
    setPage(0);
    setAccounts(undefined);
    setFormError("");
    setDetails(undefined);
    setSection(view);
    setSelected(rep);
  }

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

  const locationOptions = [...new Set(rows?.flatMap((rep) => rep.locations) ?? [])].sort();
  const scoped = (rows ?? []).filter((rep) => !location || rep.locations.includes(location));
  const territoryOptions = [...new Set(scoped.flatMap((rep) => rep.territories))].sort();
  const routeOptions = routes.filter((item) => !territory || item.territory === territory);
  const routeTerritory = routeOptions.find((item) => item.label === route)?.territory;
  const matching = scoped.filter((rep) => rep.seller.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) &&
    (!territory || rep.territories.includes(territory)) && (!route || Boolean(routeTerritory && rep.territories.includes(routeTerritory))) &&
    (!linked || (linked === "linked" ? rep.linked > 0 : rep.linked === 0)));
  const labels = {
    profile: t("Perfil", "Profile"), contact: t("Editar contacto", "Edit contact"),
    customers: t("Clientes asignados", "Assigned customers"), routes: t("Rutas de entrega", "Delivery routes"),
    sheets: t("Hojas de Facturaci?n guardadas", "Saved billing sheets"), link: t("Vinculaci?n con empleados", "Employee links"),
  };
  const fields = section === "customers"
    ? [["customer",t("Cliente","Customer")],["location",t("Locaci?n","Location")],["territory",t("Territorio","Territory")]]
    : [["day",t("Fecha","Date")],["driver",t("Conductor","Driver")],["vehicle",t("Veh?culo","Vehicle")],
      ["route",t("Ruta","Route")],["sheet",t("Hoja","Sheet")],["customer",t("Cliente","Customer")],
      ["document",t("Documento","Document")],["state",t("Estado","Status")]];
  const states: Record<string,string> = {
    delivered:t("Entregada","Delivered"), partial:t("Parcial","Partial"),
    failed:t("No entregada","Not delivered"), pending:t("Pendiente","Pending"),
  };
  return <section className="card">
    <h2>{t("Cat?logo comercial", "Commercial directory")}</h2>
    <div className="row">
      <label>{t("Buscar vendedor","Find sales rep")}<input type="search" value={query} onChange={(event) => setQuery(event.target.value)}/></label>
      <label>{t("Locaci?n","Location")}<select value={location} onChange={(event) => { setLocation(event.target.value); setTerritory(""); setRoute(""); }}>
        {locationOptions.length !== 1 && <option value="">{t("Todas","All")}</option>}
        {locationOptions.map((item) => <option key={item}>{item}</option>)}
      </select></label>
      <label>{t("Territorio","Territory")}<select value={territory} onChange={(event) => { setTerritory(event.target.value); setRoute(""); }}>
        <option value="">{t("Todos","All")}</option>{territoryOptions.map((item) => <option key={item}>{item}</option>)}
      </select></label>
      <label>{t("Ruta","Route")}<select value={route} onChange={(event) => setRoute(event.target.value)}>
        <option value="">{t("Todas","All")}</option>{[...new Set(routeOptions.filter((item) => item.territory).map((item) => item.label))].map((item) => <option key={item}>{item}</option>)}
      </select></label>
      <label>{t("Vinculaci?n","Account link")}<select value={linked} onChange={(event) => setLinked(event.target.value)}>
        <option value="">{t("Todas","All")}</option><option value="linked">{t("Vinculada","Linked")}</option>
        <option value="unlinked">{t("Sin cuenta vinculada","Unlinked")}</option>
      </select></label>
    </div>
    {error ? <p role="alert">{t("No se pudo cargar el cat?logo comercial.", "Could not load the commercial directory.")}</p> :
      !rows ? <p role="status">{t("Cargando vendedores?", "Loading sales reps?")}</p> :
      <div className="table-scroll"><table><thead><tr>
        <th>{t("Vendedor", "Sales rep")}</th><th>{t("Locaciones", "Locations")}</th><th>{t("Clientes", "Customers")}</th>
        <th>{t("Tel?fono principal", "Primary phone")}</th><th>{t("Cuenta EVA", "EVA account")}</th><th>{t("Acciones", "Actions")}</th>
      </tr></thead><tbody>{matching.map((rep) => <tr key={rep.rep_id}>
        <th scope="row">{rep.seller}</th><td>{rep.locations.join(", ") || "?"}</td><td>{rep.customers}</td>
        <td>{rep.phone || "?"}</td><td>{rep.linked ? t("Vinculada", "Linked") : t("Sin vincular", "Unlinked")}</td>
        <td><div className="eva-button-group">
          {([["profile","view"],["contact","edit"],["customers","people"],["routes","truck"],["sheets","folder"]] as const).map(([view,icon]) =>
            <button type="button" className="secondary" key={view} title={labels[view]} aria-label={labels[view]} onClick={() => open(rep,view)}><Icon name={icon}/></button>)}
          {onManageEmployee && <button type="button" className="secondary" title={labels.link} aria-label={labels.link} onClick={() => open(rep,"link")}><Icon name="settings"/></button>}
        </div></td>
      </tr>)}</tbody></table>{!matching.length && <p>{t("Sin vendedores para estos filtros.", "No sales reps match these filters.")}</p>}</div>}
    {selected && <dialog ref={dialog} className={section === "contact" || section === "profile" ? "eva-profile-dialog" : "eva-profile-dialog eva-logistics-detail"} aria-label={labels[section]} onClose={() => setSelected(undefined)}
      onCancel={(event) => { if (saving) event.preventDefault(); }}>
      <header><h2>{labels[section]} ? {selected.seller}</h2><button className="secondary eva-dialog-close" type="button"
        aria-label={t("Cerrar", "Close")} disabled={saving} onClick={() => dialog.current?.close()}><Icon name="close"/></button></header>
      {section === "contact" ? <form onSubmit={(event) => void save(event)}>
        <label>{t("Tel?fono principal", "Primary phone")}<input name="phone" type="tel" maxLength={40} defaultValue={selected.phone ?? ""}/></label>
        <label>{t("Tel?fono secundario", "Secondary phone")}<input name="alternate" type="tel" maxLength={40} defaultValue={selected.alternate_phone ?? ""}/></label>
        <label>{t("Correo de contacto", "Contact email")}<input name="email" type="email" maxLength={254} defaultValue={selected.email ?? ""}/></label>
        <footer><button type="submit" disabled={saving}>{t("Guardar", "Save")}</button></footer>
      </form> : section === "profile" ? <dl className="eva-document-fields">
        <div><dt>{t("Tel?fono principal", "Primary phone")}</dt><dd>{selected.phone || "?"}</dd></div>
        <div><dt>{t("Tel?fono secundario", "Secondary phone")}</dt><dd>{selected.alternate_phone || "?"}</dd></div>
        <div><dt>{t("Correo de contacto", "Contact email")}</dt><dd>{selected.email || "?"}</dd></div>
        <div><dt>{t("Locaciones", "Locations")}</dt><dd>{selected.locations.join(", ") || "?"}</dd></div>
        <div><dt>{t("Territorios", "Territories")}</dt><dd>{selected.territories.join(", ") || "?"}</dd></div>
      </dl> : section === "link" ? accounts ? <><p>{t("Selecciona una cuenta y asigna este vendedor en la edici?n del empleado.", "Select an account and assign this sales rep in the employee editor.")}</p>
        <div className="table-scroll"><table><thead><tr><th>{t("Cuenta EVA","EVA account")}</th><th>{t("Vendedor actual","Current sales rep")}</th><th>{t("Acci?n","Action")}</th></tr></thead>
          <tbody>{accounts.map((account) => <tr key={account.user_id}><td>{account.email}</td><td>{account.sales_rep || "?"}</td>
            <td><button type="button" className="secondary" onClick={() => onManageEmployee?.(account.user_id)}>{t("Editar empleado","Edit employee")}</button></td></tr>)}</tbody>
        </table></div></> : !formError && <p role="status">{t("Cargando cuentas?", "Loading accounts?")}</p> : details ? <><div className="table-scroll"><table><thead><tr>
        {fields.map(([key,label]) => <th key={key}>{label}</th>)}
      </tr></thead><tbody>{details.map((row, index) => <tr key={index}>
        {fields.map(([key]) => <td key={key}>{key === "state" ? states[row[key] ?? ""] ?? row[key] ?? "?" : row[key] || "?"}</td>)}
      </tr>)}</tbody></table></div>
      {!details.length && <p>{t("Sin registros para mostrar.", "No records to display.")}</p>}
      <footer className="eva-button-group">
        <button type="button" className="secondary" disabled={!page} onClick={() => setPage(page - 1)}>{t("Anterior","Previous")}</button>
        <button type="button" className="secondary" disabled={details.length < 50} onClick={() => setPage(page + 1)}>{t("Siguiente","Next")}</button>
      </footer></> : !formError && <p role="status">{t("Cargando?","Loading?")}</p>}
      {formError && <p role="alert">{formError === "details" ? t("No se pudieron cargar los detalles.", "Could not load details.") : formError}</p>}
    </dialog>}
  </section>;
}
