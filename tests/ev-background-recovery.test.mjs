import test from 'node:test';
import assert from 'node:assert/strict';
import {installBackground} from '../integrations/netsuite-browser/ev-background.mjs';
import {withAbort} from '../integrations/netsuite-browser/ev-session.mjs';
import {financialSources,financialTurn,reconciliationSources} from '../integrations/netsuite-browser/ev-scheduler.mjs';
import {reports} from '../integrations/netsuite-browser/ev-csv.mjs';

const pilot='ev-sync-pilot', retry='ev-sync-retry';
const response=(body,status=200)=>new Response(JSON.stringify(body),{status});

test('a complete financial rotation gets a turn despite ordinary backlog, without bypassing intensive mode or cadence',()=>{
 const now=Date.now(),ordinary='salesDetails';
 const completed=Object.fromEntries(reconciliationSources.map(source=>[source,now]));
 const state={mode:'normal',financialProgress:{completed}};
 assert.equal(financialTurn(state,ordinary,now,0),'openCertificationCapture');
 assert.equal(financialTurn(state,ordinary,now,now+1),ordinary);
 assert.equal(financialTurn(state,'deletedRecords',now,0),'deletedRecords');
 assert.equal(financialTurn({...state,mode:'intensive'},ordinary,now,0),ordinary);
 for(const name of reconciliationSources){
  completed[name]=0;
  assert.equal(financialTurn(state,ordinary,now,0),ordinary);
  completed[name]=now;
 }
});

test('financial batches resume under the same scheduler after restart and stop on the last partial batch',async t=>{
 const {cadOpenInvoicePolicy:{companyId:company}}=await import('../integrations/netsuite-browser/ev-open-invoice-certification.mjs');
 // Score batches resume in free slots. Operational invoices have priority.
 const h=harness(t,{company,invoiceDue:false});
 h.data.evBackground.financialProgress={company,drainUntil:Date.now()+300000};
 let calls=0;
 globalThis.fetch=async(url,opts)=>{
  const rpc=url.split('/').at(-1);
  if(rpc==='eva_documentary_score_cycle'){
   assert.equal(JSON.parse(opts.body).take,35);
   return response(++calls===1?35:4);
  }
  return response(true);
 };
 h.install(async()=>true);
 await h.fire(pilot);
 assert.ok(h.data.evBackground.financialProgress.drainUntil>Date.now());
 h.install(async()=>true);
 await h.fire(pilot);
 assert.equal(calls,2);
 assert.equal(h.data.evBackground.financialProgress.drainUntil,0);
});

function harness(t,{expired=false,invoiceDue=false,documentsDue=false,company="11111111-1111-4111-8111-111111111111"}={}){
 let now=Date.now();
 t.mock.method(Date,'now',()=>now);
 t.mock.timers.enable({apis:['setTimeout']});
 const data={
  evBackground:{enabled:true,mode:'financial',deletedRecordsDue:documentsDue?0:now+3600000,log:[],due:Object.fromEntries(financialSources.map(source=>[source,invoiceDue&&source==='invoices'?0:now+3600000]))},
  evBackgroundAuth:{url:'https://tqeufbxwkjnrkdsfnvcf.supabase.co',company,key:'test-key',token:'old-test-token',refresh:'old-test-refresh',expires:now/1000+(expired?-1:3600)},
 };
 const storage={
  get:async key=>({[key]:structuredClone(data[key])}),
  set:async values=>Object.assign(data,structuredClone(values)),
  remove:async key=>delete data[key],
  setAccessLevel:async()=>{},
 };
 const alarms=new Map(), handlers={};
 t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected network request');});
 t.after(()=>delete globalThis.chrome);
 globalThis.chrome={
  storage:{local:storage,session:storage},
  alarms:{get:async name=>alarms.get(name),create:async(name,options)=>alarms.set(name,options),onAlarm:{addListener:f=>handlers.alarm=f}},
  runtime:{getManifest:()=>({version:'2.0.0'}),onStartup:{addListener:f=>handlers.startup=f},onInstalled:{addListener:f=>handlers.install=f}},
 };
 const controlAuth={...data.evBackgroundAuth,token:'admin-test-token'};
 let command;
 async function status(){
  const fetch=globalThis.fetch;
  globalThis.fetch=(url,options)=>{
   if(!url.endsWith('/eva_admin_can_view_sync'))return fetch(url,options);
   assert.equal(JSON.parse(options.body).c,controlAuth.company);
   return Promise.resolve(response(true));
  };
  try{return await command({type:'eva-background-status',controlAuth});}
  finally{globalThis.fetch=fetch;}
 }
 async function wait(){
  for(let i=0;i<80;i++){
   await new Promise(resolve=>setImmediate(resolve));
   if(!(await status()).running)return;
  }
  assert.fail('Scheduler did not release its local lock');
 }
 return {
  data,alarms,advance:ms=>{now+=ms;},
  install:(probe,download=async()=>assert.fail('Unexpected download'))=>{command=installBackground(download,probe);},
  status,
  fire:async name=>{if(name===retry)alarms.delete(name);handlers.alarm({name});await wait();},
  startup:async()=>{handlers.startup();await wait();},
 };
}

