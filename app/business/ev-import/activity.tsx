"use client";

import {useState} from "react";

export type ActivityPoint={h:string;ok:number;errors:number;records:number|null;volume:number|null};
export function Activity({series}:{series:ActivityPoint[]|null}){
 const [hourly,setHourly]=useState(false);
 const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/New_York"}).format(new Date());
 const buckets=new Map<string,ActivityPoint>();
 for(const row of series??[]){
   if(hourly&&!row.h.startsWith(today))continue;
   const label=hourly?row.h.slice(11,16):row.h.slice(5,10);
   const old=buckets.get(label);
   const add=(a:number|null|undefined,b:number|null)=>a==null?b:b==null?a:a+b;
   buckets.set(label,{h:label,ok:(old?.ok??0)+row.ok,errors:(old?.errors??0)+row.errors,
    records:add(old?.records,row.records),volume:add(old?.volume,row.volume)});
 }
 const rows=Array.from(buckets.values());
 return <section className="ev-panel">
 <h2>Actividad de importación</h2>
 <select aria-label="Intervalo de actividad" value={hourly?"hour":"day"} onChange={e=>setHourly(e.target.value==="hour")}>
 <option value="day">Últimos siete días</option><option value="hour">Hoy por hora · Nueva York</option>
 </select>
 {!rows.length?<p>{series?"Sin ejecuciones finalizadas en este intervalo.":"Historial no disponible."}</p>:
 <div className="mt-3 grid gap-4 lg:grid-cols-2">
 {([["ok","Capturas validadas e históricas"],["errors","Fallidas"],["records","Registros recibidos"],["volume","Bytes recibidos"]] as const).map(([key,title])=>{
  const peak=Math.max(1,...rows.map(row=>row[key]??0));
  return <div key={key}><strong>{title}</strong>{rows.map(row=>
  <div key={row.h} className="grid grid-cols-[4em_1fr_auto] items-center gap-2 py-1 text-xs tabular-nums">
   {row.h}<span className="rounded bg-muted"><span className={key==="errors"?"block h-2 rounded bg-destructive":"block h-2 rounded bg-primary"} style={{width:((row[key]??0)/peak*100)+"%"}}/></span>
   {row[key]?.toLocaleString("es")??"—"}
  </div>)}</div>
 })}
 </div>}
 </section>;
}
