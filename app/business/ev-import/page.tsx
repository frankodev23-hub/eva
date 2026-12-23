"use client";
import { meetsCadMinimum, minimumCadVersion } from "./cad-version";
import {demoMode,demoWarning} from "../../demo-read";
import {AdminActivity} from "../../admin-activity";
import {Activity,type ActivityPoint} from "./activity";
import {FinancialCertification} from "./financial-certification";
import "./console.css";
import {OpenFinancial} from "./open-financial";
import {CompactHistory} from "./compact-history";
import {useEffect,useRef,useState} from 'react';
import {supabase} from '../../client';
import {requestNetSuite} from '../../netsuite-bridge';
import {confirmOperation} from '../../operation-feedback';
import {InternalTab} from '../../internal-tab';
type Check={checked_at:string;total:number;matched:number;different:number;missing:number;invalid:number;absolute:number;pending_documents:number;consecutive_discrepancies:number;oldest_source:string;generation?:{id:string;compatible:boolean;reason:string;source_cutoff_verified:boolean;sources:Record<string,{published_at:string;date_to:string|null}>}};
type Status={receipts?:Record<string,{attempt?:number;download?:number;changed?:number;pending?:number;error?:string|null}>;alarmAt?:number;coordinator?:string;extensionVersion?:string;financeRetry?:{at:number;count:number;source:string};financeProbe?:{at:number;accepted:boolean};lastWakeAt?:number;problem?:{phase:string;message:string;retryAt:number|null;requiresAction?:boolean;reauthRequired?:boolean}|null;pausePending?:boolean;controlVersion?:number;mode?:string;netSuiteSession?:string;sessionChecked?:number;historyEnabled?:boolean;historyResult?:{message:string;range?:{window_from:string;window_to:string};progress?:{source:string;confirmed:number;blocks:number;rows:number}[]};waitUntil?:number;activity?:{source:string;phase:string;started:number;phaseStarted:number}|null;sources?:string[];enabled:boolean;running:boolean;log:string[];due:Record<string,number>};
type Monitor={sources:{source:string;interval_minutes:number;published_at:string|null;latest_status:string|null;latest_rows:number|null;closed_day:string|null;result:Record<string,unknown>|null}[];lease_expires:string|null;checked_at:string};
const names:Record<string,string>={history:'Importación histórica',openInvoices:'Facturas abiertas · 2883',openCreditMemos:'Créditos abiertos · 2884',customerBalances:'Saldos de clientes',customers:'Clientes',invoices:'Facturas',creditMemos:'Notas de crédito',payments:'Pagos',paymentApplications:'Aplicaciones de pagos',unappliedPayments:'Pagos no aplicados',salesDetails:'Ventas',salesOrders:'Órdenes de venta',fulfillments:'Despachos',items:'Productos',inventory:'Inventario'};
const fmt=(v:string|number|null|undefined)=>{if(!v)return '—';const d=new Date(v);return Number.isNaN(d.getTime())?'—':new Intl.DateTimeFormat('es-US',{timeZone:'America/New_York',day:'2-digit',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true}).format(d).replace(/, (?=\d{1,2}:)/,' · ');};
const logText=(line:string)=>line.replace(/^\d{4}-\d{2}-\d{2}T\S+Z/,v=>fmt(v));
export default function Page() {
 const [access,setAccess]=useState<"checking"|"allowed"|"denied">("checking");
 useEffect(() => {
  if (!supabase) { setAccess("denied"); return; }
  const client=supabase;
  let attempt=0;
  let active=true;
  async function verify() {
   const request=++attempt;
   setAccess("checking");
   const {data:companies,error}=await client.from("companies").select("id").eq("netsuite_account","5616726").ilike("name","cad import inc");
   const allowed=!error&&companies?.length===1
    ? await client.rpc("eva_admin_can_view_sync",{c:companies[0].id}) : null;
   if (active&&request===attempt) setAccess(!allowed?.error&&allowed?.data===true?"allowed":"denied");
  }
  void verify();
  const {data:{subscription}}=client.auth.onAuthStateChange((event)=>{
   if (event==="SIGNED_OUT") { attempt++; setAccess("denied"); }
   if (event==="SIGNED_IN") window.setTimeout(() => { if(active) void verify(); },0);
  });
  return () => { active=false; subscription.unsubscribe(); };
 },[]);
 return access==="allowed" ? <ConsoleContent/> : <main className="ev-console"><p role="status">
  {access==="checking" ? "Verificando acceso administrativo…" : "La consola de NetSuite requiere acceso administrativo."}
 </p></main>;
}

