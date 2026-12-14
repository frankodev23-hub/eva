"use client";

import { useEffect, useId, useState } from "react";
import { usePortalText } from "./account-menu";
import { supabase } from "./client";
import { accumulateCommercialPeriods } from "./commercial-trend-data.mjs";
import { ChartCard } from "./executive-components";

export function CommercialTrend({ company, day, filters, revision }: {
  company: string; day: string; filters: Record<string,string | number | null>; revision?: string | null;
}) {
  const t = usePortalText();
  const gradient = useId();
  const [mode,setMode] = useState<"daily"|"monthly">("daily");
  const [end,setEnd] = useState(day);
  const [point,setPoint] = useState("");
  const [result,setResult] = useState<{ key:string; rows:{ period:string;cents:number;invoices:number }[]; failed:boolean }>();
  const start = mode === "daily" ? end.slice(0,7)+"-01" : end.slice(0,4)+"-01-01";
  const key = JSON.stringify([company,start,end,mode,filters,revision]);
  useEffect(() => {
    if (!supabase) return;
    const controller = new AbortController();
    void supabase.rpc("eva_sales_trend", { c:company,first_day:start,last_day:end,filters,daily:mode==="daily" })
      .abortSignal(controller.signal).then(({data,error}) => {
        if (!controller.signal.aborted) setResult({ key,rows:data ?? [],failed:Boolean(error) });
      });
    return () => controller.abort();
  },[company,start,end,mode,filters,key]);
  const current = result?.key===key ? result : undefined;
  const series = accumulateCommercialPeriods(current?.rows ?? [],false);
  const max = Math.max(0,...series.map((row) => row.value));
  const min = Math.min(0,...series.map((row) => row.value));
  const span = max - min || 1;
  const axis = max / span * 100;
  const selected = series.find((row) => row.period===point) ?? series.at(-1);
  const points = series.map((row, index) => ({
    ...row,
    x: 3 + 94 * index / Math.max(series.length - 1, 1),
    y: 5 + 90 * (max - row.value) / span,
  }));
  const line = points.map(({x,y}) => `${x},${y}`).join(" ");
  const baseline = 5 + axis * .9;
  const currency = new Intl.NumberFormat(t("es-US","en-US"),{style:"currency",currency:"USD"});
  const date = new Intl.DateTimeFormat(t("es-US","en-US"),{timeZone:"UTC",...(mode==="daily"?{day:"numeric",month:"short"}:{month:"short"})});
  return <ChartCard className="eva-commercial-trend" title={t("Evolución comercial","Sales trend")}
    actions={<label>{t("Hasta","Through")} <input type="date" max={day} min="2025-01-01" value={end}
      onChange={(event)=>{if(event.target.value && event.target.value<=day) setEnd(event.target.value);}} /></label>}>
    <div className="executive-chart-period">
      {([["daily",t("Diaria","Daily")],["monthly",t("Mensual","Monthly")]] as const)
        .map(([id,label]) => <button type="button" className="secondary" key={id} aria-pressed={mode===id} onClick={() => setMode(id)}>{label}</button>)}
    </div>
    {!current ? <p role="status">{t("Consultando ventas…","Loading sales…")}</p> : current.failed ?
      <p role="status">{t("Ventas no disponibles para este período.","Sales are unavailable for this period.")}</p> : !selected ?
      <p role="status">{t("Sin ventas disponibles para mostrar.","No sales available to display.")}</p> : <>
      <p className="eva-trend-readout"><strong>{currency.format(selected.value/100)}</strong> · {date.format(new Date(selected.period+"T00:00Z"))}
        {series.length===1 && <small> · {t("Un período con ventas registradas","One period with recorded sales")}</small>}</p>
      <div className="executive-chart-scale">
        <span>{currency.format(max/100)}</span>
        {min < 0 && <span>{currency.format(min/100)}</span>}
      </div>
      {mode !== "monthly" && points.length > 1 ? <div className="executive-area">
        <div className="executive-area-plot">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity=".23"/><stop offset="1" stopColor="currentColor" stopOpacity=".02"/>
            </linearGradient></defs>
            <polygon points={`${points[0].x},${baseline} ${line} ${points.at(-1)!.x},${baseline}`} fill={`url(#${gradient})`}/>
            <path d={`M0 ${baseline} H100`} stroke="var(--border)" vectorEffect="non-scaling-stroke"/>
            <polyline points={line} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
          </svg>
          <div className="executive-area-points" aria-label={t("Importes por fecha","Amounts by date")}>
            {points.map((row) => <button key={row.period} type="button"
              aria-pressed={selected.period===row.period}
              aria-label={date.format(new Date(row.period+"T00:00Z"))+" · "+currency.format(row.value/100)}
              onClick={() => setPoint(row.period)}
              style={{"--point-x":`${row.x}%`,"--point-y":`${row.y}%`} as React.CSSProperties}/>)}
          </div>
        </div>
        <div className="executive-area-labels">
          <span>{date.format(new Date(points[0].period+"T00:00Z"))}</span>
          <span>{date.format(new Date(points.at(-1)!.period+"T00:00Z"))}</span>
        </div>
      </div> : <div className="eva-trend-scroll"><ol aria-label={t("Importes por fecha","Amounts by date")}>
        {series.map((row) => <li key={row.period}><button type="button" className="secondary"
          aria-pressed={selected.period===row.period} onClick={() => setPoint(row.period)}
          title={currency.format(row.value/100)} aria-label={date.format(new Date(row.period+"T00:00Z"))+" · "+currency.format(row.value/100)}>
          <i aria-hidden="true" style={{insetBlockStart:`${axis}%`}}/>
          <span style={{insetBlockStart:`${axis-Math.max(0,row.value)/span*100}%`,
            height:`${Math.abs(row.value)/span*100}%`}} data-negative={row.value<0}/>
        </button><small>{date.format(new Date(row.period+"T00:00Z"))}</small></li>)}
      </ol></div>}
    </>}
  </ChartCard>;
}
