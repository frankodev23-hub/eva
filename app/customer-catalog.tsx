"use client";

import { Icon } from "./eva-icon";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { action, api, message, supabase } from "./client";
import { FollowupCalendar, FollowupDialog } from "./followup";

type Customer = { internal_id: string; fields: Record<string, string | number | boolean | null> };
type Totals = { created: number; updated: number; unchanged: number };
type Import = { sheet: string; columns: string[]; totals: Totals; sample: Customer[] };
type History = { id: string; file_name: string; imported_at: string; created_count: number; updated_count: number; unchanged_count: number };
const PAGE_SIZE = 25;

function Summary({ totals }: { totals: Totals }) {
  return <p>Nuevos <strong>{totals.created}</strong> · Actualizados <strong>{totals.updated}</strong> · Sin cambios <strong>{totals.unchanged}</strong></p>;
}

export function CustomerCatalog({ company, token, user, mode, onImport, profile }: {
  company: { id: string; netsuite_account: string | null }; token: string; user: string;
  mode: "business" | "employee" | "sales" | "shared"; onImport?: () => Promise<void>; profile?: ReactNode;
}) {
  const id = company.id;
  const [shared, setShared] = useState(mode === "shared");
  const [followup, setFollowup] = useState<{ internal_id: string; name: string; phone?: string | null } | "global">();
  const [revision, setRevision] = useState(0);
  const [agendaDate, setAgendaDate] = useState<string>();
  const [newEventDate, setNewEventDate] = useState<string>();
  const [account, setAccount] = useState(company.netsuite_account || "");
  const [savedAccount, setSavedAccount] = useState(account);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [history, setHistory] = useState<History[]>([]);
  const [detail, setDetail] = useState<Customer>();
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<Import>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [loaded, setLoaded] = useState(false);

  const loadCustomers = useCallback(async (signal: AbortSignal) => {
    const result = await supabase!.rpc(shared ? "shared_customer_catalog" : "search_customers", {
      target_company: id, query_text: search, page_number: page,
    }).abortSignal(signal);
    if (signal.aborted) return;
    if (result.error) throw new Error(result.error.message);
    setCustomers(result.data);
    setLoaded(true);
  }, [id, search, page, shared]);

  const loadHistory = useCallback(async () => {
    const result = await supabase!.from("customer_imports")
      .select("id,file_name,imported_at,created_count,updated_count,unchanged_count")
      .eq("company_id", id).order("imported_at", { ascending: false }).limit(10);
    if (result.error) throw new Error(result.error.message);
    setHistory(result.data);
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    void loadCustomers(controller.signal).catch((reason) => {
      if (!controller.signal.aborted) setError(message(reason));
    });
    return () => controller.abort();
  }, [loadCustomers]);

  useEffect(() => {
    if (mode === "business") void loadHistory().catch((reason) => setError(message(reason)));
  }, [loadHistory, mode]);

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError("");
    setStatus("");
    try { await operation(); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  async function upload(previewOnly: boolean) {
    if (!file) return;
    await run(async () => {
      if (previewOnly) setPreview(undefined);
      const body = new FormData();
      body.append("file", file);
      const response = await fetch(`${api}/v1/companies/${id}/customers/import?preview=${previewOnly}`, {
        method: "POST", headers: { Authorization: `Bearer ${token}` }, body,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : "No se pudo procesar el Excel.");
      const imported: Import = result;
      if (previewOnly) {
        setPreview(imported);
        return;
      }
      setPreview(undefined);
      setDetail(undefined);
      setStatus(`Importación guardada: ${imported.totals.created} nuevos, ${imported.totals.updated} actualizados y ${imported.totals.unchanged} sin cambios.`);
      await Promise.all([loadHistory(), loadCustomers(new AbortController().signal), onImport?.()]);
    });
  }

  function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const value = account.trim().toLowerCase();
      await action(token, "set_netsuite_account", { target_company: id, account: value });
      setSavedAccount(value);
      setStatus("Cuenta de NetSuite guardada.");
    });
  }

  function netSuiteLink(customer: Customer) {
    return savedAccount && <a target="_blank" rel="noopener noreferrer"
      href={`https://${savedAccount}.app.netsuite.com/app/common/entity/custjob.nl?id=${encodeURIComponent(customer.internal_id)}&whence=`}>
      Abrir en NetSuite
    </a>;
  }

  return <>
  <div className={mode === "business" ? "business-catalog" : "customer-dashboard"}>
  <div className="customer-dashboard-main">
  <section className="card" aria-labelledby="customer-heading">
    <div className="row followup-heading"><h2 id="customer-heading">{mode === "business" ? "Catálogo de clientes" : shared ? "Clientes de la empresa" : mode === "sales" ? "Mis clientes" : "Clientes de mi ubicación"}</h2>
      {mode !== "business" && <button type="button" onClick={() => setFollowup("global")}><Icon name="message" />Hablar con EVA</button>}
    </div>
    {(mode === "sales" || mode === "employee") && <div className="row">
      <label>Vista del catálogo<select value={shared ? "company" : "assigned"} onChange={(event) => {
        setShared(event.target.value === "company"); setPage(0); setCustomers([]);
      }}><option value="assigned">{mode === "sales" ? "Mis clientes" : "Clientes de mi ubicación"}</option>
        <option value="company">Clientes de la empresa</option></select></label>
    </div>}
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    <form className="row catalog-block" onSubmit={(event) => {
      event.preventDefault(); setDetail(undefined); setSearch(query.trim()); setPage(0);
    }}>
      <label>Buscar cliente<input value={query} maxLength={120} onChange={(event) => setQuery(event.target.value)}
        placeholder="Nombre, territorio, ubicación o teléfono" /></label>
      <button className="secondary" disabled={busy}><Icon name="search" />Buscar</button>
    </form>
    <div className="table-scroll">
      <table>
        <thead><tr><th>Nombre del cliente</th><th>CAD Territory</th><th>Customer Location</th><th>Phone</th><th>Terms</th>{mode === "business" && <th>Sales Rep</th>}<th>Acciones</th>{mode !== "business" && <th>Seguimiento</th>}</tr></thead>
        <tbody>{customers.slice(0, PAGE_SIZE).map((customer) => <tr key={customer.internal_id}>
          <td>{customerName(customer)}</td>
          <td>{fieldValue(customer, "CAD Territory")}</td>
          <td>{fieldValue(customer, "Customer Location")}</td>
          <td>{fieldValue(customer, "Phone")}</td>
          <td>{fieldValue(customer, "Terms")}</td>
          {mode === "business" && <td>{fieldValue(customer, "Sales Rep")}</td>}
          <td><button className="link icon-button" aria-label="Ver ficha" title="Ver ficha" onClick={() => setDetail(customer)}><Icon name="view" /></button> {netSuiteLink(customer)}</td>
          {mode !== "business" && <td><button className="secondary" onClick={() => setFollowup({
            internal_id: customer.internal_id, name: customerName(customer),
            phone: fieldValue(customer, "Phone") === "—" ? null : fieldValue(customer, "Phone"),
          })} aria-label="Hablar con EVA" title="Hablar con EVA"><Icon name="message" /></button></td>}
        </tr>)}</tbody>
      </table>
    </div>
    {loaded && customers.length === 0 && <p className="muted">No hay clientes para esta búsqueda.</p>}
    {(page > 0 || customers.length > PAGE_SIZE) && <div className="row">
      <button className="secondary" disabled={page === 0 || busy} onClick={() => setPage(page - 1)}><Icon name="left" />Anterior</button>
      <span>Página {page + 1}</span>
      <button className="secondary" disabled={customers.length <= PAGE_SIZE || busy} onClick={() => setPage(page + 1)}><Icon name="right" />Siguiente</button>
    </div>}
    {detail && <CustomerDialog customer={detail} onClose={() => setDetail(undefined)}>
      {netSuiteLink(detail)}
    </CustomerDialog>}
    {mode === "business" && <details className="catalog-block" open={preview ? true : undefined}>
      <summary>Importar clientes y configurar NetSuite</summary>
    {mode === "business" && <div className="columns catalog-settings">
      <form className="stack" onSubmit={(event) => { event.preventDefault(); void upload(true); }}>
        <label>Excel de clientes (.xlsx)
          <input type="file" accept=".xlsx" disabled={busy} required onChange={(event) => {
            setFile(event.target.files?.[0]); setPreview(undefined);
          }} />
        </label>
        <button disabled={!file || busy}>Revisar Excel</button>
      </form>
      <form className="stack" onSubmit={saveAccount}>
        <label>ID de cuenta de NetSuite
          <input value={account} onChange={(event) => setAccount(event.target.value)}
            placeholder="5616726" maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9\x2D]{0,39}" />
        </label>
        <button className="secondary" disabled={busy}><Icon name="done" />Guardar cuenta</button>
      </form>
    </div>}
    {preview && <section className="catalog-block" aria-label="Vista previa del Excel">
      <h3>Vista previa · {preview.sheet}</h3>
      <Summary totals={preview.totals} />
      <details><summary>Columnas detectadas ({preview.columns.length})</summary><p>{preview.columns.join(", ")}</p></details>
      <ul>{preview.sample.map((item) => <li key={item.internal_id}>{item.internal_id} · {customerName(item)}</li>)}</ul>
      <p className="muted">Las celdas vacías conservan los valores existentes. Los clientes ausentes del Excel permanecen en el catálogo.</p>
      <button disabled={busy} onClick={() => void upload(false)}>Confirmar importación</button>
    </section>}
    </details>}
    {mode === "business" && <details className="catalog-block">
      <summary>Últimas importaciones</summary>
      {history.length === 0 && <p className="muted">Aún no hay importaciones.</p>}
      {history.map((item) => <div key={item.id} className="catalog-block">
        <strong>{item.file_name}</strong> · <time dateTime={item.imported_at}>{new Date(item.imported_at).toLocaleString("es")}</time>
        <Summary totals={{ created: item.created_count, updated: item.updated_count, unchanged: item.unchanged_count }} />
      </div>)}
    </details>}
  </section>
  </div>
  {mode !== "business" && <aside className="customer-dashboard-sidebar">
    {profile}
    <FollowupCalendar company={id} user={user} canManage={false} revision={revision} agendaDate={agendaDate} onOpen={setFollowup}
      onCreate={(date) => { setNewEventDate(date); setFollowup("global"); }} />
  </aside>}
  </div>
  {followup && <FollowupDialog key={followup === "global" ? "global" : followup.internal_id}
    company={id} customer={followup === "global" ? undefined : followup}
    token={token} user={user} canManage={mode === "business"} initialDue={newEventDate}
    onClose={() => { setFollowup(undefined); setNewEventDate(undefined); }}
    onChange={(date) => { setAgendaDate(date); setRevision((previous) => previous + 1); }} />}
  </>;
}

function customerName(customer: Customer) {
  return String(customer.fields["Company Name"] || customer.fields.Name || "Cliente " + customer.internal_id);
}

function fieldValue(customer: Customer, heading: string) {
  const key = Object.keys(customer.fields).find((name) => name.toLowerCase() === heading.toLowerCase());
  return String((key && customer.fields[key]) ?? "—");
}

function CustomerDialog({ customer, onClose, children }: { customer: Customer; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  return <dialog ref={dialog} className="customer-dialog" aria-labelledby={titleId} onClose={onClose}>
    <div className="dialog-title">
      <h2 id={titleId}>{customerName(customer)}</h2>
      <button type="button" className="secondary" autoFocus onClick={() => dialog.current?.close()}><Icon name="close" />Cerrar</button>
    </div>
    {children}
    <dl className="customer-fields">
      <div><dt>Internal ID</dt><dd>{customer.internal_id}</dd></div>
      {Object.entries(customer.fields).map(([name, value]) => <div key={name}>
        <dt>{name}</dt><dd>{String(value ?? "—")}</dd>
      </div>)}
    </dl>
  </dialog>;
}
