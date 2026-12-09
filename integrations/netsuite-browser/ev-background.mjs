import {parseUnapplied} from './ev-csv.mjs';
import {nextSource,nextDue,financialSources} from './ev-scheduler.mjs';
export function installBackground(download) {
 const key='evBackground', authKey='evBackgroundAuth', alarm='ev-sync-pilot';
 let running=false, changing=false, pauseRequested=false;
 let queue=Promise.resolve();
 const mutate=fn=>{const task=queue.then(async()=>save(fn(await read())));queue=task.catch(()=>{});return task;};
 const read=async()=> (await chrome.storage.local.get(key))[key]??{enabled:false,due:{},log:[]};
 const save=async state=>chrome.storage.local.set({[key]:state});
 const auth=async()=> (await chrome.storage.session.get(authKey))[authKey];
 async function rpc(a,name,body){const r=await fetch(`${a.url}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:a.key,Authorization:`Bearer ${a.token}`,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(120000)});const v=await r.json();if(!r.ok)throw Error(v.message??'RPC rechazada');return v;}
 async function tick(){if(running||changing)return;running=true;let pulse;let a,holder,leased=false,source,phase='autorización';const timings={};let mark=Date.now();const step=name=>{timings[phase]=Math.round((Date.now()-mark)/1000);phase=name;mark=Date.now();};const detail=()=>Object.entries({...timings,[phase]:Math.round((Date.now()-mark)/1000)}).map(([k,v])=>`${k} ${v}s`).join(', ');const started=Date.now();try{
 const s=await read();if(!s.enabled||pauseRequested)return; a=await auth();if(!a||a.expires*1000<Date.now()+180000){await mutate(current=>({...current,enabled:false,log:[...current.log.slice(-99),`${new Date().toISOString()} — Sesión EVA vencida o Chrome reiniciado: autoriza nuevamente.`]}));return;}
 source=nextSource(s.due,Date.now(),financialSources);if(!source)return;
 pulse=setInterval(()=>{void chrome.storage.session.get(authKey).catch(()=>{});},20000);
 holder=crypto.randomUUID();const base={target_company:a.company};
 await rpc(a,'ev_stage_authorize',base);
 leased=await rpc(a,'ev_scheduler_lease',{...base,holder});if(!leased){await record(source,false,started,`${source}: espera — turno ocupado; reintento automático`);return;} step('ventana');
 if(source==='unappliedPayments'){
 step('descarga 2886 (1/2)');const first=await download({type:'eva-stage-ev-csv',report:source,mode:'all'},AbortSignal.timeout(110000));
 const rows=parseUnapplied(first.csv);if(pauseRequested)return;
 step('descarga 2886 (2/2)');const second=await download({type:'eva-stage-ev-csv',report:source,mode:'all'},AbortSignal.timeout(110000));
 const canonical=r=>JSON.stringify(r.sort((a,b)=>a.payment_id.localeCompare(b.payment_id)));
 if(canonical(rows)!==canonical(parseUnapplied(second.csv)))throw Error('Capturas 2886 diferentes; se conserva el snapshot anterior');
 if(pauseRequested||!(await read()).enabled)return;
 step('publicación 2886');const p=await rpc(a,'ev_replace_unapplied',{...base,holder,rows});
 await record(source,true,started,`${source}: publicado; ${p.rows} pagos (provisional) [${detail()}]`);return;
 }
 const w=await rpc(a,'ev_recovery_window',{...base,target_source:source});
 if(pauseRequested) return;
 step('recuperación');
 const pendingRun=await rpc(a,'ev_pending_recovery',{...base,target_source:source,holder});
 if(pauseRequested) return;
 if(pendingRun){
  step('publicación');
  const p=await rpc(a,'ev_publish_recovery',{...base,target_source:source,target_run:pendingRun,holder});
  await record(source,true,started,`${source}: publicación recuperada; nuevos ${p.new_rows}; modificados ${p.modified_rows}; idénticos ${p.unchanged_rows} [${detail()}]`);
  return;
 }
 step('descarga');
 const result=await download({type:'eva-stage-ev-csv',report:source,mode:w.mode,from:w.from,to:w.to},AbortSignal.timeout(110000));
 if(pauseRequested) return;
 step('staging');
 const response=await fetch(`${a.api}/v1/ev-sync/stage`,{method:'POST',headers:{Authorization:`Bearer ${a.token}`,'Content-Type':'application/json'},body:JSON.stringify({company_id:a.company,source,mode:w.mode,window_from:w.from,window_to:w.to,csv:result.csv}),signal:AbortSignal.timeout(240000)});
 if(!response.ok||!response.body){let detail;try{detail=(await response.json()).detail;}catch{}throw Error(`Importación rechazada (${response.status})${typeof detail==='string'?': '+detail:''}`); }
 const reader=response.body.getReader(),decoder=new TextDecoder();let pending='',output;
 try{while(true){const {done,value}=await reader.read();pending+=decoder.decode(value,{stream:!done});const lines=pending.split('\n');pending=lines.pop()??'';if(done&&pending.trim())lines.push(pending);for(const line of lines){if(!line.trim())continue;const e=JSON.parse(line);if(e.error)throw Error(e.error);if(e.result)output=e.result;}if(done)break;}}finally{await reader.cancel().catch(()=>{});}
 if(!output?.run_id)throw Error('Importación incompleta');
 const latest=await read();if(!latest.enabled||pauseRequested)throw Error('Pausado: staging conservado, no publicado');
 step('publicación');
 const p=await rpc(a,'ev_publish_recovery',{...base,target_source:source,target_run:output.run_id,holder});
 await record(source,true,started,(p.empty_window?`${source}: sincronizado; sin movimientos (provisional)`:`${source}: publicado; nuevos ${p.new_rows}; modificados ${p.modified_rows}; idénticos ${p.unchanged_rows}`)+` [${detail()}]`);
 }catch(e){if(source)console.warn('[EVA sync]',source,phase,e.message);if(source)await record(source,false,started,`${source}: ERROR — ${e.message} [${detail()}]`);}finally{if(leased)await rpc(a,'ev_scheduler_lease',{target_company:a.company,holder,release_lease:true}).catch(()=>{});clearInterval(pulse);running=false;}}
 async function record(source,ok,started,line){await mutate(s=>({...s,due:{...s.due,[source]:nextDue(source,Date.now(),ok)},log:[...s.log.slice(-99),`${new Date().toISOString()} — ${Math.round((Date.now()-started)/1000)}s — ${line}`]}));}
 async function ensure(){const existing=await chrome.alarms.get(alarm);if(existing?.periodInMinutes!==0.5)await chrome.alarms.create(alarm,{periodInMinutes:0.5});}
 chrome.alarms.onAlarm.addListener(x=>{if(x.name===alarm)void tick();});chrome.runtime.onStartup.addListener(()=>{void ensure();});chrome.runtime.onInstalled.addListener(()=>{void ensure();});void ensure();
 return async function command(request){if(request.type==='eva-background-status'){const s=await read();return {...s,running,sources:financialSources};}if(changing)throw Error('Control ocupado');changing=true;try{if(request.type==='eva-background-clear'){if(running)throw Error('Espera que termine la ejecución');const s=await read();await save({...s,log:[]});return {ok:true};}if(request.type==='eva-background-pause'){pauseRequested=true;await mutate(s=>({...s,enabled:false}));await chrome.storage.session.remove(authKey);return {ok:true};}if(running)throw Error('Espera que termine la ejecución');const a=request.auth;if(!a||!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(a.url)||a.api!=='http://localhost:8000'||!a.token||!a.key||!a.company||!Number.isFinite(a.expires))throw Error('Configuración local inválida');await rpc(a,'ev_stage_authorize',{target_company:a.company});await chrome.storage.session.set({[authKey]:a});const s=await read();await mutate(s=>({...s,enabled:true,due:Object.fromEntries(financialSources.map(source=>[source,s.due?.[source]??0]))}));pauseRequested=false;await ensure();return {ok:true};}finally{changing=false;}};
}
