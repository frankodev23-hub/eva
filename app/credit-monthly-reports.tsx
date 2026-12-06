"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api, message, supabase } from "./client";
import { Icon } from "./eva-icon";
import styles from "./credit-workspace.module.css";

type Cell = string | number | null;
type Category = "PH" | "GNA" | "Mix";
export type MonthlyReportLine = { key: string; category: Category; cells: Cell[] };
type MonthlyReport = { credits: number; rows: MonthlyReportLine[] };
const headings: Record<Category,string[]> = {
  PH: ["Sales Rep","Date","Document Number","Customer","Location: Name","Item: Name","Quantity","Description","Expired Date","Unit Price","Total"],
  GNA: ["UPC Code","Product Description","Ordered Cases","Delivered Cases","Lote","Exp Date","Billed Price","Total Claim"],
  Mix: ["UPC Code","Product Description","Ordered Cases","Delivered Cases","Lote","Exp Date","Billed Price","Total Claim"],
};
const reportLabels: Record<Category, string> = {
  PH: "PH · Créditos y retornos",
  GNA: "Midway · GNA",
  Mix: "Midway · Mix",
};
const expiryColumn = { PH: 8, GNA: 5, Mix: 5 };
const midway = (category: Category) => category === "GNA" || category === "Mix";
const todayMonth = () => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "America/New_York" }).format(new Date()).slice(0,7);

export function CreditMonthlyReports({ companyId, token, dashboard }: { companyId: string; token: string; dashboard: boolean }) {
  const [month,setMonth] = useState(todayMonth);
  const [category,setCategory] = useState<Category>("PH");
  const [current,setCurrent] = useState<{ month: string; data: MonthlyReport }>();
  const [editing,setEditing] = useState<MonthlyReportLine>();
  const [revision,setRevision] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const data = current?.month === month ? current.data : undefined;
  const targetMonth = month + "-01";
  useEffect(() => {
    const ctrl = new AbortController();
    void supabase!.rpc("credit_month_report",{target_company:companyId,target_month:targetMonth}).abortSignal(ctrl.signal)
      .then(({data,error}) => {
        if (ctrl.signal.aborted) return;
        if (error) setError(error.message);
        else setCurrent({month,data});
      });
    return () => ctrl.abort();
  },[companyId,month,targetMonth,revision]);

  useEffect(() => {
    function refresh(event: Event) {
      if ((event as CustomEvent<string>).detail === companyId) setRevision((value) => value + 1);
    }
    window.addEventListener("eva-sync-complete", refresh);
    return () => window.removeEventListener("eva-sync-complete", refresh);
  }, [companyId]);

  async function save(event: FormEvent<HTMLFormElement>, row: MonthlyReportLine) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      const { error } = await supabase!.rpc("edit_credit_month_line",{
        target_company:companyId,target_month:targetMonth,target_key:row.key,
        expiry:String(fields.get("expiry") ?? ""),lot:String(fields.get("lot") ?? ""),
      });
      if (error) throw new Error(error.message);
      setEditing(undefined); setRevision((value) => value + 1);
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  async function download(report: "ph" | "midway") {
    setBusy(true); setError("");
    try {
      const response = await fetch(`${api}/v1/companies/${companyId}/credits/monthly-export?month=${month}&report=${report}`, {
        headers:{Authorization:`Bearer ${token}`},
      });
      if (!response.ok) { const body = await response.json().catch(() => null); throw new Error(body?.detail || "No se pudo exportar Excel."); }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a"); link.href=url; link.download=`${report.toUpperCase()}-${month}.xlsx`; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url),1000);
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  const rows = data?.rows.filter((row) => row.category === category) ?? [];
  return <section aria-label={dashboard ? "Resumen de créditos" : "Reportes mensuales"}>
    <div className={styles.reportToolbar}>
      <label>Mes<input type="month" value={month} disabled={busy} onChange={(event) => {
        if (event.target.value) { setMonth(event.target.value); setError(""); setEditing(undefined); }
      }} /></label>
      {!dashboard && <>
        <label>Reporte<select value={category} disabled={busy} onChange={(event) => {
          setCategory(event.target.value as Category); setEditing(undefined);
        }}>
          <optgroup label="PH">
            <option value="PH">Créditos y retornos</option>
          </optgroup>
          <optgroup label="Midway">
            <option value="GNA">GNA</option>
            <option value="Mix">Mix</option>
          </optgroup>
        </select></label>
        <button type="button" className="secondary" disabled={!data || busy} onClick={() => void download(midway(category) ? "midway" : "ph")}>
          <Icon name="download" /> Exportar Excel {midway(category) ? "Midway" : "PH"}
        </button>
      </>}
    </div>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p role="status">Cargando mes…</p>}
    {data && dashboard && <dl className="row">
      <div className="card"><dt>Créditos guardados en EVA</dt><dd>{data.credits}</dd></div>
      <div className="card"><dt>Líneas PH</dt><dd>{data.rows.filter(({category}) => category === "PH").length}</dd></div>
      <div className="card"><dt>Líneas Midway</dt><dd>{data.rows.filter(({category}) => midway(category)).length}</dd></div>
    </dl>}
    {!dashboard && data && <>
      <header className={styles.reportHeading}>
        <h3>{reportLabels[category]}</h3>
        <small>{rows.length} {rows.length === 1 ? "registro" : "registros"}</small>
      </header>
      {editing && <form className="row" key={editing.key} onSubmit={(event) => void save(event,editing)}>
        <label>Vencimiento<input name="expiry" maxLength={30} placeholder="AAAA-MM-DD o MM/AA" defaultValue={editing.cells[expiryColumn[editing.category]] ?? ""} /></label>
        {midway(editing.category) && <label>Lote<input name="lot" maxLength={100} defaultValue={editing.cells[4] ?? ""} /></label>}
        <button disabled={busy}><Icon name="save" /> Guardar cambios</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => setEditing(undefined)}>Cancelar</button>
      </form>}
      {rows.length ? <div className="table-scroll"><table>
        <thead><tr>{headings[category].map((label) => <th scope="col" key={label}>{label}</th>)}<th>Acción</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.key}>
          {row.cells.map((cell,index) => <td key={index}>{cell ?? "—"}</td>)}
          <td><button type="button" className="secondary" aria-label="Editar vencimiento o lote"
            onClick={() => { setError(""); setEditing(row); }}><Icon name="edit" /></button></td>
        </tr>)}</tbody>
      </table></div> : <p>Sin registros de este tipo para el mes seleccionado.</p>}
    </>}
  </section>;
}
