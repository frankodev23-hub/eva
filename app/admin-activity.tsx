"use client";

import {useEffect,useState} from "react";
import {supabase} from "./client";

type Metrics={
 capacity?:{database_bytes:number;assumed_limit_bytes:number;used_percent:number;state:string};
 sync:string|null;queue:number;pending:number;incidents:number;evaluated:number;imports:number;rows:number|null;
 reconciliation?:{at:string;different:number;matched:number};
 aging:Record<string,number>|null;credits:number|null;
};
const dollars=(n:number)=>n.toLocaleString("en-US",{style:"currency",currency:"USD"});
const date=(value?:string|null)=>value?new Date(value).toLocaleString("es-US",{timeZone:"America/New_York"}):"—";
const gb=(value:number)=>(value/1e9).toFixed(2)+" GB";

export function AdminActivity({company,infrastructure=false}:{company:string;infrastructure?:boolean}){
 const [state,setState]=useState<{id:string;metrics:Metrics|null}>();
 useEffect(()=>{
   if(!company||!supabase)return;
   const abort=new AbortController();
   function refresh(){
     if(document.hidden)return;
     void supabase!.rpc("eva_admin_activity",{c:company}).abortSignal(abort.signal).then(({data,error})=>{
       if(!abort.signal.aborted)setState({id:company,metrics:error?null:data});
     });
   }
   const initial=setTimeout(refresh,850);
   const timer=setInterval(refresh,180000);
   return ()=>{clearTimeout(initial);clearInterval(timer);abort.abort()};
 },[company]);
 if(state?.id!==company||!state.metrics)return null;
 const m=state.metrics, cap=m.capacity;
 const items=[
   ["Última publicación · NY",date(m.sync)],["Importaciones hoy",m.imports],["Registros recibidos",m.rows],
   ["Solicitudes financieras",m.queue],["Proyecciones pendientes",m.pending],["Incidentes abiertos",m.incidents],
   ["Balances coincidentes",m.reconciliation?.matched],["Diferencias",m.reconciliation?.different],
   ["Control de balances · NY",date(m.reconciliation?.at)],["Clientes con pagos evaluados",m.evaluated],
   ...(infrastructure&&cap?[
    ["Base de datos",gb(cap.database_bytes)],["Margen del presupuesto operativo",gb(Math.max(0,cap.assumed_limit_bytes-cap.database_bytes))],
    ["Uso del presupuesto",cap.used_percent+"% · "+(cap.state==="ok"?"Normal":cap.state==="warning"?"Advertencia":"Límite")]
   ]:[["Créditos abiertos observados",m.credits==null?"—":dollars(m.credits)]])
 ];
 const peak=Math.max(1,...Object.values(m.aging??{}));
 return <section className="my-4 grid min-w-0 gap-3 rounded-xl border border-border bg-card p-3 text-card-foreground">
  <h2 className="m-0 text-base font-semibold">{infrastructure?"Infraestructura y coordinación":"Actividad y control financiero"}</h2>
  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
    {items.map(([label,value],index)=><div data-signal={["system","system","system","pending","pending","alert","success","alert","system","commercial","credit"][index]??"system"} key={label} className="min-w-0"><span className="block text-xs text-muted-foreground">{label}</span>
      <strong className="eva-kpi-value break-words text-sm tabular-nums">{value??"—"}</strong></div>)}
  </div>
  {!infrastructure&&m.aging&&<>
   <strong className="text-sm">Facturas abiertas observadas · días de atraso</strong>
   {["Al día","1–30","31–60","61–90","91+","Sin fecha"].map(key=>{
      const amount=m.aging?.[key];
      return amount==null?null:<div key={key} className="grid grid-cols-[5em_1fr_auto] items-center gap-2 text-xs">
        {key}<span className="eva-track-sales"><span className="block h-2 rounded" data-signal={key==="Al día"?"success":key==="1–30"?"pending":key==="Sin fecha"?"system":"alert"} style={{background:"var(--signal)",width:100*amount/peak+"%"}}/></span>{dollars(amount)}
      </div>;
    })}
  </>}
 </section>;
}
