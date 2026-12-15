import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {stdin,stdout} from 'node:process';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {parseCsv} from '../integrations/netsuite-browser/ev-csv.mjs';

const kpi='eva_sales_summary', detail='eva_sales_page';
const readRpc=new Set([kpi,detail,'read_eva_transaction_archive','read_eva_customer_documents',
 'read_eva_billing_documents','load_customer_financial_summary','read_eva_customer_products',
 'business_dashboard','company_customer_locations','company_sales_reps','can_read_customer_finances',
 'ev_customer_reconciliation','last_eva_netsuite_sync','eva_netsuite_manual_reports',
 'customer_notifications_inbox','load_receivables_snapshot','customer_dashboard_counts',
 'customer_catalog_filter_options','filtered_customer_catalog','seller_customer_catalog',
 'resolve_sales_customer','list_route_catalog_by_territory','ev_compact_monthly_volume','ev_monitor','ev_financial_check_history']);
const syncWrites=new Set(['claim_eva_netsuite_sync','release_eva_netsuite_sync']);
const targetNumber='INV370050', targetId='17885872';
const uuid=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const filters={seller:'',location:'',route:'',payment:'',customer:'',query:'',minimum:null,maximum:null};

function cutoff(at=new Date()) {
 const today=new Intl.DateTimeFormat('sv-SE',{dateStyle:'short',timeZone:'America/New_York'}).format(at);
 return new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10);
}
function percent95(values) {
 return values.length?Math.round([...values].sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1]):null;
}
function cites(value) {
 if(typeof value==='string')return value===targetId||value===targetNumber;
 if(Array.isArray(value))return value.some(cites);
 return value!==null&&typeof value==='object'&&Object.values(value).some(cites);
}
function denied(name,reply) {
 if(reply.status===403)return true;
 if(reply.status!==200)return false;
 if(name===detail)return Array.isArray(reply.data)&&reply.data.length===0;
 const d=reply.data;
 return d?.count===0&&d.total===0&&(d.available??0)===0&&
  ['customers','routes','sellers','locations','period_customers','months'].every(key=>Object.keys(d[key]??{}).length===0)&&
  Object.values(d.options??{}).every(value=>Array.isArray(value)&&value.length===0);
}
function isAuthenticated(header) {
 try {
  const p=JSON.parse(Buffer.from(header?.split(' ')[1]?.split('.')[1]??'','base64url').toString());
  return p.role==='authenticated'&&p.exp*1000>Date.now();
 }catch{return false;}
}
function dates(name,first,last) {
 const interval={first_day:first,last_day:last};
 return name===kpi?{...interval,portfolio_from:first,portfolio_to:last}:{...interval,page_number:0};
}
function safeRequest(url,method,local,remote){
 if(url.origin===local)return ['GET','HEAD','OPTIONS'].includes(method);
 if(url.origin!==remote)return false;
 if(method==='OPTIONS')return true;
 if(url.pathname.startsWith('/rest/v1/rpc/')){
  return ['GET','HEAD','POST'].includes(method)&&readRpc.has(url.pathname.slice('/rest/v1/rpc/'.length));
 }
 if(['GET','HEAD'].includes(method)){
  return url.pathname==='/auth/v1/user'||url.pathname.startsWith('/rest/v1/')||
   url.pathname.startsWith('/storage/v1/object/');
 }
 return method==='POST'&&url.pathname==='/auth/v1/token';
}
function requestDiagnostic(url,method,local,remote){
 const allowed=safeRequest(url,method,local,remote);
 const match=url.origin===remote?url.pathname.match(/^\/rest\/v1\/rpc\/([a-z][a-z_0-9]{0,79})$/):null;
 const rpc=match?.[1]??null;
 const reason=allowed?'allowed':url.origin!==remote&&url.origin!==local?'origin_not_allowed':
  syncWrites.has(rpc)?'sync_write_blocked':rpc&&!readRpc.has(rpc)?'rpc_not_verified_for_read':
  rpc?'rpc_method_not_allowed':'non_read_route_blocked';
 return {method,rpc,reason,allowed};
}
function asDate(value) {
 return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)?value:null;
}
function coverageDiagnostic(body,data) {
 return {
  firstDay:asDate(body?.first_day),lastDay:asDate(body?.last_day),
  pendingMonths:Array.isArray(data?.pending)?data.pending.map(asDate).filter(Boolean).slice(0,24):null,
 };
}
if(process.argv[2]==='--self-test'){
 assert.equal(cutoff(new Date('2026-12-11T04:59:00Z')),'2026-12-09');
 assert.equal(cutoff(new Date('2026-12-11T05:00:00Z')),'2026-12-10');
 assert.equal(percent95(Array.from({length:20},(_,i)=>20-i)),19);
 assert.equal(percent95([]),null);
 assert.equal(cites([{number:targetNumber}]),true);
 assert.equal(cites([{number:targetNumber+'1'}]),false);
 assert.equal(safeRequest(new URL('https://test.supabase.co/rest/v1/rpc/ev_stage_batch'),'POST','http://127.0.0.1:3010','https://test.supabase.co'),false);
 assert.equal(safeRequest(new URL('https://test.supabase.co/rest/v1/rpc/'+kpi),'POST','http://127.0.0.1:3010','https://test.supabase.co'),true);
 assert.equal(requestDiagnostic(new URL('https://test.supabase.co/rest/v1/rpc/claim_eva_netsuite_sync'),'POST','http://127.0.0.1:3010','https://test.supabase.co').reason,'sync_write_blocked');
 assert.equal(requestDiagnostic(new URL('https://test.supabase.co/rest/v1/rpc/last_eva_netsuite_sync'),'POST','http://127.0.0.1:3010','https://test.supabase.co').allowed,true);
 assert.equal(requestDiagnostic(new URL('https://test.supabase.co/rest/v1/rpc/list_route_catalog_by_territory'),'POST','http://127.0.0.1:3010','https://test.supabase.co').allowed,true);
 assert.equal(requestDiagnostic(new URL('https://test.supabase.co/rest/v1/rpc/add_route_catalog_at_territory'),'POST','http://127.0.0.1:3010','https://test.supabase.co').allowed,false);
 assert.equal(requestDiagnostic(new URL('https://test.supabase.co/rest/v1/rpc/unknown_rpc?secret=a'),'POST','http://127.0.0.1:3010','https://test.supabase.co').reason,'rpc_not_verified_for_read');
 assert.equal(denied(kpi,{status:200,data:{count:0,total:0,available:3}}),false);
 assert.equal(denied(detail,{status:401}),false);
 console.log('Autoprueba correcta. Sin acceso de red.');
 process.exit(0);
}
if(process.argv[2]==='--verify-csv'){
 const file=process.argv[3], knownControl=process.argv[4];
 if(!file?.toLowerCase().endsWith('.csv')||!knownControl||knownControl===targetNumber)
  throw Error('Indique un CSV UTF-8 y una factura control distinta.');
 const cells=parseCsv(await readFile(file,'utf8')).flat().map(s=>s.trim());
 const controlFound=cells.includes(knownControl), excludedFound=cells.includes(targetNumber)||cells.includes(targetId);
 console.log(JSON.stringify({controlFound,excludedFound,passed:controlFound&&!excludedFound}));
 process.exit(controlFound&&!excludedFound?0:1);
}

