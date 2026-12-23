import {documentaryRejectionSummary} from './ev-documentary-diagnostics.mjs';
import {recoverDocumentaryInvoices} from "./ev-documentary-recovery.mjs";
import {stageDirect} from './ev-direct-stage.mjs';
import {readJson,publishWithFreshCommercialLease,canRetryCommercialPublish,canResumeCommercialCapture,selectModeSource,historyRetryDelay,withAbort,refreshHttpError,refreshRetryDelay} from './ev-session.mjs';
import {historyStep} from './ev-auto-history.mjs';
import {cadOpenInvoicePolicy,invoiceControlBudgetMs,prepareDocumentaryReconciliation} from './ev-open-invoice-certification.mjs';
import {openConsensus,retryNavigation} from './ev-open-consensus.mjs';
import {parseCsv,parseUnapplied,parseOpenDocuments,validateEvCsv} from './ev-csv.mjs';
import {operational,captureIdControl,nextBackgroundSource,nextDue,intervals,financialSources,backgroundSources,financialTurn,reconciliationSources} from './ev-scheduler.mjs';
import {syncDeletedRecords} from './ev-deleted-records.mjs';
export function installBackground(download, probeSession) {
 const key='evBackground', authKey='evBackgroundAuth', alarm='ev-sync-pilot';
 const documentaryBookmark="evDocumentaryAttempt";
 let activity=null, waitUntil=0, pendingCertification=null;
 let running=false, changing=false, pauseRequested=false, scoreProbeDue=0, certificationProbeDue=0;
 let queue=Promise.resolve();
 const mutate=fn=>{const task=queue.then(async()=>save(fn(await read())));queue=task.catch(()=>{});return task;};
 const getLocal=name=>withAbort(AbortSignal.timeout(10000),()=>chrome.storage.local.get(name));
 const read=async()=> (await getLocal(key))[key]??{enabled:false,due:{},log:[]};
 const save=async state=>{await chrome.storage.local.set({[key]:state});return state;};
 const auth=async()=> (await getLocal(authKey))[authKey];
 const protect=()=>chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
 const retryAlarm='ev-sync-retry';
 const noteFailure=async(phase,message,delay,forceRefresh=false,state={})=>{
  const at=Date.now(), retryAt=delay===null?null:at+delay;
  const next=retryAt===null?'esperando intervención del operador':`reintento en ${Math.ceil(delay/1000)} s`;
  await mutate(s=>({...s,problem:{phase,message,at,retryAt,forceRefresh,...state},
   log:[...s.log.slice(-999),`${new Date(at).toISOString()} — ${phase}: ERROR — ${message}; ${next}`]}));
  if(retryAt!==null)void withAbort(AbortSignal.timeout(10000),()=>chrome.alarms.create(retryAlarm,{when:retryAt})).catch(reportError);
 };
 const reportError=error=>console.warn('[EVA programador]',error.message);
 const wake=()=>void tick().catch(reportError);
 const callDownload=(request,signal)=>withAbort(signal,()=>download(request,signal));
 async function finishPause(){pauseRequested=true;pendingCertification=null;await mutate(s=>({...s,enabled:false,pausePending:false,log:[...s.log.slice(-999),`${new Date().toISOString()} — Sincronización pausada al finalizar el turno`]}));await chrome.storage.local.remove(authKey);await chrome.storage.session.remove(authKey);}

 async function renew(a,force){
  if(!a?.refresh)throw Object.assign(Error('No hay una sesión EVA disponible para renovar'),{invalidRefresh:true});
  if(!force&&a.expires*1000>Date.now()+600000)return a;
  const r=await requestEndpoint(`${a.url}/auth/v1/token?grant_type=refresh_token`,'Supabase /auth/v1/token',{method:'POST',headers:{apikey:a.key,'Content-Type':'application/json'},body:JSON.stringify({refresh_token:a.refresh}),signal:AbortSignal.timeout(30000)});
  if(!r.ok)throw await refreshHttpError(r);
  const v=await readJson(r,"Renovación EVA");if(!v.access_token||!v.refresh_token||!Number.isFinite(v.expires_in))throw Error('Respuesta de renovación inválida');
  const next={...a,token:v.access_token,refresh:v.refresh_token,expires:v.expires_at??Math.floor(Date.now()/1000)+v.expires_in};
  await protect();await chrome.storage.local.set({[authKey]:next});return next;
 }
 async function requestEndpoint(url,label,options){
  try{return await fetch(url,options);}
  catch(error){throw Error(`${label}: ${error.name==='TimeoutError'?'tiempo de espera agotado':'fallo de conexión'}`,{cause:error});}
 }
 async function requestRpc(a,name,body,timeout=120000){const r=await requestEndpoint(`${a.url}/rest/v1/rpc/${name}`,`Supabase RPC ${name}`,{method:'POST',headers:{apikey:a.key,Authorization:`Bearer ${a.token}`,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(timeout)});return readJson(r,name);}
 async function rpc(a,name,body,timeout){
  try{return await requestRpc(a,name,body,timeout)}
  catch(error){
   if(!['eva_sales_live_window','ev_document_sync_plan'].includes(name)||!['TimeoutError','TypeError'].includes(error.cause?.name)||pauseRequested)throw error;
   await new Promise(resolve=>setTimeout(resolve,1200));
   if(pauseRequested)throw error;
   return requestRpc(a,name,body,timeout);
  }
 }
 let receipt={};
 async function tick(){if(running||changing||Date.now()<waitUntil)return;running=true;receipt={};let refreshPreview,pulse,heartbeat,renewing,leaseLost=false;let a,holder,leased=false,source,completed=false,phase='autorización';const timings={}, metrics={};const category=name=>/^(captura|descarga)/.test(name)?'download':/^(procesamiento)/.test(name)?'processing':name==='staging'?'staging':/^(publicación|actualización de saldos)/.test(name)?'publication':null;let mark=Date.now();const closePhase=()=>{const elapsed=Date.now()-mark;timings[phase]=Math.round(elapsed/1000);const key=category(phase);if(key)metrics[key]=(metrics[key]??0)+elapsed;};const step=name=>{if(category(phase)==='download')receipt.download=Date.now();closePhase();phase=name;mark=Date.now();activity={source,phase,started,phaseStarted:mark};};const detail=()=>Object.entries({...timings,[phase]:Math.round((Date.now()-mark)/1000)}).map(([k,v])=>`${k} ${v}s`).join(', ');const started=Date.now();try{
 const s=await read();
 if(s.pausePending){await finishPause();return;}
 if(!s.enabled||pauseRequested)return;
 const current=await mutate(value=>({...value,lastWakeAt:started,due:{items:started+intervals.items*60000,inventory:started+intervals.inventory*60000,salesDetails:started+intervals.salesDetails*60000,...value.due}}));
 if(s.problem?.requiresAction||Date.now()<(s.problem?.retryAt??0))return;
 try{a=await renew(await auth(),s.problem?.forceRefresh);}
 catch(e){
  const attempts=(s.problem?.refreshAttempts??0)+1;
  const delay=refreshRetryDelay(e,attempts);
  const hint=e.invalidRefresh?' Vuelve a autenticar y usa Renovar sesión.':
   delay===null?' Revisa la conexión o la sesión y usa Renovar sesión.':'';
  await noteFailure('Sesión EVA',e.message+hint,delay,true,{
   refreshAttempts:attempts,requiresAction:delay===null,reauthRequired:Boolean(e.invalidRefresh),
  });
  return;
 }
 if(probeSession && (s.netSuiteSession!=='verified'||Date.now()-(s.sessionChecked??0)>=300000)){
  let ok=false;
  try{ok=await withAbort(AbortSignal.timeout(15000),probeSession);}catch{}
  await mutate(v=>({...v,sessionChecked:Date.now(),netSuiteSession:ok?'verified':'unverified'}));
  if(!ok){await noteFailure('Sesión NetSuite','No se pudo verificar la sesión en /app/center/card.nl',120000);return;}
 }
 if(s.problem)await mutate(v=>({...v,problem:null}));

 const dueSource=nextBackgroundSource(current,Date.now());
 source=current.mode!=='intensive' && operational.has(dueSource) ? dueSource :
   Date.now()>=(s.deletedRecordsDue??0)?'deletedRecords':selectModeSource(current,dueSource);
 const recovery=current.documentaryRecovery;
 const savedAttempt=(await getLocal(documentaryBookmark))[documentaryBookmark];
 const interruptedAttempt=!pendingCertification && savedAttempt?.company===a.company
  && savedAttempt?.attempt && savedAttempt?.holder ? savedAttempt : null;
 if(a.company===cadOpenInvoicePolicy.companyId && current.mode!=='intensive' && source!=='deletedRecords'){
  if(interruptedAttempt||pendingCertification)source='openCertificationCapture';
  else if(current.financialProgress?.company===a.company)
   source=financialTurn(current,source,Date.now(),certificationProbeDue);
 }
 if(!source&&!pendingCertification&&a.company===cadOpenInvoicePolicy.companyId&&current.mode!=='intensive'
   &&recovery?.ids?.length&&(recovery.failures??0)<3&&Date.now()<recovery.expiresAt&&Date.now()>=recovery.retryAt)source='openCertificationRecovery';
 // A legacy installation may probe once without a persisted rotation. Once
 // tracking starts, a failed or incomplete rotation must not use this shortcut.
 if(!source && a.company===cadOpenInvoicePolicy.companyId && current.mode!=='intensive'
   && current.financialProgress?.company!==a.company && Date.now()>=certificationProbeDue){
  source='openCertificationCapture';certificationProbeDue=Date.now()+300000;
 }
 if(!source && a.company===cadOpenInvoicePolicy.companyId && Date.now()>=scoreProbeDue &&
    Date.now()>=(current.financialProgress?.retryAt??0)){
  source='openCertificationScore';scoreProbeDue=Date.now()+60000;
 }
 if(!source)return;
 activity={source,phase,started,phaseStarted:Date.now()};
 pulse=setInterval(()=>{void chrome.storage.session.get(authKey).catch(()=>{});},20000);
 holder=source==='openCertificationCapture'?(pendingCertification?.holder??interruptedAttempt?.holder??crypto.randomUUID()):crypto.randomUUID();const base={target_company:a.company};
 await rpc(a,'ev_stage_authorize',base);
 leased=await rpc(a,'ev_background_lease',{...base,holder},15000);if(!leased){waitUntil=Date.now()+30000;await mutate(s=>({...s,log:s.log.at(-1)?.includes('turno ocupado')?s.log:[...s.log.slice(-999),`${new Date().toISOString()} — espera — turno ocupado; reintento automático`]}));return;}
 waitUntil=0;
 const renewLease=()=>{if(!renewing)renewing=rpc(a,'ev_background_lease',{...base,holder,renew_only:true},10000).then(ok=>{if(!ok)leaseLost=true;}).catch(()=>{leaseLost=true;}).finally(()=>{renewing=null;});return renewing;};
 let lastGuard=0;const guard=async()=>{if(Date.now()-lastGuard>=5000){await renewLease();lastGuard=Date.now();}if(leaseLost)throw Error('Turno perdido; publicación cancelada');};
 refreshPreview=async()=>{
  if(current.mode==='intensive')return;
  try{
   await guard();
   const changed=await rpc(a,'eva_score_preview_refresh',{c:a.company,h:holder},15000);
   if(changed>0)await mutate(v=>({...v,log:[...v.log.slice(-999),new Date().toISOString()+' EVA Score · fichas actualizadas '+changed]}));
  }catch{
   await mutate(v=>({...v,log:[...v.log.slice(-999),new Date().toISOString()+' EVA Score · proyección pendiente, se reintentará en la siguiente rotación']}));
  }
 };
 if(source==='openCertificationScore'){
  const processed=await rpc(a,'eva_documentary_score_cycle',{c:a.company,h:holder,take:35},10000);
  scoreProbeDue=Date.now()+60000;
  if(current.financialProgress?.company===a.company){
   await mutate(v=>({...v,financialProgress:{...v.financialProgress,
    drainUntil:processed===35?v.financialProgress.drainUntil:0,retryAt:0}}));
  }
  completed=true;return;
 }
 heartbeat=setInterval(()=>void renewLease(),15000);step('ventana');
 if(source==='openCertificationRecovery'){
  const controller=new AbortController();
  const check=async()=>{
   await guard();
   const latest=await read(),now=Date.now();
   if(pauseRequested||latest.pausePending||!latest.enabled||latest.mode==='intensive'
       ||now>=(latest.deletedRecordsDue??0)||selectModeSource(latest,nextBackgroundSource(latest,now),now))
     throw new Error('Turno operativo prioritario');
  };
  const timer=setInterval(()=>void check().catch(error=>controller.abort(error)),2000);
  try{
   const recoveryResult=await recoverDocumentaryInvoices({ids:recovery.ids,guard:check,
    lookup:id=>callDownload({type:'eva-read-discrepant-invoice',invoiceId:id},AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])),
    download:async date=>(await callDownload({type:'eva-stage-ev-csv',report:'invoices',mode:'modified',from:date,to:date},
      AbortSignal.any([controller.signal,AbortSignal.timeout(90000)]))).csv,
    publish:async(csv,date)=>{
     clearInterval(timer);
     const staged=await stageDirect({source:'invoices',window:{mode:'modified',from:date,to:date},csv,guard,
      rpc:(name,body)=>rpc(a,name,{...base,...body})});
     await guard();
     await rpc(a,'ev_publish_pilot',{...base,target_source:'invoices',target_run:staged.run_id,holder});
     return staged.run_id;
    }});
   const handled=new Set([...recoveryResult.resolved,...recoveryResult.pending]);
   await mutate(v=>({...v,documentaryRecovery:{...recovery,ids:recovery.ids.filter(id=>!handled.has(id)),failures:0,retryAt:Date.now()+60000},
     log:[...v.log.slice(-999),`${new Date().toISOString()} - recuperacion documental: ${recoveryResult.resolved.length} sincronizados, ${recoveryResult.pending.length} conservados [${recoveryResult.pending.join(', ')}]; corrida ${recoveryResult.runId??'ninguna'}`]}));
   completed=true;
  }catch(error){
   await mutate(v=>({...v,documentaryRecovery:{...recovery,failures:(recovery.failures??0)+1,retryAt:Date.now()+300000},
    log:[...v.log.slice(-999),`${new Date().toISOString()} - recuperacion documental: ${error.message}`]}));
  }finally{clearInterval(timer);}
  return;
 }
 if(source==='deletedRecords'){
  const result=await syncDeletedRecords({download:callDownload,resume:s.deletedRecordsResume,
   onProgress:bookmark=>mutate(v=>({...v,deletedRecordsResume:bookmark})),guard:async()=>{
   if(pauseRequested||!(await read()).enabled)throw Error('Pausado: publicación documental diferida');
   await guard();
  },step,rpc:(name,body)=>rpc(a,name,{...base,holder,...body},15000)});
  await mutate(v=>({...v,deletedRecordsDue:Date.now()+300000,
   log:[...v.log.slice(-999),`${new Date().toISOString()} — deletedRecords: ${result.message}`]}));
  return;
 }
 if(source==='history'){const result=await historyStep({limits:s.historyLimits??{},rpc:(name,body)=>rpc(a,name,{...base,...body}),download:callDownload,guard,step,enabled:async()=>!pauseRequested&&(await read()).enabled&&((await read()).historyEnabled||(await read()).mode==='intensive')});await mutate(s=>({...s,historyResult:result,historyLimits:result.limits??s.historyLimits,historyDue:Date.now()+(result.delay??(s.mode==='intensive'?1000:60000)),financialTurns:0}));await record(source,true,started,`history: ${result.message} [${detail()}]`);return;}
 if(source==='salesDetails'){
  const window=await rpc(a,'eva_sales_live_window',base);
  const check=async()=>{
   if(pauseRequested||!(await read()).enabled)throw Error('Captura comercial pausada');
   await guard();
  };
  async function stageCommercial(range) {
   step('descarga comercial 2875');
   const capture=await callDownload({type:'eva-stage-ev-csv',report:source,...range},AbortSignal.timeout(110000));
   await check();
   if(capture.rows>=30000)throw Error('Captura comercial saturada');
   await rpc(a,'eva_sales_live_window',base,10000);
   return stageDirect({source,window:{...range,mode:'modified'},csv:capture.csv,
    rpc:(name,body)=>rpc(a,name,{...base,...body}),guard:check,onStaging:()=>step('staging comercial')});
  }
  const saved=(await read()).commercialCapture;
  const resume=canResumeCommercialCapture(saved,a.company,window);
  const staged=resume?null:await stageCommercial(window);
  const capture=resume?saved:{company:a.company,window,runId:staged.run_id,rows:staged.rows};
  if(!resume)await mutate(v=>({...v,commercialCapture:capture}));
  await check();step('publicación comercial');
  const publication={...base,holder,target_run:capture.runId,observed_day:capture.window.from,opened_at:capture.window.opened_at};
  async function publishOnce(staged) {
   // The publisher locks the lease row. A heartbeat cannot renew it during the RPC.
   return publishWithFreshCommercialLease({
    suspend:()=>clearInterval(heartbeat),
    renew:async()=>{
     await renewLease();
     if(leaseLost)throw Error('Turno perdido; publicación cancelada');
    },
    publish:()=>rpc(a,'eva_sales_live_publish',staged),
    resume:()=>{heartbeat=setInterval(()=>void renewLease(),15000);},
   });
  }
  async function publish(staged) {
   try {
    return await publishOnce(staged);
   } catch(error) {
    if(!canRetryCommercialPublish(error))throw error;
    await new Promise(resolve=>setTimeout(resolve,1500));
    await check();
    return publishOnce(staged);
   }
  }
  try{
   if(capture.rows>=4500){
    let cursor=capture.cursor??0, cap=capture.lineCap??5000, ready=false;
    for(let block=0;block<4&&!ready;block++){
     await check();
     step('preparación comercial por documentos');
     let progress;
     try{
      progress=await publishWithFreshCommercialLease({
       suspend:()=>clearInterval(heartbeat),
       renew:async()=>{
        await renewLease();
        if(leaseLost)throw Error('Turno perdido; preparación cancelada');
       },
       publish:()=>rpc(a,'eva_sales_prepare_batch',{c:a.company,h:holder,r:capture.runId,cursor_doc:cursor,line_cap:cap},15000),
       resume:()=>{heartbeat=setInterval(()=>void renewLease(),15000);},
      });
     }catch(error){
      if(error.code==='PGRST202'&&cursor===0){ready=true;break;}
      if(error.code==='57014'&&cap>100){
       cap=Math.max(100,Math.floor(cap/2));
       await mutate(v=>({...v,commercialCapture:{...capture,cursor,lineCap:cap}}));
       return;
      }
      throw error;
     }
     if(!Number.isSafeInteger(progress?.cursor)||progress.cursor<cursor
        ||!Number.isInteger(progress.prepared)||progress.prepared>capture.rows
        ||progress.total!==capture.rows||Boolean(progress.ready)!==(progress.prepared===capture.rows))
      throw Error('Progreso comercial incompatible con la captura');
     cursor=progress.cursor;
     ready=progress.ready;
     await mutate(v=>({...v,commercialCapture:{...capture,cursor,lineCap:cap}}));
    }
    if(!ready)return;
   }
   let result=await publish(publication);
   if(result.confirmation_dates){
    const confirmationRuns=[];
    for(const date of result.confirmation_dates){
    const confirmation=await stageCommercial({mode:result.confirmation_mode,from:date,to:date});
    confirmationRuns.push(confirmation.run_id);
   }
    await check();step('publicación comercial confirmada');
    result=await publish({...publication,confirmation_runs:confirmationRuns});
    if(result.confirmation_dates)throw Error('Las capturas agrupadas no confirman las líneas retiradas');
   }
   await mutate(v=>({...v,commercialCapture:null}));
   if(result.documents>0)receipt.changed=Date.now();
  completed=true;await record(source,true,started,`salesDetails ${window.from}: ${result.documents} documentos cambiados [${detail()}]`);
  }catch(error){
   if(error.code&&!canRetryCommercialPublish(error)&&!/Capacity stop/i.test(error.message)){
    await mutate(v=>({...v,commercialCapture:null}));
   }
   throw error;
  }
  return;
 }
 if(source==='openCertificationCapture'){
  const clearBookmark=()=>chrome.storage.local.remove(documentaryBookmark);
  if(interruptedAttempt){
   await rpc(a,'eva_documentary_reject',{c:a.company,h:holder,attempt:interruptedAttempt.attempt,
    diagnostic:{...interruptedAttempt.diagnostic,code:'interrupted_before_publication',
     message:'El proceso se reinició antes de vincular la evidencia documental',
     elapsedMs:Math.max(0,Date.now()-interruptedAttempt.started),
    }},4500);
   await clearBookmark();
   // Publication may have committed before the browser lost the reply.
   // A guarded score turn can resume it, never bind an interrupted capture.
   await mutate(v=>({...v,financialProgress:{company:a.company,completed:{},
    drainUntil:Date.now()+intervals.openInvoices*60000}}));
   completed=true;
   return;
  }
  if(pendingCertification && Date.now()-pendingCertification.started>=12*60000){
   const {attempt}=pendingCertification;
   await rpc(a,'eva_documentary_reject',{c:a.company,h:holder,attempt,diagnostic:{
    message:'Ventana documental vencida durante la espera de un turno libre',
   }},4500);
   pendingCertification=null;
   await clearBookmark();
   completed=true;
   return;
  }
  if(!pendingCertification){
   certificationProbeDue=Date.now()+300000;
   const attempt=await rpc(a,'eva_open_cert_claim',{c:a.company,h:holder},2500);
   await mutate(v=>({...v,financeProbe:{at:Date.now(),accepted:Boolean(attempt)},financialProgress:{...(v.financialProgress?.company===a.company?v.financialProgress:{}),company:a.company,probeAfter:certificationProbeDue}}));
   if(!attempt){await refreshPreview();completed=true;return;}
   pendingCertification={attempt,holder,started:Date.now(),captures:[]};
  }
  const {attempt,captures}=pendingCertification;
  const bookmark=async(stepName)=>{
   await protect();
   await chrome.storage.local.set({[documentaryBookmark]:{company:a.company,attempt,holder,
    started:pendingCertification.started,
    diagnostic:documentaryRejectionSummary({captures:captures.map(({report,rawSha256,total,startedAt,capturedAt})=>({
     report,hash:rawSha256,total,startedAt,capturedAt
    }))},null,stepName),
   }});
  };
  await bookmark("inicio de conciliación");
  const stopped=async()=>{
   const state=await read();
   return pauseRequested||leaseLost||state.pausePending||!state.enabled||state.mode==='intensive';
  };
  const controller=new AbortController();
  const monitor=setInterval(()=>{
   void stopped().then(stop=>{if(stop)controller.abort(new Error('Captura interrumpida'));})
    .catch(()=>controller.abort(new Error('Estado de sincronizaci?n no verificable')));
  },2000);
  const deferred=new Error('Turno operativo pendiente');
  const beforeStage=async()=>{
   await guard();
   if(await stopped())controller.abort(new Error('Captura interrumpida'));
   controller.signal.throwIfAborted();
   const state=await read(),now=Date.now();
   if(now>=(state.deletedRecordsDue??0))throw deferred;
  };
  const auditKey='evRejectedReconciliations';
  let rejection;
  const saveRejected=async record=>{
   await protect();
   const earlier=((await getLocal(auditKey))[auditKey]??[]).filter(entry=>entry.attempt!==attempt).slice(-11);
   await chrome.storage.local.set({[auditKey]:[...earlier,record]});
  };
  try{

   let index=0;
   const prepared=await prepareDocumentaryReconciliation({guard:async()=>{},onStage:step,
    onRejected:async evidence=>{
     const record={attempt,rejectedAt:new Date().toISOString(),...evidence,lookups:[]};
     rejection=record;
     const saveRejection=()=>saveRejected(record);
     await saveRejection();
     for(const document of evidence.documents.slice(0,3)){
      try{
       await beforeStage();
       const lookup=await callDownload({type:'eva-read-discrepant-invoice',invoiceId:document.id},
        AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]));
       record.lookups.push({id:document.id,at:new Date().toISOString(),...lookup});
       await saveRejection();
      }catch{break;}
     }
    },
    download:async(report,id)=>{
     await guard();
     if(index<captures.length)return captures[index++];
     await beforeStage();
     await bookmark(String(id)+" descarga "+String(index+1)+"/4");
     const startedAt=new Date().toISOString();
     const fetchControl=()=>callDownload({type:'eva-stage-ev-csv',report,mode:'all',certificationTotal:true},
      AbortSignal.any([controller.signal,AbortSignal.timeout(id===2894?invoiceControlBudgetMs+5000:170000)]));
     const response=id===2895?await captureIdControl(fetchControl,beforeStage,async(count,at)=>{
      step('Reintento 2895 · '+count);
      await mutate(v=>({...v,financeRetry:{at,count,source:report}}));
     }):await fetchControl();
     const capture={...response,report:id,startedAt,capturedAt:new Date().toISOString()};
     captures[index++]=capture;
     return capture;
    }});
   await guard();
   if(await stopped()) controller.abort(new Error('Publicación documental interrumpida'));
   controller.signal.throwIfAborted();
   await bookmark('publicación documental');
   step('publicación documental');
   const publication=await rpc(a,'eva_open_cert_publish_documentary',
    {c:a.company,h:holder,attempt,rows:prepared.rows,manifests:prepared.manifests},15000);
   const ready=publication.run_id && publication.reasons?.every(reason=>reason==='independent_attestation_pending');
   await mutate(v=>({...v,financialProgress:{company:a.company,completed:{},
    drainUntil:ready?Date.now()+intervals.openInvoices*60000:0,probeAfter:certificationProbeDue}}));
   await mutate(v=>({...v,documentaryRecovery:{ids:publication.pending??[],failures:0,retryAt:Date.now()+60000,expiresAt:Date.now()+55*60000},log:[...v.log.slice(-999),`${new Date().toISOString()} - conciliacion 2883/2895 ${publication.run_id}: ${publication.reasons.join(', ')}`]}));
   pendingCertification=null;
   await clearBookmark();
   completed=true;
   await refreshPreview();
  }catch(error){
   if(error!==deferred){
    const record=rejection??{attempt,rejectedAt:new Date().toISOString(),message:String(error.message).slice(0,300),
     captures:captures.map(item=>({hash:item.rawSha256,total:item.total,startedAt:item.startedAt,capturedAt:item.capturedAt})),documents:[]};
    try{
     if(!rejection)await saveRejected(record);
     if(!leaseLost){
      const diagnostic={...documentaryRejectionSummary(record,error,phase),
       elapsedMs:Date.now()-pendingCertification.started};
      await rpc(a,'eva_documentary_reject',{c:a.company,h:holder,attempt,diagnostic},4500);
      await clearBookmark();
     }
    }catch(auditError){reportError(auditError);}
    pendingCertification=null;
    throw error;
   }
  }finally{clearInterval(monitor);}
  return;
 }
 if(['openInvoices','openCreditMemos'].includes(source)){
  const capture=()=>retryNavigation(()=>callDownload({type:'eva-stage-ev-csv',report:source,mode:'all'},AbortSignal.timeout(110000)),()=>pauseRequested);
  step('captura abierta 1/2');const first=await capture();step('procesamiento');
  const rows=parseOpenDocuments(source,first.csv);if(pauseRequested)return;
  step('captura abierta 2/2');const second=await capture();step('procesamiento');
  const consensus=openConsensus(rows,parseOpenDocuments(source,second.csv));
  if(!consensus.rows.length)throw Error('Sin documentos coincidentes; saldos conservados');
  if(pauseRequested||!(await read()).enabled)return;
  step('actualización de saldos');await guard();const p=await rpc(a,'ev_refresh_open_documents',{...base,holder,target_source:source,rows:consensus.rows});
  receipt.pending=p.missing_retained;if(p.changed>0)receipt.changed=Date.now();
  completed=true;await record(source,true,started,`${source}: ${p.rows} coincidentes; ${p.changed} actualizados; ${consensus.different} diferentes; ${consensus.firstOnly}/${consensus.secondOnly} solo primera/segunda captura; ${p.missing_retained} saldos previos fuera del consenso (provisional) [${detail()}]`);return;
 }
 if(source==='unappliedPayments'){
 step('descarga 2889 (1/2)');const first=await callDownload({type:'eva-stage-ev-csv',report:source,mode:'all'},AbortSignal.timeout(110000));
 step('procesamiento');const rows=parseUnapplied(first.csv);if(pauseRequested)return;
 step('descarga 2889 (2/2)');const second=await callDownload({type:'eva-stage-ev-csv',report:source,mode:'all'},AbortSignal.timeout(110000));
 step('procesamiento');const canonical=r=>JSON.stringify(r.sort((a,b)=>a.payment_id.localeCompare(b.payment_id)));
 if(canonical(rows)!==canonical(parseUnapplied(second.csv)))throw Error('Capturas 2889 diferentes; se conserva el snapshot anterior');
 if(pauseRequested||!(await read()).enabled)return;
 step('publicación 2889');await guard();const p=await rpc(a,'ev_replace_unapplied_v2',{...base,holder,rows});
 receipt.pending=p.missing_retained;
 completed=true;await record(source,true,started,`${source}: publicado; ${p.rows} pagos (provisional); ${p.missing_retained} ausentes pendientes de verificar [${detail()}]`);return;
 }
 const w=await rpc(a,'ev_recovery_window',{...base,target_source:source});
 if(pauseRequested) return;
 step('recuperación');
 const pendingRun=await rpc(a,'ev_pending_recovery',{...base,target_source:source,holder});
 if(pauseRequested) return;
 if(pendingRun){
  step('publicación');await guard();
  const p=await rpc(a,'ev_publish_recovery',{...base,target_source:source,target_run:pendingRun,holder});
  if(p.new_rows>0||p.modified_rows>0)receipt.changed=Date.now();
  completed=true;await record(source,true,started,`${source}: publicación recuperada; nuevos ${p.new_rows}; modificados ${p.modified_rows}; idénticos ${p.unchanged_rows} [${detail()}]`);
  return;
 }
 let inventoryOpened=null;
 if(source==='inventory'){
  step('capacidad de inventario');
  const {capacity}=await rpc(a,'eva_sync_operations_status',{c:a.company},10000);
  const stop=Math.floor(Number(capacity?.assumed_limit_bytes)*0.85);
  const margin=stop-Number(capacity?.database_bytes);
  const reserve=(await read()).inventoryArchiveCompany===a.company?32_000_000:64_000_000;
  if(capacity?.state==='stop'||!Number.isFinite(margin)||margin<reserve)
   throw Error('Inventario diferencial aplazado: margen interno '+(Number.isFinite(margin)?Math.round(margin/1e6)+' MB':'desconocido')+'; mínimo '+reserve/1e6+' MB');
  inventoryOpened=new Date().toISOString();
 }
 step('descarga');
 const result=await callDownload({type:'eva-stage-ev-csv',report:source,mode:w.mode,from:w.from,to:w.to,
  certificationTotal:source==='inventory'},AbortSignal.timeout(source==='inventory'?175000:["customers","customerBalances"].includes(source)?200000:110000));
 receipt.download=Date.now();
 if(source==='inventory'){
  if(!Number.isSafeInteger(result.total)||result.total<1)
   throw Error('Inventario diferencial rechazado: TOTAL de NetSuite no verificable');
  if(!/^[a-f0-9]{64}$/.test(result.rawSha256??""))
   throw Error('Inventario diferencial rechazado: SHA-256 de captura no verificable');
  if(pauseRequested||!(await read()).enabled)return;
  const validated=validateEvCsv("inventory",result.csv);
  if(validated.rows!==result.total)throw Error('El contador de NetSuite no coincide con el inventario descargado');
  const parsed=parseCsv(result.csv), headers=parsed.shift().map(key=>key.trim());
  const rows=parsed.map(values=>Object.fromEntries(headers.map((key,index)=>[key,values[index]])));
  await guard();
  step('publicación diferencial de inventario');
  const published=await publishWithFreshCommercialLease({
   suspend:()=>clearInterval(heartbeat),
   renew:async()=>{await renewLease();if(leaseLost)throw Error('Turno perdido');},
   publish:()=>rpc(a,'eva_inventory_publish_complete',{c:a.company,h:holder,attempt:crypto.randomUUID(),
    opened:inventoryOpened,source_total:result.total,source_sha256:result.rawSha256,rows},20000),
   resume:()=>{heartbeat=setInterval(()=>void renewLease(),15000);},
  });
  await mutate(v=>({...v,inventoryArchiveCompany:a.company}));
  completed=true;
  if(published.new_rows>0||published.modified_rows>0)receipt.changed=Date.now();
  receipt.pending=published.missing_retained;
  await record(source,true,started,'Inventario diferencial: '+published.modified_rows+' modificados, '+published.new_rows+
   ' nuevos, '+published.unchanged_rows+' idénticos, '+published.missing_retained+' ausencias conservadas');
  return;
 }
 if(pauseRequested) return;
 step('procesamiento');
 const output=await stageDirect({source,window:w,csv:result.csv,onStaging:()=>step('staging'),rpc:(name,body)=>rpc(a,name,{...base,...body}),guard:async()=>{if(pauseRequested||!(await read()).enabled)throw Error('Pausado: staging conservado');await guard();}});
 const latest=await read();if(!latest.enabled||pauseRequested)throw Error('Pausado: staging conservado, no publicado');
 step('publicación');await guard();
 const p=await rpc(a,'ev_publish_recovery',{...base,target_source:source,target_run:output.run_id,holder});
 if(!p || (p.run_id && p.run_id!==output.run_id))throw Error('Publicación no confirmada para el lote descargado');
 if(p.new_rows>0||p.modified_rows>0)receipt.changed=Date.now();
 receipt.run=output.run_id;
 completed=true;await record(source,true,started,(p.empty_window?`${source}: sincronizado; sin movimientos (provisional)`:`${source}: publicado; nuevos ${p.new_rows}; modificados ${p.modified_rows}; idénticos ${p.unchanged_rows}`)+` [${detail()}]`);
 }catch(e){
  if(source)console.warn('[EVA sync]',source,phase,e.message);
  if(e.status===401)await noteFailure('Sesión EVA','Supabase rechazó el token de acceso; se intentará renovar',30000,true);
  if(source==='deletedRecords'){
   await mutate(v=>({...v,deletedRecordsDue:Date.now()+120000,
    log:[...v.log.slice(-999),`${new Date().toISOString()} — deletedRecords: ERROR — ${e.message}`]}));
  }else if(source==='openCertificationCapture'||source==='openCertificationScore'){
   if(source==='openCertificationScore' && (await read()).financialProgress?.company===a.company)
    await mutate(v=>({...v,financialProgress:{...v.financialProgress,retryAt:Date.now()+60000}}));
   await mutate(v=>({...v,log:[...v.log.slice(-999),`${new Date().toISOString()} — ${source}: ${e.message}`]}));
  }else if(source)await record(source,false,started,`${source}: ERROR — ${e.message} [${detail()}]`,e);
 }finally{
  try{
   closePhase();
   if(leased&&!leaseLost&&a.company===cadOpenInvoicePolicy.companyId&&reconciliationSources.includes(source)){
    await mutate(v=>{
     const progress=v.financialProgress?.company===a.company?v.financialProgress:{company:a.company};
     return {...v,financialProgress:{...progress,serverProbe:completed,completed:{...progress.completed,[source]:completed?Date.now():0}}};
    });
   }
   if(leased&&!leaseLost&&completed&&!pauseRequested&&source==='paymentApplications'
     &&a.company===cadOpenInvoicePolicy.companyId&&refreshPreview){
    await refreshPreview();
   }
   if(leased&&!leaseLost&&financialSources.includes(source)&&Object.keys(metrics).length){
    await rpc(a,'ev_record_ingest_phases',{target_company:a.company,holder,target_source:source,succeeded:completed,phases:metrics},2500).catch(()=>{});
   }
   if(completed&&leased&&!leaseLost&&!pauseRequested&&source==='customerBalances'){
    try{await rpc(a,'ev_financial_check',{target_company:a.company,holder});}
    catch(e){await mutate(s=>({...s,log:[...s.log.slice(-999),`${new Date().toISOString()} — Conciliación: ERROR — ${e.message}`]}));}
   }
  }finally{
   clearInterval(heartbeat);
   try{
    if(renewing)await renewing;
    if(leased)await rpc(a,'ev_scheduler_lease',{target_company:a.company,holder,release_lease:true},10000).catch(()=>{});
   }finally{
    clearInterval(pulse);
    activity=null;
    try{if((await read()).pausePending)await finishPause();}
    finally{running=false;}
   }
  }
  if(source&&!pauseRequested){
   const latest=await read();
   const delay=source==='history'?Math.max(1000,(latest.historyDue??0)-Date.now()):1000;
   setTimeout(wake,Math.min(delay,30000));
  }
 }
}
 async function record(source,ok,started,line,error){if(source==='history'){await mutate(s=>({...s,historyDue:ok?s.historyDue:Date.now()+historyRetryDelay(error,(s.historyFailures??0)+1),historyFailures:ok?0:(s.historyFailures??0)+1,financialTurns:0,log:[...s.log.slice(-999),`${new Date().toISOString()} — ${Math.round((Date.now()-started)/1000)}s — ${line}${ok?'':` · reintento previsto ${historyRetryDelay(error,(s.historyFailures??0)+1)/1000}s`}`]}));return;}await mutate(s=>({...s,receipts:{...s.receipts,[source]:{...s.receipts?.[source],attempt:started,...receipt,error:ok?null:line.slice(0,220)}},financialTurns:(s.financialTurns??0)+1,due:{...s.due,[source]:nextDue(source,Date.now(),ok,ok?0:(s.failures?.[source]??0)+1,started)},failures:{...s.failures,[source]:ok?0:(s.failures?.[source]??0)+1},log:[...s.log.slice(-999),`${new Date().toISOString()} — ${Math.round((Date.now()-started)/1000)}s — ${line}`]}));}
 async function ensure(){const existing=await chrome.alarms.get(alarm);if(existing?.periodInMinutes!==0.5)await chrome.alarms.create(alarm,{periodInMinutes:0.5});}
 let restoring;
 function restore(retry=true){
  if(!restoring)restoring=ensure().catch(error=>{
   reportError(error);
   if(retry)setTimeout(()=>restore(false),5000);
  }).finally(()=>{restoring=null;});
 }
 const startup=()=>{restore();wake();};
 chrome.alarms.onAlarm.addListener(x=>{if(x.name===alarm||x.name===retryAlarm){restore();wake();}});
 chrome.runtime.onStartup.addListener(startup);
 chrome.runtime.onInstalled.addListener(startup);
 restore();
 return async function command(request){if(request.type==='eva-background-status'){
  const caller=request.controlAuth;
  const saved=await auth();
  const origin='https://tqeufbxwkjnrkdsfnvcf.supabase.co';
  if(!caller?.token||!caller.key||caller.url!==origin||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(caller.company??'')||
    (saved&&(caller.company!==saved.company||caller.url!==saved.url)))
   throw Error('Diagn?stico restringido a la administraci?n de EVA.');
  if(await rpc(caller,'eva_admin_can_view_sync',{c:caller.company},8000)!==true)
   throw Error('Diagn?stico restringido a la administraci?n de EVA.');
  const s=await read();
  const timer=await chrome.alarms.get(alarm);
  if(timer?.periodInMinutes!==0.5)restore();
  return {...s,alarmAt:timer?.scheduledTime,running,activity,waitUntil,sources:s.mode==='financial'?financialSources:backgroundSources,
   coordinator:'hf3.1',controlVersion:7,adminStatusVersion:1,extensionVersion:chrome.runtime.getManifest().version};
 }if(['eva-background-mode','eva-background-history','eva-background-pause'].includes(request.type)){const a=await auth();const c=request.controlAuth;if(!a||!c?.token||c.company!==a.company)throw Error('Inicia sesión con permiso de sincronización CAD');await rpc({...a,token:c.token},'ev_stage_authorize',{target_company:a.company});}if(request.type==='eva-background-mode'){if(changing)throw Error('Control ocupado');if(!['normal','intensive','financial'].includes(request.mode))throw Error('Modo inválido');if(!(await read()).enabled)throw Error('Activa primero el programador');await mutate(s=>({...s,mode:request.mode,historyDue:0,historyEnabled:request.mode!=='financial'}));setTimeout(wake,0);return {ok:true};}if(request.type==='eva-background-history'){if(!await auth())throw Error('Activa primero la sincronización financiera');await mutate(s=>({...s,historyEnabled:request.enabled===true,historyDue:0}));return {ok:true};}if(changing)throw Error('Control ocupado');changing=true;try{if(request.type==='eva-background-clear'){const c=request.controlAuth;const a=await auth();if(!c?.token||!c.company||!c.key||!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(c.url)|| (a&&(a.company!==c.company||a.url!==c.url)))throw Error('Inicia sesión con permiso de sincronización CAD');await rpc(c,'ev_stage_authorize',{target_company:c.company});if(!['all','errors'].includes(request.scope))throw Error('Filtro inválido');await mutate(s=>({...s,log:request.scope==='errors'?s.log.filter(l=>!l.includes('ERROR')):[]}));return {ok:true};}if(request.type==='eva-background-pause'){await mutate(s=>({...s,pausePending:true}));if(!running)await finishPause();return {ok:true,pausePending:running};}if(running)throw Error('Espera que termine la ejecución');const a=request.auth;if(!a||!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(a.url)||!a.token||!a.refresh||!a.key||!a.company||!Number.isFinite(a.expires))throw Error('Configuración local inválida');await rpc(a,'ev_stage_authorize',{target_company:a.company});await protect();await chrome.storage.local.set({[authKey]:a});await chrome.storage.session.remove(authKey);waitUntil=0;const s=await read();await mutate(s=>({...s,enabled:true,pausePending:false,problem:null,sessionChecked:0,netSuiteSession:'unknown',due:Object.fromEntries(backgroundSources.map(source=>[source,s.due?.[source]??(financialSources.includes(source)?0:Date.now()+intervals[source]*60000)]))}));pauseRequested=false;await ensure();setTimeout(wake,0);return {ok:true};}finally{changing=false;}};
}