test('commercial line confirmation uses one alternate capture per date',async t=>{
 const h=harness(t);
 h.data.evBackground.mode='normal';
 h.data.evBackground.due.salesDetails=0;
 const downloaded=[],publications=[];
 const csv=reports.salesDetails.headers.join(',')+'\n';
 let run=0;
 globalThis.fetch=async(url,options)=>{
  const name=url.split('/').at(-1);
  const body=JSON.parse(options.body);
  if(name==='eva_sales_live_window')
   return response({mode:'modified',from:'2026-12-13',to:'2026-12-13',opened_at:'2026-12-13T15:00:00Z'});
  if(name==='ev_stage_begin_window')return response({run_id:`run-${++run}`});
  if(name==='ev_stage_finish')return response({run_id:body.target_run});
  if(name==='eva_sales_live_publish'){
   publications.push(body);
   return response(publications.length===1
    ?{confirmation_dates:['2026-12-11','2026-12-12'],confirmation_mode:'historical'}:{documents:2});
  }
  return response(true);
 };
 h.install(async()=>true, async({report,mode,from,to})=>{
  downloaded.push({report,mode,from,to});
  return {rows:0,csv};
 });
 await h.fire(pilot);
 assert.deepEqual(downloaded,[
  {report:'salesDetails',mode:'modified',from:'2026-12-13',to:'2026-12-13'},
  {report:'salesDetails',mode:'historical',from:'2026-12-11',to:'2026-12-11'},
  {report:'salesDetails',mode:'historical',from:'2026-12-12',to:'2026-12-12'},
 ]);
 assert.equal(publications[1].target_run,publications[0].target_run);
 assert.deepEqual(publications[1].confirmation_runs,['run-2','run-3']);
 assert.match((await h.status()).log.at(-1),/2 documentos cambiados/);
});

test('the document scheduler logs an HTTP 404 as an RPC error and retries',async t=>{
 const h=harness(t,{documentsDue:true});
 globalThis.fetch=async url=>url.endsWith('/ev_document_sync_plan')
  ?response({code:'PGRST202',message:'Function not found'},404)
  :response(true);
 h.install(async()=>true);
 await h.fire(pilot);
 const status=await h.status();
 assert.match(status.log.at(-1),/deletedRecords: ERROR.*ev_document_sync_plan: HTTP 404.*PGRST202/);
 assert.doesNotMatch(status.log.at(-1),/desactivada/);
 assert.equal(h.data.evBackground.deletedRecordsDue,Date.now()+120000);
});

test('network failure records the endpoint and retries after sleep or restart without losing the deadline',async t=>{
 const h=harness(t,{expired:true});
 let requests=0;
 globalThis.fetch=async url=>{
  assert.match(url,/\/auth\/v1\/token\?grant_type=refresh_token$/);
  if(++requests===1)throw TypeError('Failed to fetch');
  return response({access_token:'new-test-token',refresh_token:'new-test-refresh',expires_in:3600});
 };
 h.install(async()=>true);
 await h.fire(pilot);
 const failed=await h.status();
 assert.match(failed.problem.message,/Supabase \/auth\/v1\/token/);
 assert.match(failed.log.at(-1),/ERROR/);
 assert.doesNotMatch(failed.log.at(-1),/old-test-/);
 assert.equal(h.alarms.get(retry).when,failed.problem.retryAt);
 h.alarms.clear();
 h.install(async()=>true);
 await h.startup();
 assert.equal(requests,1);
 assert.equal(h.alarms.get(pilot).periodInMinutes,.5);
 h.advance(21*60000);
 await h.fire(pilot);
 assert.equal(requests,2);
 assert.equal((await h.status()).problem,null);
 assert.equal(h.data.evBackgroundAuth.refresh,'new-test-refresh');
});