const args=new Map();
for(let i=2;i<process.argv.length;i+=2)args.set(process.argv[i],process.argv[i+1]);
const local=new URL(args.get('--local')??'http://127.0.0.1:3010');
const remote=new URL(args.get('--supabase')??'about:blank');
const role=args.get('--role'), company=args.get('--company'), otherSeller=args.get('--other-seller'),
 ownSeller=args.get('--own-seller');
const n=Number(args.get('--samples')??20);
const lastClosed=args.get('--last-closed')??cutoff();
const windows=[
 ['2025','2025-01-01','2025-12-31'],
 ['2026','2026-01-01',lastClosed],
 ['2025–2026','2025-01-01',lastClosed]
];
if(!['admin','seller','foreign'].includes(role)||!uuid.test(company??'')||
 !['127.0.0.1','localhost'].includes(local.hostname)||local.protocol!=='http:'||local.username||local.password||
 !/^[a-z0-9]+\.supabase\.co$/.test(remote.hostname)||remote.protocol!=='https:'||remote.username||remote.password||
 !/^2026-\d{2}-\d{2}$/.test(lastClosed)||!Number.isFinite(Date.parse(lastClosed))||
 new Date(lastClosed).toISOString().slice(0,10)!==lastClosed||lastClosed>cutoff()||!Number.isInteger(n)||n<1||n>30||
 (role==='seller'&&(!ownSeller||!otherSeller||ownSeller===otherSeller))||!args.get('--playwright')){
 throw Error('Revise los parámetros, el rango cerrado y los dos vendedores distintos.');
}
delete process.env.DEBUG;
delete process.env.PWDEBUG;
const {chromium}=await import(pathToFileURL(resolve(args.get('--playwright'))).href);
let browser,io,authHeaders,uiCompany,trial,outcome,stage='browser_setup',windowName=null,sampleNumber=null;
const report={role,lastClosed,samplesRequested:n,benchmarks:[],checks:[],blockedNonReadRequests:0,
 unexpectedRpcBlocks:0,network:[],coverage:[]};
