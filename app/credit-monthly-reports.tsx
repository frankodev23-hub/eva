"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api, message, supabase } from "./client";
import { Icon } from "./eva-icon";
import styles from "./credit-workspace.module.css";

type Cell = string | number | null;
type PhMovement = "all" | "credit" | "return";
type Category = "PH" | "GNA" | "Mix";
export type MonthlyReportLine = { key: string; category: Category; cells: Cell[] };
type MonthlyReport = { credits: number; locations: string[]; rows: MonthlyReportLine[] };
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

function locationKey(value: string) {
  return (value.split(":").at(-1) ?? "").trim().toLowerCase().replace(/\s*-\s*/g, "-").replace(/\s+/g, " ");
}

export function CreditMonthlyReports({ companyId, token, dashboard, userLocation }: {
  companyId: string; token: string; dashboard: boolean; userLocation?: string | null;
}) {
  const [selectedLocation, setSelectedLocation] = useState<string>();
  const location = selectedLocation ?? userLocation?.trim() ?? "";
  const [month,setMonth] = useState(todayMonth);
  const [phMovement, setPhMovement] = useState<PhMovement>("all");
  const [category,setCategory] = useState<Category>("PH");
  const [current,setCurrent] = useState<{ month: string; location: string; data: MonthlyReport }>();
  const [editing,setEditing] = useState<MonthlyReportLine>();
  const [revision,setRevision] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const data = current?.month === month && current.location === location ? current.data : undefined;
  const targetMonth = month + "-01";
  useEffect(() => {
    const ctrl = new AbortController();
    void supabase!.rpc("credit_month_report",{target_company:companyId,target_month:targetMonth,target_location:location || null}).abortSignal(ctrl.signal)
      .then(({data,error}) => {
        if (ctrl.signal.aborted) return;
        if (error) setError(error.message);
        else setCurrent({month,location,data});
      });
    return () => ctrl.abort();
  },[companyId,month,targetMonth,location,revision]);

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
      const params = new URLSearchParams({ month, report });
      if (location) params.set("location", location);
      if (report === "ph" && phMovement !== "all") params.set("ph_movement", phMovement);
      const response = await fetch(`${api}/v1/companies/${companyId}/credits/monthly-export?${params}`, {
        headers:{Authorization:`Bearer ${token}`},
      });
      if (!response.ok) { const body = await response.json().catch(() => null); throw new Error(body?.detail || "No se pudo exportar Excel."); }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a"); link.href=url; const suffix = report === "ph" && phMovement !== "all"
        ? phMovement === "credit" ? "-creditos" : "-retornos" : "";
      link.download=`${report.toUpperCase()}${suffix}-${month}.xlsx`; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url),1000);
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  const choices = new Map<string, string>();
  for (const value of [location, userLocation, ...(current?.month === month ? current.data.locations : [])]) {
    if (value?.trim() && !choices.has(locationKey(value))) choices.set(locationKey(value), value);
  }
  const locationOptions = [...choices.values()].sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
  const rows = data?.rows.filter((row) => {
    if (row.category !== category) return false;
    if (category !== "PH" || phMovement === "all") return true;
    const item = String(row.cells[5] ?? "").replace(/\s+/g, " ").toLowerCase();
    const credit = item.includes("inventory damage") || item.includes("inventory expired");
    return credit === (phMovement === "credit");
  }) ?? [];
  function changeMonth(value: string) {
    setMonth(value); setError(""); setEditing(undefined);
  }

  function moveYear(amount: number) {
    changeMonth(String(Number(month.slice(0, 4)) + amount).padStart(4, "0") + month.slice(4));
  }

  return <section aria-label={dashboard ? "Resumen de créditos" : "Reportes mensuales"}>
    <div className={styles.reportToolbar}>
      <div className={styles.monthPicker}>
        <Icon name="calendar" />
        <select aria-label="Mes" value={month.slice(5)} disabled={busy} onChange={(event) => changeMonth(`${month.slice(0, 4)}-${event.target.value}`)}>
          {Array.from({ length: 12 }, (_, index) => <option key={index} value={String(index + 1).padStart(2, "0")}>
            {new Intl.DateTimeFormat("es", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, index, 1)))}
          </option>)}
        </select>
        <button type="button" className="secondary" disabled={busy || Number(month.slice(0, 4)) <= 1} aria-label="Año anterior" onClick={() => moveYear(-1)}><Icon name="left" /></button>
        <strong>{month.slice(0, 4)}</strong>
        <button type="button" className="secondary" disabled={busy || Number(month.slice(0, 4)) >= 9999} aria-label="Año siguiente" onClick={() => moveYear(1)}><Icon name="right" /></button>
      </div>
      <label>Locación<select value={location} disabled={busy} onChange={(event) => {
        setSelectedLocation(event.target.value); setError(""); setEditing(undefined);
      }}>
        <option value="">Todas las locaciones</option>
        {locationOptions.map((value) => <option key={value} value={value}>{value}</option>)}
      </select></label>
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
        {category === "PH" && <label>Tipo<select value={phMovement} disabled={busy} onChange={(event) => {
          setPhMovement(event.target.value as PhMovement); setEditing(undefined);
        }}>
          <option value="all">Todos</option>
          <option value="credit">Crédito</option>
          <option value="return">Retorno</option>
        </select></label>}
        <button type="button" className="secondary" disabled={!data || busy} onClick={() => void download(midway(category) ? "midway" : "ph")}>
          <Icon name="download" /> Exportar Excel {midway(category) ? "Midway" : "PH"}
        </button>
      </>}
    </div>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p role="status">Cargando mes…</p>}
    {data && dashboard && <dl className={styles.creditMetrics}>
      <div><dt><Icon name="wallet" />Créditos</dt><dd>{data.credits}</dd></div>
      <div><dt><Icon name="invoice" />PH</dt><dd>{data.rows.filter(({category}) => category === "PH").length}</dd></div>
      <div><dt><Icon name="folder" />Midway</dt><dd>{data.rows.filter(({category}) => midway(category)).length}</dd></div>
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
      </table></div> : <p>Sin registros para el mes y la locación seleccionados.</p>}
    </>}
  </section>;
}