test('an invalid refresh token stops renewal across restarts without exposing the response',async t=>{
 const h=harness(t,{expired:true});
 let requests=0;
 globalThis.fetch=async()=>{
  requests++;
  return response({error_code:'refresh_token_not_found',message:'private-refresh-token'},400);
 };
 h.install(async()=>true);
 await h.fire(pilot);
 const failed=await h.status();
 assert.equal(failed.problem.reauthRequired,true);
 assert.equal(failed.problem.requiresAction,true);
 assert.equal(failed.problem.retryAt,null);
 assert.match(failed.log.at(-1),/HTTP 400 \(refresh_token_not_found\)/);
 assert.doesNotMatch(failed.log.at(-1),/private-refresh-token/);
 assert.equal(h.alarms.has(retry),false);
 h.install(async()=>true);
 h.advance(21*60000);
 await h.startup();
 assert.equal(requests,1);
});

test('an unrecognized HTTP 400 stops without claiming the refresh token is invalid',async t=>{
 const h=harness(t,{expired:true});
 globalThis.fetch=async()=>response({error_code:'unrecognized-private-code'},400);
 h.install(async()=>true);
 await h.fire(pilot);
 const failed=await h.status();
 assert.equal(failed.problem.requiresAction,true);
 assert.equal(failed.problem.reauthRequired,false);
 assert.equal(failed.problem.retryAt,null);
 assert.doesNotMatch(failed.log.at(-1),/unrecognized-private-code/);
});

test('a transient Auth failure respects Retry-After and stops after four retries',async t=>{
 const h=harness(t,{expired:true});
 let requests=0;
 globalThis.fetch=async()=>{
  requests++;
  return requests===1?new Response('{}',{status:429,headers:{'Retry-After':'45'}}):response({},503);
 };
 h.install(async()=>true);
 await h.fire(pilot);
 for(const delay of [45000,30000,60000,120000]){
  assert.equal((await h.status()).problem.retryAt,Date.now()+delay);
  h.advance(delay);
  await h.fire(retry);
 }
 const failed=await h.status();
 assert.equal(requests,5);
 assert.equal(failed.problem.refreshAttempts,5);
 assert.equal(failed.problem.retryAt,null);
 assert.equal(failed.problem.requiresAction,true);
 assert.equal(failed.problem.reauthRequired,false);
});

test('a missing NetSuite session recovers on the retry alarm when the authorized session is available',async t=>{
 const h=harness(t);
 let signedIn=false;
 h.install(async()=>signedIn);
 await h.startup();
 assert.equal((await h.status()).problem.phase,'Sesión NetSuite');
 signedIn=true;
 h.advance(120000);
 await h.fire(retry);
 const status=await h.status();
 assert.equal(status.netSuiteSession,'verified');
 assert.equal(status.problem,null);
});

test('a rejected access token is renewed and the next publication uses the server lease',async t=>{
 const h=harness(t,{invoiceDue:true});
 const calls=[];
 let holder;
 globalThis.fetch=async(url,request)=>{
  const name=url.split('/').at(-1);
  calls.push(name);
  if(name.startsWith('token?'))return response({access_token:'new-test-token',refresh_token:'new-test-refresh',expires_in:3600});
  if(request.headers.Authorization==='Bearer old-test-token')return response({code:'PGRST301'},401);
  const body=JSON.parse(request.body);
  if(name==='ev_background_lease'){
   if(body.renew_only)assert.equal(body.holder,holder);
   else holder=body.holder;
  }
  if(name==='ev_scheduler_lease'||name==='ev_publish_recovery')assert.equal(body.holder,holder);
  if(name==='ev_pending_recovery')return response('run');
  if(name==='ev_publish_recovery')return response({new_rows:1,modified_rows:0,unchanged_rows:0});
  return response(true);
 };
 h.install(async()=>true);
 await h.fire(pilot);
 assert.equal((await h.status()).problem.forceRefresh,true);
 assert.ok(!calls.includes('ev_publish_recovery'));
 h.advance(120000);
 await h.fire(retry);
 assert.equal(calls.filter(name=>name==='ev_publish_recovery').length,1);
 assert.equal(calls.at(-1),'ev_scheduler_lease');
 assert.equal((await h.status()).problem,null);
});

