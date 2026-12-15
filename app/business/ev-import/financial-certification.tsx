"use client";

import {useCallback,useEffect,useState} from "react";
import {supabase} from "../../client";

type Certification = {
  last?: {started_at:string;finished_at:string|null;documents:number|null;reasons:string[];certified_at:string|null;
    reliability?:"provisional"|"reconciled"|"certified"};
  next?:string;
  last_certified?:string;
  evaluable:number;
  last_valid?:string;
  last_rejection?:{at:string;message:string};
  activated_at?:string;
  evaluated?:number;
};
const timestamp=(value?:string|null)=>value?new Intl.DateTimeFormat("es-US",{dateStyle:"short",timeStyle:"short",timeZone:"America/New_York"}).format(new Date(value)):"—";
const labels:Record<string,string>={
  missing_capture:"Falta una descarga o su manifiesto.",
  captures_differ:"Cambió el conjunto de facturas durante la captura.",
  source_total_unverified:"El contador de NetSuite no coincide o no está disponible.",
  control_changed:"Cambió el reporte de control durante el turno.",
  published_rows_differ:"La publicación no coincide con las descargas.",
  location_totals_differ:"Los importes por locación no coinciden.",
  unresolved_missing_documents:"Existen documentos ausentes pendientes de justificar.",
  independent_attestation_pending:"Pendiente de evidencia independiente de alcance, moneda y corte.",
};

export function FinancialCertification({enabled}:{enabled:boolean}){
  const [company,setCompany]=useState<string>();
  const [status,setStatus]=useState<Certification>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const update=useCallback(async(requestNow=false)=>{
    if(!supabase)return;
    try{
      let c=company;
      if(!c){
        const lookup=await supabase.from("companies").select("id").eq("netsuite_account","5616726").ilike("name","cad import inc").maybeSingle();
        if(lookup.error||!lookup.data)return;
        c=lookup.data.id;
      }
      if(!c)return;
      const result=await supabase.rpc("eva_open_cert_status",{c,request_now:requestNow});
      if(result.error){if(result.error.code!=="PGRST202"||requestNow)throw result.error;return;}
      const supervision=await supabase.rpc("eva_documentary_status",{c});
      if(supervision.error&&supervision.error.code!=="PGRST202")throw supervision.error;
      setCompany(c);setStatus({...result.data,...(supervision.data??{})});setError("");
    }catch{setError("No se pudo consultar la certificación.");}
  },[company]);
  useEffect(()=>{
    void update();
    const interval=window.setInterval(()=>{if(!document.hidden)void update();},30000);
    return ()=>window.clearInterval(interval);
  },[update]);
  if(!status)return null;
  const last=status.last;
  const interrupted=last&&!last.finished_at&&Date.now()-Date.parse(last.started_at)>300000;
  const seconds=last?.finished_at?Math.round((Date.parse(last.finished_at)-Date.parse(last.started_at))/1000):null;
  const entries=[
    ["Último intento",timestamp(last?.started_at)],["Última certificación válida",timestamp(status.last_certified)],
    ["Próximo intento",timestamp(status.next)],["Documentos verificados",last?.documents??"—"],
    ["Tiempo de ejecución",seconds==null?"—":seconds+" s"],["Clientes evaluables",status.evaluable],
  ];
  return <section className="ev-panel" aria-label="Certificación financiera">
    <h2>Certificación financiera</h2>
    <p role="status">{last?.certified_at?"Certificado":last?.reliability==="reconciled"?"Conciliado · certificación pendiente":last?.finished_at?"Provisional":interrupted?"Intento sin evidencia registrada":last?"En curso o pendiente de evidencia":"Sin intentos"}</p>
    <dl className="ev-metrics">{entries.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {status.last_rejection&&<p>?ltimo rechazo ? {timestamp(status.last_rejection.at)} ? {status.last_rejection.message}</p>}
    {!!last?.reasons?.length&&<ul>{last.reasons.map(reason=><li key={reason}>{labels[reason]??reason}</li>)}</ul>}
    <button type="button" disabled={!enabled||busy} onClick={async()=>{setBusy(true);try{await update(true);}finally{setBusy(false);}}}>
      Ejecutar certificación ahora
    </button>
    {error&&<p role="alert">{error}</p>}
  </section>;
}
