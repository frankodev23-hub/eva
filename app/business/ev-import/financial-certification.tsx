"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import {supabase} from "../../client";

type Certification = {
  last?: {started_at:string;finished_at:string|null;documents:number|null;reasons:string[];certified_at:string|null;
    reliability?:"provisional"|"reconciled"|"certified"};
  next?:string;
  last_certified?:string;
  evaluable:number;
  last_valid?:string|null;
  last_rejection?:{at:string;message:string};
  activated_at?:string;
  evaluated?:number;
  capacity?:{state:"ok"|"warning"|"stop";used_percent:number};
  commercial?:{observed_at?:string;current_covered?:boolean};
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

type WorkerState={lastWakeAt?:number;alarmAt?:number;coordinator?:string;extensionVersion?:string;financeRetry?:{at:number;count:number;source:string};financeProbe?:{at:number;accepted:boolean};mode?:string;activity?:{source:string}|null;problem?:{message:string}|null};
const instant=(ms?:number)=>ms?timestamp(new Date(ms).toISOString()):"—";
const required=["customerBalances","invoices","creditMemos","payments","paymentApplications","openInvoices","openCreditMemos","unappliedPayments"];
export function FinancialCertification({enabled,worker,sources}:{enabled?:boolean;worker?:WorkerState|null;sources?:{source:string;published_at:string|null}[]}){
  const [checked,setChecked]=useState<number>();
  const [company,setCompany]=useState<string>();
  const [status,setStatus]=useState<Certification>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const legacyOperations=useRef(false);
  const update=useCallback(async(requestNow=false)=>{
    if(!supabase)return;
    try{
      let c=company;
      if(!c){
        const lookup=await supabase.from("companies").select("id").eq("netsuite_account","5616726").ilike("name","cad import inc").maybeSingle();
        if(lookup.error||!lookup.data)throw Error("CAD");
        c=lookup.data.id;
      }
      if(!c)return;
      const result=await supabase.rpc("eva_open_cert_status",{c,request_now:requestNow});
      if(result.error)throw result.error;
      const supervision=await supabase.rpc("eva_documentary_status",{c});
      if(supervision.error&&supervision.error.code!=="PGRST202")throw supervision.error;
      let capacityStatus: Pick<Certification,"capacity"|"commercial">={};
      let operationsFailed=false;
      if(!legacyOperations.current){
        const operations=await supabase.rpc("eva_sync_operations_status",{c});
        if(operations.error?.code==="PGRST202")legacyOperations.current=true;
        else if(operations.error)operationsFailed=true;
        else capacityStatus=operations.data??{};
      }
      if(legacyOperations.current){
        const commercial=await supabase.rpc("eva_sales_live_status",{target_company:c});
        operationsFailed=Boolean(commercial.error);
        if(!commercial.error)capacityStatus={commercial:commercial.data??undefined};
      }
      setChecked(Date.now());
      setCompany(c);
      setStatus({...result.data,...(supervision.data??{}),...capacityStatus});
      setError(operationsFailed?"No se pudo consultar el estado de sincronización.":"");
    }catch{setError("No se pudo consultar la certificación.");}
  },[company]);
  useEffect(()=>{
    void update();
    const interval=window.setInterval(()=>{if(!document.hidden)void update();},30000);
    return ()=>window.clearInterval(interval);
  },[update]);
  if(!status)return error?<p role="alert">{error}</p>:null;
  const last=status.last;
  const interrupted=last&&!last.finished_at&&Date.now()-Date.parse(last.started_at)>300000;
  const seconds=last?.finished_at?Math.round((Date.parse(last.finished_at)-Date.parse(last.started_at))/1000):null;
  const capacity=status.capacity;
  const capacityLabel=capacity
    ? `${capacity.used_percent}% · ${{ok:"Normal",warning:"Advertencia",stop:"Detenida"}[capacity.state]}`
    : "—";
  const commercial=status.commercial;
  const now=Date.now();
  const late=status.next?Math.ceil((now-Date.parse(status.next))/60000):0;
  const pending=required.filter(name=>{
    const when=sources?.find(row=>row.source===name)?.published_at;
    return !when||now-Date.parse(when)>600000;
  });
  const latest=sources?.filter(row=>row.published_at&&required.includes(row.source)).sort((a,b)=>Date.parse(b.published_at!)-Date.parse(a.published_at!))[0];
  const entries=[
    ["Extensión",worker?[worker.extensionVersion,worker.coordinator??"Coordinador sin verificar"].join(" · "):"Sin conexión"],
    ["Último despertar",instant(worker?.lastWakeAt)],["Alarma de Chrome",instant(worker?.alarmAt)],
    ["Programador",!worker?"Sin lectura":!enabled?"Pausado":worker.problem?.message??(worker.activity?.source||(!worker.lastWakeAt||now-worker.lastWakeAt>120000?"Sin actividad reciente":"Respuesta reciente"))],
    ["Última solicitud de turno",worker?.financeProbe?instant(worker.financeProbe.at)+(worker.financeProbe.accepted?" · concedido":" · sin reserva"):"Sin telemetría"],
    ["Último reintento de descarga",worker?.financeRetry?worker.financeRetry.source+" · "+worker.financeRetry.count+" · "+instant(worker.financeRetry.at):"Sin telemetría"],
    ["Última publicación financiera",latest?latest.source+" · "+timestamp(latest.published_at):"Sin lectura"],
    ["Fuentes sin publicación en 10 min",!sources?"Sin lectura":pending.join(", ")||"Ninguna"],
    ["Panel actualizado",instant(checked)],
    ["Automatización en este navegador",enabled===undefined?"—":enabled?"Habilitada":"Pausada"],
    ["Capacidad actual",capacityLabel],
    ["Sincronización comercial",commercial?.current_covered===undefined?"—":commercial.current_covered?"Al día":"Cobertura pendiente"],
    ["Última observación comercial",timestamp(commercial?.observed_at)],
    ["Último inicio de conciliación",timestamp(last?.started_at)],["Última certificación válida",timestamp(status.last_certified)],
    ["Última conciliación válida",timestamp(status.last_valid)],["Elegible desde",timestamp(status.next)],["Documentos verificados",last?.documents??"—"],
    ["Tiempo de ejecución",seconds==null?"—":seconds+" s"],["Clientes evaluables",status.evaluable],["EVA Score v2",status.activated_at?"Activo":status.evaluated===undefined?"—":"Inactivo"],["Clientes evaluados",status.evaluated??"—"],
  ];
  return <section className="ev-panel" aria-label="Certificación financiera">
    <h2>Certificación financiera</h2>
    <p role="status">{last?.certified_at?"Certificado":last?.reliability==="reconciled"?"Conciliado · certificación pendiente":last?.finished_at?"Provisional":interrupted?"Intento sin evidencia registrada":last?"En curso o pendiente de evidencia":"Sin intentos"}</p>
    {late>0&&<p role="alert">Conciliación vencida hace {late} min. {worker?.mode==="intensive"?"Modo intensivo en curso.":worker?.coordinator!=="hf3.1"?"Verifica la actualización de la extensión CAD.":"Esperando un turno y evidencia compatible."}</p>}
    <dl className="ev-metrics">{entries.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {status.last_rejection&&<p>Último rechazo · {timestamp(status.last_rejection.at)} · {status.last_rejection.message}</p>}
    {!!last?.reasons?.length&&<ul>{last.reasons.map(reason=><li key={reason}>{labels[reason]??reason}</li>)}</ul>}
    <button type="button" disabled={!enabled||busy} onClick={async()=>{setBusy(true);try{await update(true);}finally{setBusy(false);}}}>
      Ejecutar certificación ahora
    </button>
    {error&&<p role="alert">{error}</p>}
  </section>;
}