test('an unresolved Chrome operation stops blocking when its abort signal fires',async()=>{
 const controller=new AbortController();
 const result=withAbort(controller.signal,()=>new Promise(()=>{}));
 await Promise.resolve();
 controller.abort();
 await assert.rejects(result,{name:'AbortError'});
});

test('after restart an abandoned lease prevents publication until the server allows acquisition',async t=>{
 const h=harness(t,{invoiceDue:true});
 let occupied=true, publications=0, acquired;
 globalThis.fetch=async(url,request)=>{
  const name=url.split('/').at(-1), body=JSON.parse(request.body);
  if(name==='ev_background_lease'){
   if(occupied)return response(false);
   if(!body.renew_only)acquired=body.holder;
   return response(body.holder===acquired);
  }
  if(name==='ev_pending_recovery')return response('existing-run');
  if(name==='ev_publish_recovery'){
   assert.equal(body.holder,acquired);
   publications++;
   return response({new_rows:1,modified_rows:0,unchanged_rows:0});
  }
  return response(true);
 };
 h.install(async()=>true);
 await h.startup();
 assert.equal(publications,0);
 assert.match((await h.status()).log.at(-1),/turno ocupado/);
 occupied=false;
 h.advance(180000);
 await h.fire(pilot);
 assert.equal(publications,1);
});

test('a new turn retries the same validated sales capture after an ambiguous HTTP failure', async t=>{
 const h=harness(t);
 h.data.evBackground.mode='normal';
 h.data.evBackground.due.salesDetails=0;
 const csv=reports.salesDetails.headers.join(',')+'\n';
 const published=[];
 let downloads=0;
 globalThis.fetch=async(url,options)=>{
  const name=url.split('/').at(-1);
  const body=JSON.parse(options.body);
  if(name==='eva_sales_live_window'){
   return response({mode:'modified',from:'2026-12-15',to:'2026-12-15',opened_at:new Date(Date.now()).toISOString()});
  }
  if(name==='ev_stage_begin_window')return response({run_id:'same-run'});
  if(name==='ev_stage_finish')return response({run_id:body.target_run});
  if(name==='eva_sales_live_publish'){
   published.push(body);
   if(published.length===1)throw new TypeError('connection lost');
   return response({documents:1});
  }
  return response(true);
 };
 h.install(async()=>true,async()=>{downloads++;return {rows:0,csv};});
 await h.fire(pilot);
 assert.equal(h.data.evBackground.commercialCapture.runId,'same-run');
 h.advance(h.data.evBackground.due.salesDetails-Date.now()+1);
 await h.fire(pilot);
 assert.equal(downloads,1);
 assert.equal(published.length,2);
 assert.equal(published[1].target_run,published[0].target_run);
 assert.equal(published[1].opened_at,published[0].opened_at);
 assert.equal(h.data.evBackground.commercialCapture,null);
});
test('commercial capacity stop returns before NetSuite download or staging', async t=>{
 const h=harness(t);
 h.data.evBackground.mode='normal';
 h.data.evBackground.due.salesDetails=0;
 const calls=[];
 globalThis.fetch=async url=>{
  const name=url.split('/').at(-1);
  calls.push(name);
  if(name==='eva_sales_live_window')return response({code:'P0001',message:'Capacity stop'},400);
  return response(true);
 };
 h.install(async()=>true);
 await h.fire(pilot);
 assert.ok(calls.includes('eva_sales_live_window'));
 assert.ok(!calls.some(name=>name.startsWith('ev_stage_begin')||name==='eva_sales_live_publish'));
 assert.match((await h.status()).log.at(-1),/Capacity stop/);
});
test('a restarted documentary worker closes the same unbound attempt with its last safe phase',async t=>{
 const {cadOpenInvoicePolicy}=await import('../integrations/netsuite-browser/ev-open-invoice-certification.mjs');
 const h=harness(t,{company:cadOpenInvoicePolicy.companyId});
 const holder='00000000-0000-4000-8000-000000000042';
 const attempt='00000000-0000-4000-8000-000000000043';
 h.data.evBackgroundAuth.company=cadOpenInvoicePolicy.companyId;
 h.data.evDocumentaryAttempt={company:cadOpenInvoicePolicy.companyId,holder,attempt,
  started:Date.now()-30000,diagnostic:{phase:'2883 descarga 3/4',captures:[]}};
 const rejected=[];
 globalThis.fetch=async(url,options)=>{
  const name=url.split('/').at(-1);
  if(name==='eva_open_cert_claim'||name==='eva_open_cert_publish_documentary')assert.fail(name);
  if(name==='eva_documentary_reject'){
   rejected.push(JSON.parse(options.body));
   if(rejected.length===1)return response({code:'57014',message:'timeout'},500);
  }
  return response(true);
 };
 h.install(async()=>true);
 await h.fire(pilot);
 assert.equal(h.data.evDocumentaryAttempt.attempt,attempt);
 await h.fire(pilot);
 assert.equal(h.data.evDocumentaryAttempt,undefined);
 assert.equal(rejected.length,2);
 for(const r of rejected){
  assert.equal(r.h,holder);
  assert.equal(r.attempt,attempt);
  assert.equal(r.diagnostic.phase,'2883 descarga 3/4');
  assert.equal(r.diagnostic.code,'interrupted_before_publication');
  assert.equal(r.diagnostic.elapsedMs,30000);
 }
});