function ConsoleContent(){const [checks,setChecks]=useState<Check[]>([]);const [checkError,setCheckError]=useState('');const [now,setNow]=useState(Date.now());const [refreshing,setRefreshing]=useState(false);useEffect(()=>{const t=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(t);},[]);const [status,setStatus]=useState<Status|null>(null);const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [monitor,setMonitor]=useState<Monitor|null>(null);const [monitorError,setMonitorError]=useState('');const [filter,setFilter]=useState('');const [kind,setKind]=useState('');
 const [monitorCompany,setMonitorCompany]=useState("");
 const [series,setSeries]=useState<ActivityPoint[]|null>(null);
 const nextActivity=useRef(0);
 const monitorInFlight=useRef(false);
 async function refreshMonitor(){
  if(monitorInFlight.current || document.visibilityState==='hidden') return;
  monitorInFlight.current=true;
  try {
   if(!supabase) throw Error('Supabase no configurado');
   const {data:companies,error}=await supabase.from('companies').select('id').eq('netsuite_account','5616726').ilike('name','cad import inc');
   if(error||companies?.length!==1) throw Error('Empresa CAD no disponible');
   const scope={target_company:companies[0].id};
   const [current,history]=await Promise.all([supabase.rpc('ev_monitor',scope),supabase.rpc('ev_financial_check_history',scope)]);
   if(current.error) throw Error(current.error.message);
   setMonitorCompany(companies[0].id);
   setMonitor(current.data as Monitor);
   if(Date.now()>=nextActivity.current){
     nextActivity.current=Date.now()+300000;
     const {data,error}=await supabase.rpc("eva_import_activity",scope);
     setSeries(error||!Array.isArray(data)?null:data);
   }
   setChecks(history.error?[]:history.data as Check[]);
   setCheckError(history.error?.message??'');
   setMonitorError('');
  } catch(e) {
   setSeries(null);setMonitor(null);setChecks([]);setMonitorError(e instanceof Error?e.message:'Error');
  } finally {
   monitorInFlight.current=false;
  }
 }
 useEffect(()=>{
  const poll=()=>void refreshMonitor();
  poll();
  const timer=setInterval(poll,30000);
  document.addEventListener('visibilitychange',poll);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',poll);};
 },[]);
 async function refresh(){if(demoMode)return;try{setStatus(await schedulerControl<Status>({type:'eva-background-status'}));}catch(e){setError(e instanceof Error?e.message:'Error');setStatus(null);}}
 useEffect(()=>{void refresh();const timer=setInterval(()=>void refresh(),15000);return()=>clearInterval(timer);},[]);
 async function control(start:boolean){if(demoMode){setError(demoWarning);return;}setBusy(true);setError('');try{if(start){if(!status?.sources?.includes("openInvoices"))throw Error("Actualiza y recarga la extensión financiera de Chrome antes de activar.");if(!supabase)throw Error('Supabase no configurado');const {data}=await supabase.auth.getSession();if(!data.session)throw Error('Inicia sesión en Business');const {data:companies,error}=await supabase.from('companies').select('id').eq('netsuite_account','5616726').ilike('name','cad import inc');if(error||companies?.length!==1)throw Error('Empresa CAD no disponible');await requestNetSuite({type:'eva-background-start',auth:{url:process.env.NEXT_PUBLIC_SUPABASE_URL,key:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,token:data.session.access_token,refresh:data.session.refresh_token,expires:data.session.expires_at,company:companies[0].id}});}else await schedulerControl({type:'eva-background-pause'});await refresh();}catch(e){setError(e instanceof Error?e.message:'Error');}finally{setBusy(false);}}
 async function clearHistory(scope:string){if(demoMode){setError(demoWarning);return;}setBusy(true);setError('');try{await schedulerControl({type:'eva-background-clear',scope});await refresh();}catch(e){setError(e instanceof Error?e.message:'Error');}finally{setBusy(false);}}
 const [tab,setTab]=useState('summary');
 const [openBusy,setOpenBusy]=useState(false);
 async function schedulerControl<T = unknown>(payload:object){if(demoMode)throw Error(demoWarning);if(!supabase)throw Error('Supabase no configurado');const {data}=await supabase.auth.getSession();if(!data.session)throw Error('Inicia sesión en Business');const {data:companies,error}=await supabase.from('companies').select('id').eq('netsuite_account','5616726').ilike('name','cad import inc');if(error||companies?.length!==1)throw Error('Empresa CAD no disponible');return requestNetSuite<T>({...payload,controlAuth:{token:data.session.access_token,company:companies[0].id,url:process.env.NEXT_PUBLIC_SUPABASE_URL,key:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}});}
 const [localControls,setLocalControls]=useState(false);
 useEffect(()=>setLocalControls(window.location.origin==='http://localhost:3000'),[]);
 const schedulerReady=Boolean(status?.controlVersion===7&&monitor&&!monitorError);
 const check=checks[0];const fresh=check&&now-new Date(check.checked_at).getTime()<1200000&&now-new Date(check.oldest_source).getTime()<1200000;const logs=status?.log??[];const visible=logs.filter(line=>(!filter||line.includes(`${filter}:`))&&(!kind||(kind==='error'?line.includes('ERROR'):kind==='wait'?line.includes('espera —'):line.includes('publicado;')||line.includes('sincronizado;')||line.includes('publicación recuperada;')||line.includes('coincidentes;')||line.includes('history: confirmado'))));
 const timings=logs.map(line=>{const m=line.match(/ — (\d+)s — (\w+):/);return m&&!line.includes("ERROR")?{source:m[2],seconds:Number(m[1])}:null;}).filter((v):v is {source:string;seconds:number}=>v!==null);const latest=Array.from(new Map(timings.map(t=>[t.source,t])).values()).sort((a,b)=>b.seconds-a.seconds);const max=Math.max(1,...latest.map(t=>t.seconds));const progress=status?.historyResult?.progress??[];
 const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/New_York"}).format(new Date(now));
 const captures=series?.filter(row=>row.h.startsWith(today));
 const syncProblem=status?.enabled?status.problem:null;
 const overdueWake=status?.enabled&&status.lastWakeAt&&now-status.lastWakeAt>120000;
 return <main className="ev-console">

 <header className="ev-head"><div><small>OPERACIONES / NETSUITE</small><h1>EVA Imports{demoMode?" · Demo":""}</h1><p>Sincronización de fuentes y coordinación financiera.</p></div><span className={'ev-badge '+(status?.enabled?'good':'neutral')}>{status?.pausePending?'● Pausa programada':status?.enabled?'● Activo':status?'● Pausado':demoMode?'● Solo lectura':'● Sin conexión local'}</span></header>
 <details><summary className="cursor-pointer py-2 font-medium">Controles avanzados</summary><div className="ev-toolbar"><button className="primary" disabled={!schedulerReady||busy||openBusy||!status||status.running} onClick={()=>void control(true)}>{status?.enabled?'Renovar sesión':'Activar sincronización'}</button><button disabled={!schedulerReady||busy||!status||!status.enabled||status.pausePending} onClick={()=>void control(false)}>{status?.pausePending?'Pausa programada…':'Pausar'}</button><button disabled={refreshing} onClick={async()=>{setError('');setRefreshing(true);try{await Promise.all([refresh(),refreshMonitor()]);}finally{setRefreshing(false);}}}>{refreshing?'Actualizando…':'Actualizar'}</button><span>{status?.running?'Procesando una fuente…':monitor?.lease_expires&&new Date(monitor.lease_expires).getTime()>now?'Turno registrado en servidor':'Sin ejecución en este navegador'} · {fmt(monitor?.checked_at)}</span></div>
 </details>
 <div className="ev-overview"><section className={'ev-live '+(status?.activity?.source==='history'?'historical ':'')+(status?.running||busy||openBusy||refreshing?'working':'')} role="status"><div className="ev-live-icon">{status?.running||busy||openBusy||refreshing?<span className="ev-spinner"/>:'●'}</div><div><small>ESTADO EN TIEMPO REAL</small><h2>{busy?'Aplicando control…':openBusy?'Carga manual en curso':status?.activity?names[status.activity.source]??status.activity.source:status?.running?'Preparando sincronización…':refreshing?'Actualizando monitor…':status?.enabled?(status.waitUntil&&status.waitUntil>now?'Turno ocupado':syncProblem?syncProblem.phase==='Sesión NetSuite'?'Sesión NetSuite sin verificar':syncProblem.reauthRequired?'Reautenticación requerida':syncProblem.requiresAction?'Renovación detenida':'Renovación de sesión pendiente':overdueWake?'Sin señal reciente del programador':'Esperando próxima ejecución'):status?'Sincronización pausada':demoMode?'Monitor de publicaciones':'Sin conexión local'}</h2><p>{status?.activity?`${status.activity.phase} · ${Math.max(0,Math.floor((now-status.activity.started)/1000))} s transcurridos`:status?.enabled?(status.waitUntil&&status.waitUntil>now?`Reintento en ${Math.ceil((status.waitUntil-now)/1000)} s`:syncProblem?syncProblem.retryAt===null?syncProblem.message:`${syncProblem.message} · ${syncProblem.retryAt>now?`reintento en ${Math.ceil((syncProblem.retryAt-now)/1000)} s`:'reintento pendiente'}`:overdueWake?`Última señal: ${fmt(status.lastWakeAt)}`:'El ciclo se ejecuta automáticamente.'):'Consulta el monitor para ver publicaciones remotas.'}</p>{(status?.running||busy||openBusy||refreshing)&&<div className="ev-progress"><i/></div>}</div></section><div className="ev-metrics">{[['Fuentes automáticas',demoMode?'—':String(status?.sources?.length??0)],['Fuentes con publicación',monitor?`${monitor.sources.filter(s=>s.published_at).length}/${monitor.sources.length}`:'—'],['Errores recientes',String(logs.filter(l=>l.includes('ERROR')||l.includes('reintento en 2 min.')).length)],['Integridad provisional',fresh&&check.total?`${(100*check.matched/check.total).toFixed(2)} %`:'Sin verificación reciente']].map(([label,value])=><section key={label}><small>{label}</small><strong>{value}</strong></section>)}</div></div>
 {!demoMode&&!schedulerReady&&<p role="status">{!status?'Conecta la extensión EVA CAD en este navegador.':status.controlVersion!==7?'Actualiza y recarga la extensión 2.0.4.':'Esperando acceso autorizado a la empresa CAD.'}</p>}
 {status?.controlVersion===7&&!meetsCadMinimum(status.extensionVersion)&&<p role="status" className="ev-alert">
  EVA Score requiere la extensión CAD {minimumCadVersion} o posterior compatible para coordinar las ocho fuentes. Versión detectada {status.extensionVersion??"desconocida"}. Actualiza la extensión cuando termine el turno activo.
 </p>}
 {status?.pausePending&&<p role="status">Pausa programada: se terminará el bloque actual y no se iniciará otro.</p>}{status?.running&&!status.pausePending&&<p>Puedes programar la pausa ahora. La renovación de sesión requiere terminar el bloque actual. El cambio de modo se aplica al siguiente bloque.</p>}
 {(error||monitorError)&&<p className="ev-alert" role="alert">{error||monitorError}</p>}
 <nav className="ev-tabs" aria-label="Secciones">{[['summary','Resumen'],['reports','Fuentes'],['history','Histórico'],['logs','Diagnóstico'],['checks','Conciliación'],['loads','Configuración']].map(([id,label])=><InternalTab key={id} active={tab===id} onClick={()=>setTab(id)}>{label}</InternalTab>)}</nav>
 <div hidden={tab!=="checks"}><FinancialCertification enabled={status?.enabled} worker={status} sources={monitor?.sources}/></div>
 {tab==="summary"&&<div className="my-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
 {[
 ["Programador",demoMode?"Estado local no disponible":!status?"Sin conexión":status.running?"En ejecución":status.enabled?"Activo":"Pausado"],
 ["Extensión CAD",status?.extensionVersion],
 ["Última conexión",fmt(status?.lastWakeAt)],
 ["Próxima ejecución",status?.enabled?fmt(status.alarmAt):"—"],
 ["Última publicación",fmt(monitor?.sources.map(s=>s.published_at).filter(Boolean).sort().at(-1))],
 ["Fuentes publicadas",monitor?.sources.filter(s=>s.latest_status==="published").length],
 ["Fuentes con error",monitor?.sources.filter(s=>s.latest_status==="failed").length],
 ["Documentos pendientes",check?.pending_documents],
 ["Capturas completadas hoy",captures?.reduce((a,r)=>a+r.ok,0)],
 ["Registros recibidos hoy",captures?.some(r=>r.records!=null)?captures.reduce((a,r)=>a+(r.records??0),0).toLocaleString("es"):null],
 ["Reserva activa hasta",fmt(monitor?.lease_expires)],
 ["Última conciliación consultada",fmt(check?.checked_at)]
 ].map(([label,value])=><div key={label} className="rounded-xl border border-border bg-card p-3 text-card-foreground">
 <div className="text-xs text-muted-foreground">{label}</div><strong className="break-words text-sm">{value??"—"}</strong></div>)}
 </div>}
 {monitor&&monitorCompany&&<div hidden={tab!=='summary'}><AdminActivity infrastructure company={monitorCompany}/></div>}
 {tab==='summary'&&<Activity series={series}/>}
 <section className="ev-panel" hidden={tab!=='summary'}><h2>Rendimiento · última operación por fuente</h2><p>Duración observada en el registro local, no una estimación.</p><div className="ev-chart">{latest.map(t=><div className="ev-chart-row" key={t.source}><span>{names[t.source]??t.source}</span><div className="ev-track"><i className={t.source==='history'?'purple':t.seconds>=60?'amber':'blue'} style={{width:`${100*t.seconds/max}%`}}/></div><b>{t.seconds} s</b></div>)}</div>{!latest.length&&<p>Sin mediciones disponibles.</p>}</section><section className="ev-panel" hidden={tab!=='reports'}><h2>Estado de las fuentes</h2><p>Capturas y publicaciones registradas en Supabase. Las filas de captura no representan el total histórico.</p><div className="ev-scroll"><table><thead><tr>{['Reporte','Frecuencia','Última publicación','Captura','Filas','Nuevas','Modificadas','Idénticas','Duración local','Próxima ejecución / reintento','Intento local','Descarga local','Último cambio detectado','Pendientes','Antigüedad publicación','Error local'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{monitor?.sources.slice().sort((a,b)=>Number(!!status?.sources?.includes(b.source))-Number(!!status?.sources?.includes(a.source))).map(s=><tr key={s.source} className={status?.activity?.source===s.source?"ev-active-row":""}><td><strong>{status?.activity?.source===s.source&&<span className="ev-spinner mini"/>}{names[s.source]??s.source}</strong><small>{s.source}{s.source==='unappliedPayments'?' · 2889':''}</small></td><td>{s.interval_minutes} min</td><td>{fmt(s.published_at)}{s.published_at && status?.sources?.includes(s.source) && now-Date.parse(s.published_at)>s.interval_minutes*120000 && <small>Publicación atrasada</small>}</td><td><span className={'ev-badge '+(s.latest_status==='failed'?'bad':s.latest_status==='validated'?'neutral':s.latest_status==='published'?'good':'neutral')}>{({validated:'Validada · provisional',published:'Publicada',failed:'Error',running:'En curso',cancelled:'Cancelada'} as Record<string,string>)[s.latest_status??'']??'Sin captura'}</span></td><td>{s.latest_rows?.toLocaleString()??'—'}</td>{['new_rows','modified_rows','unchanged_rows'].map(key=><td key={key}>{typeof s.result?.[key]==='number'?s.result[key].toLocaleString('es'):'—'}</td>)}<td>{latest.find(t=>t.source===s.source)?.seconds?.toString().concat(' s')??'—'}</td><td>{status?.sources?.includes(s.source)?fmt(status.due?.[s.source]):'Fuera del ciclo actual'}</td><td>{fmt(status?.receipts?.[s.source]?.attempt)}</td><td>{fmt(status?.receipts?.[s.source]?.download)}</td><td>{fmt(status?.receipts?.[s.source]?.changed)}</td><td>{status?.receipts?.[s.source]?.pending??'—'}</td><td>{s.published_at?Math.max(0,Math.floor((now-Date.parse(s.published_at))/60000))+' min':'—'}</td><td>{status?.receipts?.[s.source]?.error??'—'}</td></tr>)}</tbody></table>{!monitor&&<p>Sin datos del monitor.</p>}</div></section>
 <section className="ev-panel" hidden={tab!=='logs'}><h2>Actividad local <small>({visible.length}/{logs.length})</small></h2><div className="ev-toolbar"><select aria-label="Fuente" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">Todas las fuentes</option>{Array.from(new Set(['history',...(status?.sources??[]),...(monitor?.sources.map(s=>s.source)??[])])).map(s=><option key={s} value={s}>{names[s]??s}</option>)}</select><select aria-label="Estado" value={kind} onChange={e=>setKind(e.target.value)}><option value="">Todos los estados</option><option value="ok">Correctos</option><option value="error">Errores</option><option value="wait">Esperas</option></select><button disabled={!schedulerReady||busy||!status} onClick={async()=>{if(await confirmOperation('Limpiar historial local','Se eliminará únicamente el historial guardado en este navegador.','Limpiar'))void clearHistory('all');}}>Limpiar historial local</button><button disabled={!schedulerReady||busy||!status} onClick={async()=>{if(await confirmOperation('Limpiar errores locales','Se eliminarán únicamente los errores guardados en este navegador.','Limpiar'))void clearHistory('errors');}}>Limpiar errores</button><button disabled={!visible.length} onClick={()=>{const blob=new Blob([visible.join('\n')],{type:'text/plain;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='EVA-actividad-'+new Date().toISOString().slice(0,10)+'.log';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}}>Descargar log filtrado</button></div><div className="ev-logs">{visible.slice().reverse().map((line,i)=><article key={i}><span className={'ev-badge '+(line.includes('ERROR')?'bad':line.includes('espera —')?'neutral':'good')}>{line.includes('ERROR')?'Error':line.includes('espera —')?'Espera':'Evento'}</span><div>{logText(line)}</div></article>)}{!visible.length&&<p>No hay eventos para este filtro.</p>}</div></section>
 <section className="ev-panel" hidden={tab!=='checks'}><h2>Conciliación automática · USD</h2><p>Comparación provisional de saldos y documentos. La hora de publicación no acredita un corte común en NetSuite.</p>{checkError&&<p role="alert">{checkError}</p>}{check?.generation&&<details><summary>{check.generation.compatible?"Publicaciones cercanas · corte de origen sin verificar":"Fuentes sin una ventana comparable"}</summary><ul>{Object.entries(check.generation.sources).map(([source,version])=><li key={source}>{names[source]??source} · {fmt(version.published_at)}{version.date_to?" · ventana hasta "+version.date_to:""}</li>)}</ul></details>}{check&&<p role="status">{!fresh?'Verificación desactualizada. ':''}{check.consecutive_discrepancies>=3?'Alerta: diferencias en tres o más verificaciones consecutivas. ':''}Documentos pendientes de revisión: {check.pending_documents}. Última: {fmt(check.checked_at)}</p>}<div className="ev-chart"><h3>Diferencia absoluta · últimas verificaciones</h3>{checks.slice(0,10).reverse().map(c=><div className="ev-chart-row" key={c.checked_at}><span>{fmt(c.checked_at)}</span><div className="ev-track"><i className="amber" style={{width:`${100*Number(c.absolute)/Math.max(1,...checks.slice(0,10).map(x=>Number(x.absolute)))}%`}}/></div><b>${Number(c.absolute).toFixed(2)}</b></div>)}</div><div className="ev-scroll"><table><thead><tr>{['Fecha','Conciliados','Diferencias','Sin referencia','Importe absoluto USD','Datos inválidos','Pendientes'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{checks.map(c=><tr key={c.checked_at}><td>{fmt(c.checked_at)}</td><td>{c.matched}/{c.total}</td><td>{c.different}</td><td>{c.missing}</td><td>{Number(c.absolute).toFixed(2)}</td><td>{c.invalid}</td><td>{c.pending_documents}</td></tr>)}</tbody></table>{!checks.length&&<p>Esperando primera conciliación.</p>}</div></section>
 <section className="ev-panel" hidden={tab!=='history'}><h2>Importación histórica</h2><h3>Modo de operación · días cerrados</h3><div className="ev-toolbar">{[['normal','Normal'],['intensive','Importación intensiva'],['financial','Solo financiero']].map(([mode,label])=><button key={mode} className={(status?.mode??'normal')===mode?'primary':''} disabled={!schedulerReady||!status?.enabled||busy} onClick={async()=>{setBusy(true);try{await schedulerControl({type:'eva-background-mode',mode});await refresh();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}}>{label}</button>)}</div><p>NetSuite: {status?.netSuiteSession==='verified'?'Sesión verificada':status?.netSuiteSession==='unverified'?'No verificada; revisa la sesión':'Pendiente de verificar'} · {fmt(status?.sessionChecked)}. {status?.mode==='intensive'?'Finanzas y conciliación pausadas; los saldos pueden quedar desactualizados.':''}</p><h3>Histórico automático · días cerrados</h3><button disabled={!schedulerReady||!status?.enabled||busy||status.mode==='intensive'||status.mode==='financial'} onClick={async()=>{try{await schedulerControl({type:"eva-background-history",enabled:!status?.historyEnabled});await refresh();}catch(e){setError(e instanceof Error?e.message:String(e));}}}>{status?.historyEnabled?"Pausar histórico automático":"Activar histórico automático"}</button><p>{status?.activity?.source==='history'?status.activity.phase:status?.historyResult?.message??(status?.historyEnabled?"Esperando primer bloque":"Histórico desactivado")}</p>{status?.historyResult?.range&&<p>{status.historyResult.range.window_from} — {status.historyResult.range.window_to}</p>}<div className="ev-history-grid">{progress.map(p=>{const pct=p.blocks?100*p.confirmed/p.blocks:0;return <article key={p.source}><small>{names[p.source]??p.source}</small><strong>{pct.toFixed(1)}%</strong><div className="ev-track"><i className="purple" style={{width:`${Math.min(100,pct)}%`}}/></div><p>{p.confirmed.toLocaleString()} / {p.blocks.toLocaleString()} bloques · {p.rows.toLocaleString()} filas</p></article>})}</div><p>Avance del plan activo; no representa toda la cobertura desde 2025.</p></section><section className="ev-panel" hidden={tab!=='loads'}><h2>Operaciones manuales</h2><p>Solo para recuperación. Pausa ambos procesos antes de iniciar una carga manual.</p><OpenFinancial disabled={!localControls||!status||status.enabled||status.running||busy} onBusy={setOpenBusy}/><CompactHistory incrementalActive={openBusy||!status||status.enabled||status.running}/></section>
 <footer>Para la sincronización automática, Chrome y NetSuite deben permanecer disponibles. Las operaciones manuales pueden requerir el backend. Los saldos se publican por fuente; una diferencia temporal no implica un error contable.</footer></main>;
}