const requests=new WeakMap(), networkEvents=new Map();
function recordNetwork(entry){
 const key=JSON.stringify(entry);
 const old=networkEvents.get(key);
 if(old)old.count++;
 else if(networkEvents.size<160)networkEvents.set(key,{...entry,count:1});
}
function diagnosticFailure(reason){
 const error=Error('Acceptance check failed');
 error.acceptanceReason=reason;
 return error;
}
try{
 browser=await chromium.launch({channel:'chrome',headless:false,args:['--disable-extensions']});
 io=createInterface({input:stdin,output:stdout});
 const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
 const page=await context.newPage();
 page.on('request',async request=>{
  const url=new URL(request.url());
  if(url.origin!==remote.origin)return;
  if(url.pathname==='/rest/v1/rpc/'+kpi&&['open_candidate','operator_login','detect_dashboard'].includes(stage)){
   try{uiCompany=request.postDataJSON().target_company;}catch{}
  }
  try{
   const [authorization,apikey]=await Promise.all([request.headerValue('authorization'),request.headerValue('apikey')]);
   if(isAuthenticated(authorization)&&apikey)authHeaders={authorization,apikey,'content-type':'application/json'};
  }catch{}
 });
 page.on('response',async response=>{
  const request=response.request(), event=requests.get(request);
  if(!event)return;
  recordNetwork({...event,status:response.status(),reason:response.ok()?'response':'http_error'});
  if(event.rpc===kpi&&['open_candidate','operator_login','detect_dashboard'].includes(event.stage)){
   try{
    const data=await response.json();
    report.coverage.push({stage:event.stage,status:response.status(),...coverageDiagnostic(request.postDataJSON(),data)});
   }catch{}
  }
 });
 page.on('requestfailed',request=>{
  const event=requests.get(request);
  if(event)recordNetwork({...event,status:null,reason:'request_failed'});
 });
 await context.route('**/*',async route=>{
  const request=route.request(), url=new URL(request.url());
  const {method,rpc,reason,allowed}=requestDiagnostic(url,request.method(),local.origin,remote.origin);
  const event={stage,method,rpc};
  if(!allowed){
   if(!['GET','HEAD','OPTIONS'].includes(request.method()))report.blockedNonReadRequests++;
   if(reason==='rpc_not_verified_for_read')report.unexpectedRpcBlocks++;
   recordNetwork({...event,status:null,reason});
   await route.abort();return;
  }
  if(url.origin===remote.origin&&(rpc||url.pathname==='/auth/v1/token'))requests.set(request,event);
  const name=url.pathname.slice('/rest/v1/rpc/'.length);
  const run=trial;
  if(!run||url.origin!==remote.origin||![kpi,detail].includes(name)){
   await route.continue();return;
  }
  const begin=performance.now();
  try{
   const old=request.postDataJSON();
   if(old.target_company!==company)throw diagnosticFailure('request_company_mismatch');
   const requestDates=dates(name,run.first,run.last);
   // Keep the Vendedor portfolio semantics, but clip its upper edge to the closed day.
   if(name===kpi&&role==='seller')requestDates.portfolio_from=old.portfolio_from;
   const response=await route.fetch({postData:{...old,...requestDates},timeout:15000,maxRedirects:0,maxRetries:0});
   const data=await response.json().catch(()=>null);
   const shape=name===kpi?typeof data?.count==='number':Array.isArray(data);
   if(run.samples[name])run.extraRequests++;
   run.samples[name]={ms:performance.now()-begin,status:response.status(),valid:shape,
    pending:name===kpi?(data?.pending?.length??0):0,
    rows:name===detail&&shape?data.length:null,positive:name===kpi&&shape?data.count>0:false,
    excludedVisible:cites(data)};
   if(name===kpi)report.coverage.push({stage:windowName??stage,status:response.status(),...coverageDiagnostic(requestDates,data)});
   // No response payload, headers or document data are written to disk.
   await route.fulfill({response});
   run.samples[name].delivered=true;
  }catch(error){
   run.samples[name]={error:error.acceptanceReason??(error.name==='TimeoutError'?'rpc_timeout':'rpc_transport_or_response'),ms:performance.now()-begin,delivered:true};
   await route.abort().catch(()=>{});
  }
 });
 stage='open_candidate';
 await page.goto(local.origin);
 stage='operator_login';
 await io.question(role==='foreign'
  ?'Inicie sesión con la identidad ajena y abra un panel de su propio alcance. Luego pulse Enter. '
  :'Inicie sesión y abra Facturación en Ventas General o Mis ventas, según su rol. Luego pulse Enter. ');
 stage='detect_authorized_session';
 if(!authHeaders||!isAuthenticated(authHeaders.authorization))throw diagnosticFailure('authenticated_request_not_observed');
 const root=page.locator('.eva-sales-pro:visible');
 if(role!=='foreign'){
  stage='detect_dashboard';
  await root.waitFor({timeout:10000});
  if(uiCompany!==company)throw diagnosticFailure(uiCompany?'dashboard_company_mismatch':'dashboard_summary_request_not_observed');
  if(await root.evaluate(e=>e.classList.contains('eva-personal-sales'))!==(role==='seller')){
   throw diagnosticFailure('dashboard_role_mismatch');
  }
 }
 const direct=async(name,body)=>{
  if(!authHeaders||!isAuthenticated(authHeaders.authorization))return {status:0,data:null};
  return page.evaluate(async ({url,headers,body})=>{
   try{
    const response=await fetch(url,{method:'POST',headers,body:JSON.stringify(body),redirect:'error',
     signal:AbortSignal.timeout(12000)});
    return {status:response.status,data:await response.json().catch(()=>null)};
   }catch{return {status:0,data:null};}
  },{url:remote.origin+'/rest/v1/rpc/'+name,headers:authHeaders,body});
 };
 const probe=async(name,where)=>direct(name,{target_company:company,
  ...dates(name,'2025-01-01',lastClosed),filters:{...filters,...where},...(name===detail?{sort_by:'date-desc'}:{})});
 const baseline={};
 stage='query_baseline';
 for(const name of [kpi,detail]){
  baseline[name]=await probe(name,{});
  await sleep(600);
 }
 if(role==='foreign'){
  report.checks.push({name:'empresa ajena',passed:[kpi,detail].every(name=>denied(name,baseline[name]))});
 }else{
  for(const [name,first,last] of windows){
   windowName=name;
   const metrics={kpi:[],page:[],ui:[]}, errorKinds={};
   let errors=0,pending=0,positivePages=0,excludedVisible=false;
   for(let i=0;i<n;i++){
    sampleNumber=i+1;
    stage='open_range_dialog';
    const dialog=root.getByRole('dialog',{name:'Seleccionar rango de meses'});
    const edit=root.getByRole('button',{name:/· Editar$/});
    if(await edit.count())await edit.click();
    else await root.locator('select:has(option[value="custom"])').selectOption('custom');
    stage='set_range_months';
    for(const [label,value] of [['Desde',first],['Hasta',last]]){
     const [year,month]=value.split('-'), group=dialog.getByRole('group',{name:label});
     await group.locator('select').nth(0).selectOption(year);
     await group.locator('select').nth(1).selectOption(month);
    }
    const run={first,last,samples:{},extraRequests:0}, start=performance.now();
    trial=run;
    try{
     stage='apply_range';
     await dialog.getByRole('button',{name:'Consultar rango'}).click();
     stage='wait_rpc_pair';
     for(let retry=0;retry<320&&!([kpi,detail].every(key=>run.samples[key]?.delivered));retry++)await sleep(50);
     const [a,b]=[run.samples[kpi],run.samples[detail]];
     if(!a?.delivered||!b?.delivered||!a.valid||!b.valid||a.status!==200||b.status!==200||run.extraRequests){
      const kind=run.extraRequests?'extra_requests':
       [a,b].map(r=>!r?.delivered?'timeout':r.error??(r.status!==200?'http_'+r.status:r.valid?'ok':'invalid_response')).join('/');
      errorKinds[kind]=(errorKinds[kind]??0)+1;
      errors++;break;
     }
     pending+=Number(a.pending>0);
     positivePages+=Number(a.positive&&b.rows>0);
     excludedVisible||=a.excludedVisible||b.excludedVisible;
     metrics.kpi.push(a.ms);metrics.page.push(b.ms);
     stage='wait_dashboard_render';
     await page.waitForFunction(expected=>{
      const el=[...document.querySelectorAll('.eva-sales-pro')].find(e=>e.getClientRects().length);
      return el&&!el.innerText.includes('Consultando ventas')&&!el.innerText.includes('Consultando facturas')&&
       !el.querySelector('[role="alert"]')&&el.querySelectorAll('.eva-sales-table tbody tr').length===expected;
     },b.rows,{timeout:4000});
     await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))));
     metrics.ui.push(performance.now()-start);
    }catch{errorKinds.ui_timeout_or_selector=(errorKinds.ui_timeout_or_selector??0)+1;errors++;break;}
    finally{trial=null;}
    await sleep(1000);
   }
   const p95Ms=Object.fromEntries(Object.entries(metrics).map(([k,v])=>[k,percent95(v)]));
   report.benchmarks.push({window:name,first,last,samples:metrics.ui.length,errors,errorKinds,pending,positivePages,excludedVisible,p95Ms,
    pass:n>=20&&!errors&&!pending&&!excludedVisible&&positivePages===n&&metrics.ui.length===n&&p95Ms.kpi<=2000&&p95Ms.page<=5000});
   if(errors||pending)break;
  }
  windowName=null;sampleNumber=null;stage='check_role_and_exclusions';
  const [baseKpi,basePage]=[baseline[kpi],baseline[detail]];
  const positive=baseKpi.status===200&&baseKpi.data?.count>0&&basePage.status===200&&basePage.data?.length>0;
  if(role==='seller'){
   const own=basePage.status===200&&Array.isArray(basePage.data)&&basePage.data.length>0&&basePage.data.every(row=>row.seller===ownSeller);
   const other=[];
   for(const name of [kpi,detail]){
    const r=await probe(name,{seller:otherSeller});
    // Personal KPI may still include the portfolio outside the selected filter.
    other.push(r.status===200&&(name===detail?Array.isArray(r.data)&&r.data.length===0:r.data?.count===0&&r.data.total===0));
    await sleep(600);
   }
   report.checks.push({name:'alcance vendedor',passed:own&&other.every(Boolean)});
  }
  const responses=[];
  for(const name of [kpi,detail]){
   responses.push([name,await probe(name,{query:targetNumber})]);await sleep(600);
  }
  report.checks.push({name:'exclusión en consultas de ventas',status:positive?'evaluado':'sin control positivo',
   passed:positive&&responses.every(([name,r])=>r.status===200&&!cites(r.data)&&
    (name===detail?Array.isArray(r.data)&&r.data.length===0:r.data?.count===0&&r.data.total===0))});
  const search=root.getByLabel('Buscar cliente o factura',{exact:true});
  const screen={first:'2025-01-01',last:lastClosed,samples:{},extraRequests:0};
  trial=screen;
  try{
   await search.fill(targetNumber);
   for(let retry=0;retry<320&&!([kpi,detail].every(key=>screen.samples[key]?.delivered));retry++)await sleep(50);
   const list=screen.samples[detail];
   const overview=screen.samples[kpi];
   const empty=await page.waitForFunction(()=>{
    const el=[...document.querySelectorAll('.eva-sales-pro')].find(e=>e.getClientRects().length);
    return el&&!el.querySelector('.eva-loading,[role="alert"],.eva-sales-table tbody tr');
   },null,{timeout:4000}).then(()=>true,()=>false);
   report.checks.push({name:'exclusión en pantalla de ventas',passed:positive&&empty&&list?.status===200&&
    list.valid&&list.rows===0&&!list.excludedVisible&&overview?.status===200&&overview.valid&&!overview.positive});
  }finally{trial=null;}
  // Evidence from the same endpoints used by customer and archive screens.
  if(role==='admin'){
   const lookup=await direct('read_eva_transaction_archive',{target_company:company,document_kind:'invoice',search_term:targetNumber});
   const finance=await direct('load_customer_financial_summary',{target_company:company,target_customer:'26037'});
   const billing=await direct('read_eva_billing_documents',{target_company:company,first_day:'2026-12-04',last_day:'2026-12-04'});
   for(const [name,r] of [['archivo',lookup],['ficha financiera',finance],['facturación',billing]]){
    report.checks.push({name,status:r.status,passed:positive&&r.status===200&&Array.isArray(r.data)&&!cites(r.data)});
   }
  }
 }
 outcome=report.unexpectedRpcBlocks===0&&report.benchmarks.every(item=>item.pass)&&report.checks.every(item=>item.passed)?0:1;
}catch(error){
 report.incomplete=true;
 report.failure={stage,window:windowName,sample:sampleNumber,
  reason:error.acceptanceReason??(error.name==='TimeoutError'?'timeout':'unexpected_runner_error')};
 console.error(`Ensayo incompleto en ${report.failure.stage}: ${report.failure.reason}`);
 outcome=1;
}finally{
 await browser?.close();io?.close();
 report.network=[...networkEvents.values()];
 if(args.get('--out'))await writeFile(resolve(args.get('--out')),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify(report,null,2));
}
process.exitCode=outcome;
