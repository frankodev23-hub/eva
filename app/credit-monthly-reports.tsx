"use client";

import { OpsLoader } from "./ops-loader";
import { MidwayMaster } from "./midway-master";
import type { MidwayProduct } from "./midway";
import { ActionTooltip } from "./ui/action-tooltip";
import { useEffect, useState, type FormEvent } from "react";
import { api, message, supabase } from "./client";
import { Icon } from "./eva-icon";
import { WorkbenchChart } from "./workbench-chart";
import styles from "./credit-workspace.module.css";

type Cell = string | number | null;
type PhMovement = "all" | "credit" | "return";
type Category = "PH" | "GNA" | "Mix";
export type MonthlyReportLine = { key: string; category: Category; cells: Cell[]; read_only?: boolean; netsuite?: { location?: string | null } };
type ReferenceRow = { key: string; category: Category; product: string; upc: string; quantity: number; lot: string; expiry: string | null };
type AuditRow = { key: string; category: Category; product: string; expiry: string | null; lot: string | null; day: string | null; document: string | null; location: string | null; source: string };
type MonthlyReport = { credits: number; locations: string[]; rows: MonthlyReportLine[] };
const headings: Record<Category,string[]> = {
  PH: ["Sales Rep","Date","Document Number","Customer","Location: Name","Item: Name","Quantity","Description","Expired Date","Unit Price","Total"],
  GNA: ["UPC Code","Product Description","Ordered Cases","Delivered Cases","Lote","Exp Date","Billed Price","LOCACION","Total Claim"],
  Mix: ["UPC Code","Product Description","Ordered Cases","Delivered Cases","Lote","Exp Date","Billed Price","LOCACION","Total Claim"],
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

export function CreditMonthlyReports({ products, ready, companyId, token, dashboard, userLocation, onOpenReports, onOpenSaved }: {
  products: MidwayProduct[]; ready:boolean; companyId: string; token: string; dashboard: boolean; userLocation?: string | null;
  onOpenReports: () => void; onOpenSaved: () => void;
}) {
  const [selectedLocation, setSelectedLocation] = useState<string>();
  const [selectedLine, setSelectedLine] = useState<string>();
  const location = selectedLocation ?? userLocation?.trim() ?? "";
  const [month,setMonth] = useState(todayMonth);
  const [phMovement, setPhMovement] = useState<PhMovement>("all");
  const [category,setCategory] = useState<Category>("PH");
  const [current,setCurrent] = useState<{ month: string; location: string; data: MonthlyReport }>();
  const [editing,setEditing] = useState<MonthlyReportLine>();
  const [revision,setRevision] = useState(0);
  const [view,setView] = useState<"report" | "audit">("report");
  const [panel,setPanel]=useState<"master"|"records"|"compare">("master");
  const [audit,setAudit] = useState<AuditRow[]>();
  const [reference,setReference] = useState<ReferenceRow[]>([]);
  const [referenceError,setReferenceError] = useState("");
  const [auditError,setAuditError] = useState("");
  const [search,setSearch] = useState("");
  const [status,setStatus] = useState("all");
  const [expiryFilter,setExpiryFilter] = useState("");
  useEffect(() => {
    setAudit(undefined); setAuditError(""); setReference([]); setReferenceError("");
    if (dashboard || view !== "audit" || (category!=="PH" && panel!=="records")) return;
    const ctrl = new AbortController();
    void supabase!.rpc("credit_month_metadata_audit", {target_company:companyId,target_month:month+"-01",target_location:location || null}).abortSignal(ctrl.signal).then(({data,error}) => {
      if (ctrl.signal.aborted) return;
      if (error) setAuditError(error.message); else setAudit(data as AuditRow[]);
    });
    void supabase!.rpc("credit_month_midway_reference", {target_company:companyId,target_month:month+"-01",target_location:location || null}).abortSignal(ctrl.signal).then(({data,error}) => {
      if (ctrl.signal.aborted) return;
      if (error) setReferenceError(error.message); else setReference(data as ReferenceRow[]);
    });
    return () => ctrl.abort();
  },[companyId,month,location,revision,dashboard,view,panel,category]);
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
        else {
          const report = data as MonthlyReport;
          setCurrent({month,location,data:{...report, rows:report.rows.map(row =>
            midway(row.category) && row.cells.length===8
              ? {...row,cells:[...row.cells.slice(0,7),row.netsuite?.location??null,row.cells[7]]}
              : row)}});
        }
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
      if (report === "midway") params.set("category", category);
      if (location) params.set("location", location);
      if (report === "ph" && phMovement !== "all") params.set("ph_movement", phMovement);
      const response = await fetch(`${api}/v1/companies/${companyId}/credits/monthly-export?${params}`, {
        headers:{Authorization:`Bearer ${token}`},
      });
      if (!response.ok) { const body = await response.json().catch(() => null); throw new Error(body?.detail || "No se pudo exportar Excel."); }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a"); link.href=url; const suffix = report === "ph" && phMovement !== "all"
        ? phMovement === "credit" ? "-creditos" : "-retornos" : "";
      link.download=`${report === "midway" ? `MIDWAY-${category}` : "PH"}${suffix}-${month}.xlsx`; link.click();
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
  const auditRows = (audit ?? []).filter(r => r.category === category && (category !== "PH" || phMovement === "all" || rows.some(row => row.key === r.key)));
  const referenceRows = reference.filter(r => r.category === category);
  const complete = (r: AuditRow) => Boolean(r.expiry?.trim() && (r.category === "PH" || r.lot?.trim()));
  const visibleAudit = auditRows.filter(r => (status === "all" || complete(r) === (status === "complete")) &&
    (!expiryFilter || r.expiry?.includes(expiryFilter)) &&
    [r.product,r.lot,r.document,r.location].some(v => String(v ?? "").toLowerCase().includes(search.toLowerCase())));
  function changeMonth(value: string) {
    setMonth(value); setError(""); setEditing(undefined); setSelectedLine(undefined);
  }

  function moveYear(amount: number) {
    changeMonth(String(Number(month.slice(0, 4)) + amount).padStart(4, "0") + month.slice(4));
  }

  const counts = { PH: 0, GNA: 0, Mix: 0 };
  for (const row of data?.rows ?? []) counts[row.category] += 1;
  const sample = data?.rows.slice(0, 5) ?? [];
  const selected = sample.find(({ key }) => key === selectedLine);
  const detailColumns = selected?.category === "PH" ? [2, 3, 4, 6, 8, 10] : [0, 2, 3, 4, 5, 8];

  function openReport(selected: Category) {
    setCategory(selected); setView("report"); setPhMovement("all"); setEditing(undefined);
    onOpenReports();
  }

  return <section aria-label={dashboard ? "Resumen de créditos" : "Reportes mensuales"}>
    <div className={dashboard ? styles.summaryFilters : styles.reportToolbar}>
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
        setSelectedLocation(event.target.value); setError(""); setEditing(undefined); setSelectedLine(undefined);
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
        <button type="button" className="secondary" aria-pressed={view === "audit"} onClick={() => {setView(view === "audit" ? "report" : "audit"); setEditing(undefined);}}>{view === "audit" ? "Volver al reporte" : "Vencimientos y lotes"}</button>
        <button type="button" className="secondary" disabled={!data || busy} onClick={() => void download(midway(category) ? "midway" : "ph")}>
          <Icon name="download" /> Exportar Excel {midway(category) ? `Midway · ${category}` : "PH"}
        </button>
      </>}
    </div>
    {error && <p role="alert">{error}</p>}
    {!dashboard && !data && !error && <OpsLoader variant="table">Cargando mes…</OpsLoader>}
    {dashboard && <div className={styles.overview}>
      <section className={styles.summaryPane} aria-label="Líneas del período">
        <div className={styles.paneHeading}>
          <h2><Icon name="invoice" /> Líneas del período</h2>
          {data && <span className={styles.count}>{data.rows.length}</span>}
        </div>
        {sample.length ? <ul className={styles.reportSample}>
          {sample.map((row) => <li key={row.key}>
            <span className={styles.category}>{row.category === "PH" ? "PH" : `Midway · ${row.category}`}</span>
            <div><strong>{row.category === "PH" ? row.cells[7] || row.cells[5] || "—" : row.cells[1] || "—"}</strong>
              <small>{row.category === "PH" ? [row.cells[2], row.cells[3]].filter(Boolean).join(" · ") || "—" : row.cells[7] || "—"}</small></div>
            <button type="button" className="secondary" aria-pressed={selected?.key === row.key} onClick={() => setSelectedLine(row.key)}
              aria-label={`Ver detalle de ${row.category === "PH" ? row.cells[7] || row.cells[5] || "la línea" : row.cells[1] || "la línea"}`}><Icon name="view" /></button>
          </li>)}
        </ul> : <p className={styles.reportEmpty} role={!data && !error ? "status" : undefined}>{data ? "No hay líneas para el período y la locación seleccionados." : error ? "El detalle del período no está disponible." : "Consultando el período…"}</p>}
        <button type="button" className="secondary" onClick={onOpenReports}><Icon name="sales" />Ver reportes mensuales</button>
      </section>
      <div className={styles.overviewSide}>
        {selected && <section className={styles.summaryPane} aria-label="Detalle de línea">
          <div className={styles.paneHeading}><h2><Icon name="view" /> {reportLabels[selected.category]}</h2>
            <button type="button" className="secondary" aria-label="Cerrar detalle" onClick={() => setSelectedLine(undefined)}><Icon name="close" /></button>
          </div>
          <dl className="eva-document-fields">
            {detailColumns.map((column) => <div key={column}><dt>{headings[selected.category][column]}</dt>
              <dd>{selected.cells[column] ?? "—"}</dd></div>)}
          </dl>
          <button type="button" className="secondary" onClick={() => openReport(selected.category)}><Icon name="sales" />Abrir reporte</button>
        </section>}
        <section className={styles.summaryPane}>
          <div className={styles.paneHeading}><h2><Icon name="wallet" /> Créditos del período</h2><strong className={styles.count}>{data?.credits ?? "—"}</strong></div>
          <button type="button" className="secondary" onClick={onOpenSaved}><Icon name="folder" />Abrir créditos guardados</button>
        </section>
        <section className={styles.summaryPane}>
          <div className={styles.paneHeading}><h2><Icon name="sales" /> Reportes por categoría</h2></div>
          <WorkbenchChart title="Líneas por categoría"
            items={data ? [{ label: "PH", value: counts.PH }, { label: "Midway GNA", value: counts.GNA }, { label: "Midway Mix", value: counts.Mix }] : []} />
          <div className={styles.reportLinks}>
            {(Object.keys(reportLabels) as Category[]).map((item) => <button key={item} type="button" className="secondary" onClick={() => openReport(item)}>
              <span>{reportLabels[item]}</span><strong>{data ? counts[item] : "—"}</strong><Icon name="right" />
            </button>)}
          </div>
        </section>
      </div>
    </div>}
    {!dashboard && view === "audit" && <>
      {category!=="PH" && <div className={styles.reportToolbar} role="group" aria-label="Vistas de Midway">
        {([["master","Catálogo maestro"],["records","Registros EVA"],["compare","Conciliación"]] as const).map(([key,label])=>
          <button key={key} type="button" className="secondary" aria-pressed={panel===key} onClick={()=>setPanel(key)}>{label}</button>)}
      </div>}
      {category!=="PH" && panel!=="records" ? <MidwayMaster key={[companyId,month,location,category,panel,revision].join("|")}
        companyId={companyId} month={month} location={location} category={category} products={products} ready={ready}
        comparison={panel==="compare"} revision={revision}/> : <>
      <header className={styles.reportHeading}><h3>Registros EVA · {reportLabels[category]}</h3></header>
      <p>Líneas del reporte conciliado, con los mismos filtros que Excel. Los registros del archivo original se muestran por separado para contrastar lotes y vencimientos. PH no requiere lote.</p>
      <div className={styles.reportToolbar}>
        <label>Buscar producto, lote o documento<input value={search} onChange={e => setSearch(e.target.value)} /></label>
        <label>Vencimiento (fecha o mes)<input placeholder="2026-11 o 11/26" value={expiryFilter} onChange={e => setExpiryFilter(e.target.value)} /></label>
        <label>Estado<select value={status} onChange={e => setStatus(e.target.value)}><option value="all">Todos</option><option value="complete">Completos</option><option value="missing">Información faltante</option></select></label>
      </div>
      {auditError ? <p role="alert">{auditError}</p> : !audit ? <OpsLoader variant="table">Cargando registros EVA…</OpsLoader> : <>
        <p>{auditRows.length} registros · {auditRows.filter(complete).length} completos · {auditRows.filter(r => !complete(r)).length} incompletos · {visibleAudit.length} visibles</p>
        <div className="table-scroll"><table><thead><tr>{["Producto","Vencimiento","Lote","Fecha crédito","Documento","Locación","Origen","Estado"].map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{visibleAudit.map(r => <tr key={r.key}><td>{r.product}</td><td>{r.expiry || "Sin registrar"}</td><td>{r.category === "PH" ? "No aplica" : r.lot || "Sin registrar"}</td><td>{r.day || "—"}</td><td>{r.document || "—"}</td><td>{r.location || "—"}</td><td>{r.source}</td><td>{complete(r) ? "Completo" : "Incompleto"}</td></tr>)}</tbody></table></div>
        {!visibleAudit.length && <p>No hay registros para estos filtros.</p>}
        {referenceError && <p role="alert">{referenceError}</p>}
        {referenceRows.length > 0 && <><h3>Archivo original de retornos NJ · {referenceRows.length} líneas</h3>
          <p>Coincidencia por producto, cantidad, lote y vencimiento; una línea consolidada puede sumar varias líneas originales. Para Mix NJ de noviembre 2026 se usa el archivo original más los créditos EVA del día 30; no se incluyen líneas adicionales de NetSuite sin verificar.</p>
          <div className="table-scroll"><table><thead><tr>{["Producto","UPC","Cantidad","Lote","Vencimiento","Coincidencia en reporte"].map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{referenceRows.map(r => {
            const monthKey = (v: string | null) => { const m = v?.match(/^(\d{1,2})\/(\d{2}|\d{4})$/); return m ? `${m[2].length === 2 ? "20" : ""}${m[2]}-${m[1].padStart(2,"0")}` : v?.slice(0,7); };
            const matches = rows.filter(row => String(row.cells[0] ?? "").replace(/^0+/, "") === r.upc.replace(/^0+/, "") && Number(row.cells[2]) === r.quantity && String(row.cells[4] ?? "").trim().toUpperCase() === r.lot.toUpperCase() && Boolean(r.expiry) && monthKey(String(row.cells[5] ?? "")) === monthKey(r.expiry));
            return <tr key={r.key}><td>{r.product}</td><td>{r.upc}</td><td>{r.quantity}</td><td>{r.lot}</td><td>{r.expiry || "Sin registrar"}</td><td>{!r.expiry ? "Fecha faltante en origen" : matches.length === 1 ? "Coincidencia" : matches.length > 1 ? "Varias coincidencias" : "Sin coincidencia exacta"}</td></tr>;
          })}</tbody></table></div></>}

      </>}
      </>}
    </>}
    {!dashboard && view === "report" && data && <>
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
          <td><ActionTooltip label={row.read_only ? "Editar en el crédito original; fila consolidada" : undefined}><button type="button" className="secondary" aria-label="Editar vencimiento o lote"
            disabled={row.read_only} onClick={() => { setError(""); setEditing(row); }}><Icon name="edit" /></button></ActionTooltip></td>
        </tr>)}</tbody>
      </table></div> : <p>Sin registros para el mes y la locación seleccionados.</p>}
    </>}
  </section>;
}
