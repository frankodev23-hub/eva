import {stageDirect} from './ev-direct-stage.mjs';
import {readJson,selectModeSource,historyRetryDelay} from './ev-session.mjs';
import {historyStep} from './ev-auto-history.mjs';
import {openConsensus,retryNavigation} from './ev-open-consensus.mjs';
import {parseUnapplied,parseOpenDocuments} from './ev-csv.mjs';
import {nextSource,nextDue,financialSources} from './ev-scheduler.mjs';
export function installBackground(download, probeSession) {
 const key='evBackground', authKey='evBackgroundAuth', alarm='ev-sync-pilot';
 let activity=null, waitUntil=0;
 let running=false, changing=false, pauseRequested=false;
 let queue=Promise.resolve();
 const mutate=fn=>{const task=queue.then(async()=>save(fn(await read())));queue=task.catch(()=>{});return task;};
 const read=async()=> (await chrome.storage.local.get(key))[key]??{enabled:false,due:{},log:[]};
 const save=async state=>chrome.storage.local.set({[key]:state});
 const auth=async()=> (await chrome.storage.local.get(authKey))[authKey];
 const protect=()=>chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
 let authRetry=0;
 async function finishPause(){pauseRequested=true;await mutate(s=>({...s,enabled:false,pausePending:false,log:[...s.log.slice(-999),`${new Date().toISOString()} — Sincronización pausada al finalizar el turno`]}));await chrome.storage.local.remove(authKey);await chrome.storage.session.remove(authKey);}

 async function renew(a){
  if(!a?.refresh)throw Error('Autoriza nuevamente para habilitar sesión persistente');
  if(a.expires*1000>Date.now()+600000)return a;
  const r=await fetch(`${a.url}/auth/v1/token?grant_type=refresh_token`,{method:'POST',headers:{apikey:a.key,'Content-Type':'application/json'},body:JSON.stringify({refresh_token:a.refresh}),signal:AbortSignal.timeout(30000)});
  if(!r.ok)throw Error(`Renovación EVA HTTP ${r.status}`);
  const v=await readJson(r,"Renovación EVA");if(!v.access_token||!v.refresh_token||!Number.isFinite(v.expires_in))throw Error('Respuesta de renovación inválida');
  const next={...a,token:v.access_token,refresh:v.refresh_token,expires:v.expires_at??Math.floor(Date.now()/1000)+v.expires_in};
  await protect();await chrome.storage.local.set({[authKey]:next});return next;
 }
 async function rpc(a,name,body){const r=await fetch(`${a.url}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:a.key,Authorization:`Bearer ${a.token}`,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(120000)});return readJson(r,name);}
 async function tick(){if(running||changing||Date.now()<waitUntil)return;running=true;let pulse,heartbeat,renewing,leaseLost=false;let a,holder,leased=false,source,phase='autorización';const timings={};let mark=Date.now();const step=name=>{timings[phase]=Math.round((Date.now()-mark)/1000);phase=name;mark=Date.now();activity={source,phase,started,phaseStarted:mark};};const detail=()=>Object.entries({...timings,[phase]:Math.round((Date.now()-mark)/1000)}).map(([k,v])=>`${k} ${v}s`).join(', ');const started=Date.now();try{
 const s=await read();if(s.pausePending){await finishPause();return;}if(!s.enabled||pauseRequested)return; if(Date.now()<authRetry)return;
 try{a=await renew(await auth());authRetry=0;}catch(e){authRetry=Date.now()+120000;await mutate(current=>({...current,log:[...current.log.slice(-999),`${new Date().toISOString()} — ${e.message}; reintento en 2 min.`]}));return;}
 if(probeSession && Date.now()-(s.sessionChecked??0)>=300000){let ok=false;try{ok=await probeSession();}catch{}await mutate(v=>({...v,sessionChecked:Date.now(),netSuiteSession:ok?'verified':'unverified'}));if(!ok)return;}if((await read()).netSuiteSession==='unverified')return;
 source=selectModeSource(s,nextSource(s.due,Date.now(),financialSources));if(!source)return;
 activity={source,phase,started,phaseStarted:Date.now()};
 pulse=setInterval(()=>{void chrome.storage.session.get(authKey).catch(()=>{});},20000);
 holder=crypto.randomUUID();const base={target_company:a.company};
 await rpc(a,'ev_stage_authorize',base);
 leased=await rpc(a,'ev_background_lease',{...base,holder});if(!leased){waitUntil=Date.now()+30000;await mutate(s=>({...s,log:s.log.at(-1)?.includes('turno ocupado')?s.log:[...s.log.slice(-999),`${new Date().toISOString()} — espera — turno ocupado; reintento automático`]}));return;}
 waitUntil=0;
 const renewLease=()=>{if(!renewing)renewing=rpc(a,'ev_background_lease',{...base,holder,renew_only:true}).then(ok=>{if(!ok)leaseLost=true;}).catch(()=>{leaseLost=true;}).finally(()=>{renewing=null;});return renewing;};
 let lastGuard=0;const guard=async()=>{if(Date.now()-lastGuard>=5000){await renewLease();lastGuard=Date.now();}if(leaseLost)throw Error('Turno perdido; publicación cancelada');};
 heartbeat=setInterval(()=>void renewLease(),15000);step('ventana');
 if(source==='history'){const result=await historyStep({limits:s.historyLimits??{},rpc:(name,body)=>rpc(a,name,{...base,...body}),download,guard,step,enabled:async()=>!pauseRequested&&(await read()).enabled&&((await read()).historyEnabled||(await read()).mode==='intensive')});await mutate(s=>({...s,historyResult:result,historyLimits:result.limits??s.historyLimits,historyDue:Date.now()+(result.delay??(s.mode==='intensive'?1000:60000)),financialTurns:0}));await record(source,true,started,`history: ${result.message} [${detail()}]`);return;}
 if(['openInvoices','openCreditMemos'].includes(source)){
 const capture=()=>retryNavigation(async()=>parseOpenDocuments(source,(await download({type:'eva-stage-ev-csv',report:source,mode:'all'},AbortSignal.timeout(110000))).csv),()=>pauseRequested);
 step('captura abierta 1/2');const rows=await capture();if(pauseRequested)return;
 step('captura abierta 2/2');const second=await capture();
 const consensus=openConsensus(rows,second);
 if(!consensus.rows.length)throw Error('Sin documentos coincidentes; saldos conservados');
 if(pauseRequested||!(await read()).enabled)return;
 step('actualización de saldos');await guard();const p=await rpc(a,'ev_refresh_open_documents',{...base,holder,target_source:source,rows:consensus.rows});
 await record(source,true,started,`${source}: ${p.rows} coincidentes; ${p.changed} actualizados; ${consensus.different} diferentes; ${consensus.firstOnly}/${consensus.secondOnly} solo primera/segunda captura; ${p.missing_retained} saldos previos fuera del consenso (provisional) [${detail()}]`);return;
 }
 if(source==='unappliedPayments'){
 step('descarga 2889 (1/2)');const first=await download({type:'eva-stage-ev-csv',report:source,mode:'all'},AbortSignal.timeout(110000));
 const rows=parseUnapplied(first.csv);if(pauseRequested)return;
 step('descarga 2889 (2/2)');const second=await download({type:'eva-stage-ev-csv',report:source,mode:'all'},AbortSignal.timeout(110000));
 const canonical=r=>JSON.stringify(r.sort((a,b)=>a.payment_id.localeCompare(b.payment_id)));
 if(canonical(rows)!==canonical(parseUnapplied(second.csv)))throw Error('Capturas 2889 diferentes; se conserva el snapshot anterior');
 if(pauseRequested||!(await read()).enabled)return;
 step('publicación 2889');await guard();const p=await rpc(a,'ev_replace_unapplied_v2',{...base,holder,rows});
 await record(source,true,started,`${source}: publicado; ${p.rows} pagos (provisional); ${p.missing_retained} ausentes pendientes de verificar [${detail()}]`);return;
 }
 const w=await rpc(a,'ev_recovery_window',{...base,target_source:source});
 if(pauseRequested) return;
 step('recuperación');
 const pendingRun=await rpc(a,'ev_pending_recovery',{...base,target_source:source,holder});
 if(pauseRequested) return;
 if(pendingRun){
  step('publicación');await guard();
  const p=await rpc(a,'ev_publish_recovery',{...base,target_source:source,target_run:pendingRun,holder});
  await record(source,true,started,`${source}: publicación recuperada; nuevos ${p.new_rows}; modificados ${p.modified_rows}; idénticos ${p.unchanged_rows} [${detail()}]`);
  return;
 }
 step('descarga');
 const result=await download({type:'eva-stage-ev-csv',report:source,mode:w.mode,from:w.from,to:w.to},AbortSignal.timeout(["customers","customerBalances"].includes(source)?200000:110000));
 if(pauseRequested) return;
 step('staging');
 const output=await stageDirect({source,window:w,csv:result.csv,rpc:(name,body)=>rpc(a,name,{...base,...body}),guard:async()=>{if(pauseRequested||!(await read()).enabled)throw Error('Pausado: staging conservado');await guard();}});
 const latest=await read();if(!latest.enabled||pauseRequested)throw Error('Pausado: staging conservado, no publicado');
 step('publicación');await guard();
 const p=await rpc(a,'ev_publish_recovery',{...base,target_source:source,target_run:output.run_id,holder});
 await record(source,true,started,(p.empty_window?`${source}: sincronizado; sin movimientos (provisional)`:`${source}: publicado; nuevos ${p.new_rows}; modificados ${p.modified_rows}; idénticos ${p.unchanged_rows}`)+` [${detail()}]`);
 }catch(e){if(source)console.warn('[EVA sync]',source,phase,e.message);if(source)await record(source,false,started,`${source}: ERROR — ${e.message} [${detail()}]`,e);}finally{if(leased&&!leaseLost&&!pauseRequested&&source==='customerBalances'){try{await rpc(a,'ev_financial_check',{target_company:a.company,holder});}catch(e){await mutate(s=>({...s,log:[...s.log.slice(-999),`${new Date().toISOString()} — Conciliación: ERROR — ${e.message}`]}));}}clearInterval(heartbeat);if(renewing)await renewing;if(leased)await rpc(a,'ev_scheduler_lease',{target_company:a.company,holder,release_lease:true}).catch(()=>{});clearInterval(pulse);activity=null;try{if((await read()).pausePending)await finishPause();}finally{running=false;}if(source&&!pauseRequested){const latest=await read();const delay=source==='history'?Math.max(1000,(latest.historyDue??0)-Date.now()):1000;setTimeout(()=>void tick(),Math.min(delay,30000));}}}
 async function record(source,ok,started,line,error){if(source==='history'){await mutate(s=>({...s,historyDue:ok?s.historyDue:Date.now()+historyRetryDelay(error,(s.historyFailures??0)+1),historyFailures:ok?0:(s.historyFailures??0)+1,financialTurns:0,log:[...s.log.slice(-999),`${new Date().toISOString()} — ${Math.round((Date.now()-started)/1000)}s — ${line}${ok?'':` · reintento previsto ${historyRetryDelay(error,(s.historyFailures??0)+1)/1000}s`}`]}));return;}await mutate(s=>({...s,financialTurns:(s.financialTurns??0)+1,due:{...s.due,[source]:nextDue(source,Date.now(),ok,ok?0:(s.failures?.[source]??0)+1)},failures:{...s.failures,[source]:ok?0:(s.failures?.[source]??0)+1},log:[...s.log.slice(-999),`${new Date().toISOString()} — ${Math.round((Date.now()-started)/1000)}s — ${line}`]}));}
 async function ensure(){const existing=await chrome.alarms.get(alarm);if(existing?.periodInMinutes!==0.5)await chrome.alarms.create(alarm,{periodInMinutes:0.5});}
 chrome.alarms.onAlarm.addListener(x=>{if(x.name===alarm)void tick();});chrome.runtime.onStartup.addListener(()=>{void ensure();});chrome.runtime.onInstalled.addListener(()=>{void ensure();});void ensure();
 return async function command(request){if(request.type==='eva-background-status'){const s=await read();return {...s,running,activity,waitUntil,sources:financialSources,controlVersion:6};}if(['eva-background-mode','eva-background-history','eva-background-pause'].includes(request.type)){const a=await auth();const c=request.controlAuth;if(!a||!c?.token||c.company!==a.company)throw Error('Inicia sesión con permiso de sincronización CAD');await rpc({...a,token:c.token},'ev_stage_authorize',{target_company:a.company});}if(request.type==='eva-background-mode'){if(changing)throw Error('Control ocupado');if(!['normal','intensive','financial'].includes(request.mode))throw Error('Modo inválido');if(!(await read()).enabled)throw Error('Activa primero el programador');await mutate(s=>({...s,mode:request.mode,historyDue:0,historyEnabled:request.mode!=='financial'}));setTimeout(()=>void tick(),0);return {ok:true};}if(request.type==='eva-background-history'){if(!await auth())throw Error('Activa primero la sincronización financiera');await mutate(s=>({...s,historyEnabled:request.enabled===true,historyDue:0}));return {ok:true};}if(changing)throw Error('Control ocupado');changing=true;try{if(request.type==='eva-background-clear'){const c=request.controlAuth;const a=await auth();if(!c?.token||!c.company||!c.key||!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(c.url)|| (a&&(a.company!==c.company||a.url!==c.url)))throw Error('Inicia sesión con permiso de sincronización CAD');await rpc(c,'ev_stage_authorize',{target_company:c.company});if(!['all','errors'].includes(request.scope))throw Error('Filtro inválido');await mutate(s=>({...s,log:request.scope==='errors'?s.log.filter(l=>!l.includes('ERROR')):[]}));return {ok:true};}if(request.type==='eva-background-pause'){await mutate(s=>({...s,pausePending:true}));if(!running)await finishPause();return {ok:true,pausePending:running};}if(running)throw Error('Espera que termine la ejecución');const a=request.auth;if(!a||!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(a.url)||!a.token||!a.refresh||!a.key||!a.company||!Number.isFinite(a.expires))throw Error('Configuración local inválida');await rpc(a,'ev_stage_authorize',{target_company:a.company});await protect();await chrome.storage.local.set({[authKey]:a});await chrome.storage.session.remove(authKey);authRetry=0;waitUntil=0;const s=await read();await mutate(s=>({...s,enabled:true,pausePending:false,sessionChecked:0,netSuiteSession:'unknown',due:Object.fromEntries(financialSources.map(source=>[source,s.due?.[source]??0]))}));pauseRequested=false;await ensure();setTimeout(()=>void tick(),0);return {ok:true};}finally{changing=false;}};
}