test('four completed documentary captures bind before yielding to a newly due ordinary source',async t=>{
 const {cadOpenInvoicePolicy}=await import('../integrations/netsuite-browser/ev-open-invoice-certification.mjs');
 const h=harness(t,{company:cadOpenInvoicePolicy.companyId});
 h.data.evBackground.financialProgress={company:cadOpenInvoicePolicy.companyId,
  completed:Object.fromEntries(reconciliationSources.map(source=>[source,Date.now()]))};
 h.data.evBackground.due.invoices=Date.now();
 const attempt='00000000-0000-4000-8000-000000000043';
 let downloads=0,publication;
 globalThis.fetch=async(url,options)=>{
  const name=url.split('/').at(-1);
  if(name==='eva_open_cert_claim')return response(attempt);
  if(name==='eva_documentary_reject')assert.fail('Unexpected rejection');
  if(name==='eva_open_cert_publish_documentary'){
   publication=JSON.parse(options.body);
   return response({run_id:'controlled-run',pending:[],reasons:[]});
  }
  return response(true);
 };
 h.install(async()=>true,async({report})=>{
  downloads++;
  if(downloads===4)h.data.evBackground.due.invoices=Date.now();
  const {headers}=reports[report];
  const row={internal_id:'11',customer_id:'10',document_number:'INV11',location:'NJ',location_id:'3',
   currency:'USD',amount:'100.00',amount_paid:'20.00',amount_remaining:'80.00',created_at:'12/14/2026 8:49 pm',
   last_modified_at:'12/14/2026 8:49 pm',transaction_date:'12/14/2026',due_date:'12/30/2026',status:'Open'};
  return {csv:headers.join(',')+'\n'+headers.map(key=>row[key]??'').join(','),total:1,rawSha256:'a'.repeat(64)};
 });
 await h.fire(pilot);
 assert.equal(downloads,4);
 assert.equal(publication?.attempt,attempt);
 assert.ok(h.data.evBackground.financialProgress.drainUntil>Date.now());
 assert.deepEqual(publication.manifests.map(({report})=>report),[2895,2883,2883,2895]);
 assert.equal(h.data.evDocumentaryAttempt,undefined);
});

