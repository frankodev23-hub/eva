import { useEffect, useState } from "react";
import { usePortalText } from "./account-menu";
import { supabase } from "./client";
import { Icon } from "./eva-icon";
import { WorkbenchChart } from "./workbench-chart";

const sources = ["salesDetails", "salesOrders", "fulfillments"] as const;
type Source = typeof sources[number];
type MonthlyVolume = { month: string; source: Source; document_count: number; days_confirmed: number };

export function CompactSalesHistory({ companyId }: { companyId: string }) {
  const t = usePortalText();
  const [year, setYear] = useState(2020);
  const [source, setSource] = useState<Source>("salesDetails");
  const [revision, setRevision] = useState(0);
  const request = JSON.stringify([companyId, year, revision]);
  const [result, setResult] = useState<{ request: string; rows: MonthlyVolume[]; error?: string }>();
  const current = result?.request === request ? result : undefined;
  const labels = {
    salesDetails: t("Detalles de venta", "Sales detail documents"),
    salesOrders: t("Órdenes de venta", "Sales orders"),
    fulfillments: t("Entregas", "Fulfillments"),
  };
  const locale = t("es-US", "en-US");
  const monthName = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  const number = new Intl.NumberFormat(locale);
  const months = [...new Set(current?.rows.map(({ month }) => month) ?? [])];
  const byMonthAndSource = new Map(current?.rows.map((row) => [`${row.month}:${row.source}`, row]));
  const currentYear = Number(new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: "America/New_York" }).format(new Date()));

  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("ev_compact_monthly_volume", { target_company: companyId, target_year: year })
      .abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (!controller.signal.aborted) setResult({ request, rows: data ?? [], error: error?.message });
      });
    return () => controller.abort();
  }, [companyId, year, request]);

  return <section className="card" aria-busy={!current}>
    <div className="eva-dashboard-heading"><h2>{t("Histórico compacto", "Compact history")}</h2></div>
    <div className="row">
      <label>{t("Año", "Year")} <select value={year} onChange={(event) => setYear(Number(event.target.value))}>
        {Array.from({ length: Math.max(1,currentYear - 2024) }, (_, i) => 2020 + i).map((item) => <option key={item}>{item}</option>)}
      </select></label>
      <label>{t("Gráfico", "Chart")} <select value={source} onChange={(event) => setSource(event.target.value as Source)}>
        {sources.map((item) => <option key={item} value={item}>{labels[item]}</option>)}
      </select></label>
      <button type="button" className="secondary" disabled={!current} onClick={() => setRevision((value) => value + 1)}>
        <Icon name="refresh" />{t("Volver a consultar", "Reload saved data")}
      </button>
    </div>
    {!current ? <p role="status">{t("Consultando registros guardados…", "Reading saved records…")}</p>
      : current.error ? <p className="eva-feedback" role="alert">{current.error}</p> : <>
        <WorkbenchChart title={labels[source]} format={(value) => number.format(value)}
          items={current.rows.filter((row) => row.source === source && (row.days_confirmed > 0 || row.document_count > 0))
            .map((row) => ({ label: monthName.format(new Date(row.month + "T00:00:00Z")), value: row.document_count }))} />
        <div className="table-scroll"><table>
          <caption>{t("Documentos y días confirmados por fuente", "Documents and confirmed days by source")}</caption>
          <thead><tr><th scope="col">{t("Mes", "Month")}</th>{sources.map((item) => <th scope="col" key={item}>{labels[item]}</th>)}</tr></thead>
          <tbody>{months.map((month) => <tr key={month}>
            <th scope="row">{monthName.format(new Date(month + "T00:00:00Z"))}</th>
            {sources.map((item) => {
              const row = byMonthAndSource.get(`${month}:${item}`);
              return <td key={item}>
                {row && (row.days_confirmed || row.document_count) ? number.format(row.document_count) : "—"}
                <br /><small>{number.format(row?.days_confirmed ?? 0)} {t("días confirmados", "confirmed days")}</small>
              </td>;
            })}
          </tr>)}</tbody>
        </table></div>
      </>}
  </section>;
}