test('large commercial capture resumes from its persisted cursor before publishing',async t=>{
 const h=harness(t);
 h.data.evBackground.mode='normal';
 h.data.evBackground.due.salesDetails=0;
 const csv=reports.salesDetails.headers.join(',')+'\n';
 const cursors=[];
 let published=0,downloads=0;
 globalThis.fetch=async(url,options)=>{
  const name=url.split('/').at(-1), body=JSON.parse(options.body);
  if(name==='eva_sales_live_window')return response({mode:'modified',from:'2026-12-13',to:'2026-12-13',opened_at:new Date(Date.now()-1000).toISOString()});
  if(name==='ev_stage_begin_window')return response({run_id:'large-run'});
  if(name==='ev_stage_finish')return response({run_id:'large-run',rows:6000});
  if(name==='eva_sales_prepare_batch'){
   cursors.push(body.cursor_doc);
   return response({cursor:body.cursor_doc+1,prepared:(body.cursor_doc+1)*1000,total:6000,ready:body.cursor_doc===5});
  }
  if(name==='eva_sales_live_publish'){published++;return response({documents:60});}
  return response(true);
 };
 const download=async()=>{downloads++;return {rows:6000,csv};};
 h.install(async()=>true,download);
 await h.fire(pilot);
 assert.equal(published,0);
 assert.equal(h.data.evBackground.commercialCapture.cursor,4);
 h.install(async()=>true,download);
 await h.fire(pilot);
 assert.equal(published,1);
 assert.equal(downloads,1);
 assert.deepEqual(cursors,[0,1,2,3,4,5]);
 assert.equal(h.data.evBackground.commercialCapture,null);
});

test('inventory guard defers bootstrap before downloading when the measured margin is insufficient',async t=>{
 const h=harness(t);
 h.data.evBackground.mode='normal';
 h.data.evBackground.due.inventory=0;
 globalThis.fetch=async url=>{
  const name=url.split('/').at(-1);
  if(name==='eva_sync_operations_status')return response({capacity:{state:'warning',assumed_limit_bytes:10e9,database_bytes:8443400000}});
  if(name==='ev_pending_recovery')return response(null);
  if(name==='ev_recovery_window')return response({mode:'all'});
  if(name.startsWith('ev_stage_')&&name!=='ev_stage_authorize')assert.fail(name);
  return response(true);
 };
 h.install(async()=>true);
 await h.fire(pilot);
 assert.match((await h.status()).log.at(-1),/margen interno 57 MB.*64 MB/);
});

test('missing source counter or capture hash never falls back to legacy inventory staging',async t=>{
 const h=harness(t);
 h.data.evBackground.mode='normal';
 h.data.evBackground.due.inventory=0;
 let captures=0;
 globalThis.fetch=async url=>{
  const name=url.split('/').at(-1);
  if(name==='eva_sync_operations_status')return response({capacity:{state:'warning',assumed_limit_bytes:10e9,database_bytes:8400000000}});
  if(name==='ev_pending_recovery')return response(null);
  if(name==='ev_recovery_window')return response({mode:'all'});
  if(name==='eva_inventory_publish_complete'||name.startsWith('ev_stage_')&&name!=='ev_stage_authorize')assert.fail(name);
  return response(true);
 };
 h.install(async()=>true,async request=>{
  assert.equal(request.certificationTotal,true);
  return ++captures===1?{total:null}:{total:20603,rawSha256:null};
 });
 await h.fire(pilot);
 assert.match((await h.status()).log.at(-1),/TOTAL de NetSuite no verificable/);
 h.data.evBackground.due.inventory=0;
 await h.fire(pilot);
 assert.match((await h.status()).log.at(-1),/SHA-256 de captura no verificable/);
});

test('A recovered application publication refreshes the payment component within the existing lease',async t=>{
 const {cadOpenInvoicePolicy:{companyId:company}}=await import('../integrations/netsuite-browser/ev-open-invoice-certification.mjs');
 const h=harness(t,{company});
 h.data.evBackground.due.paymentApplications=0;
 const calls=[];
 globalThis.fetch=async(url,opts)=>{
  const name=url.split('/').at(-1);
  calls.push(name);
  if(name==='ev_pending_recovery')return response('fixture-run');
  if(name==='ev_publish_recovery')return response({new_rows:1,modified_rows:0,unchanged_rows:0});
  if(name==='eva_score_preview_refresh'){
   assert.equal(JSON.parse(opts.body).c,company);
   return response(1);
  }
  return response(true);
 };
 h.install(async()=>true);
 await h.fire(pilot);
 assert.equal(calls.filter(n=>n==='eva_score_preview_refresh').length,1);
 assert.ok(calls.indexOf('ev_publish_recovery')<calls.indexOf('eva_score_preview_refresh'));
 assert.equal(h.data.evBackground.enabled,true);
 assert.equal(h.data.evBackgroundAuth.company,company);
 assert.equal(h.data.evBackground.mode,'financial');
});
