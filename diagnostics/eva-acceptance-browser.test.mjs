import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const playwright=process.env.EVA_PLAYWRIGHT_TEST_MODULE;
const company='12345678-1234-1234-1234-123456789abc';
const token='fixture.'+Buffer.from(JSON.stringify({role:'authenticated',exp:4102444800})).toString('base64url')+'.signature';
const runner=new URL('./eva-acceptance.mjs',import.meta.url);
const reads=['last_eva_netsuite_sync','customer_notifications_inbox','customer_dashboard_counts'];

function html(wrongCompany){
 return `<!doctype html><meta charset=utf-8><title>Fixture</title>
 <section class="eva-sales-pro">
 <label>Período<select id="period"><option value="month">Este mes</option><option value="custom">Rango</option></select></label>
 <button id="edit" hidden>Abrir · Editar</button>
 <dialog aria-label="Seleccionar rango de meses">
 ${['Desde','Hasta'].map(label=>`<div role="group" aria-label="${label}"><select><option>2025</option><option selected>2026</option></select><select>${['01','12'].map(month=>`<option>${month}</option>`).join('')}</select></div>`).join('')}
 <button id="run">Consultar rango</button></dialog>
 <label>Buscar cliente o factura<input type="search"></label><p id="loader"></p>
 <table class="eva-sales-table"><tbody></tbody></table></section>
 <script>
 const owner=${JSON.stringify(wrongCompany?'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa':company)};
 const api=(name,body)=>fetch('https://test.supabase.co/rest/v1/rpc/'+name+'?irrelevant=hidden-query-value',{
  method:'POST',headers:{authorization:${JSON.stringify('Bearer '+token)},apikey:'private-test-value','content-type':'application/json'},body:JSON.stringify(body)
 }).then(r=>r.json()).catch(()=>null);
 async function sales(day){
  document.querySelector('#loader').textContent='Consultando ventas';
  const filters={query:document.querySelector('input').value};
  const params={target_company:owner,first_day:'2026-12-01',last_day:day,filters};
  const [summary,detail]=await Promise.all([api('eva_sales_summary',params),api('eva_sales_page',params)]);
  document.querySelector('#loader').textContent=summary?.pending?.length?'Histórico parcial':'';
  document.querySelector('tbody').innerHTML=(detail||[]).map(()=>'<tr><td>Factura de prueba</td></tr>').join('');
 }
 const dialog=document.querySelector('dialog');
 document.querySelector('#period').onchange=()=>dialog.showModal();
 document.querySelector('#edit').onclick=()=>dialog.showModal();
 document.querySelector('#run').onclick=()=>{dialog.close();document.querySelector('#edit').hidden=false;sales('2026-12-11');};
 document.querySelector('input').oninput=()=>sales('2026-12-11');
 for(const name of ${JSON.stringify(reads)})for(let i=0;i<2;i++)api(name,{});
 api('claim_eva_netsuite_sync',{});
 sales('2026-12-11');
 </script>`;
}

const adapter=`
import {chromium as actual} from ${JSON.stringify(playwright?pathToFileURL(playwright).href:'')};
const fixture=async(request,override)=>{
 const rpc=new URL(request.url()).pathname.split('/').at(-1), params=override??request.postDataJSON();
 const missing=params.filters?.query==='INV370050';
 if(rpc==='eva_sales_summary')return {count:missing?0:1,total:missing?0:100,pending:params.last_day==='2026-12-11'?['2026-12-01']:[]};
 if(rpc==='eva_sales_page')return missing?[]:[{id:'100',number:'CONTROL',seller:'Fictional'}];
 return [];
};
export const chromium={launch:async options=>{
 const b=await actual.launch({...options,headless:true});
 return {close:()=>b.close(),newContext:async opts=>{
  const c=await b.newContext(opts);
  return {newPage:()=>c.newPage(),route:(pattern,fn)=>c.route(pattern,async route=>{
   const req=route.request();
   if(new URL(req.url()).hostname!=='test.supabase.co')return fn(route);
   const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type','Access-Control-Allow-Methods':'GET, POST, OPTIONS'};
   const send=data=>route.fulfill({status:200,json:data,headers:cors});
   return fn({
    request:()=>req,abort:()=>route.abort(),
    continue:async()=>req.method()==='OPTIONS'?route.fulfill({status:204,headers:cors}):send(await fixture(req)),
    fetch:async({postData})=>({status:()=>200,json:()=>fixture(req,postData)}),
    fulfill:async({response})=>send(await response.json()),
   });
  })};
 }};
}};
`;

async function runFixture(wrongCompany){
 const dir=await mkdtemp(join(tmpdir(),'eva-acceptance-test-'));
 const fake=join(dir,'playwright.mjs'), result=join(dir,'result.json');
 await writeFile(fake,adapter);
 const server=createServer((_req,res)=>{res.setHeader('Content-Type','text/html;charset=utf-8');res.end(html(wrongCompany));});
 await new Promise(done=>server.listen(0,'127.0.0.1',done));
 try{
  const child=spawn(process.execPath,[fileURLToPath(runner),
   '--playwright',fake,'--supabase','https://test.supabase.co','--company',company,
   '--role','admin','--samples','1','--last-closed','2026-12-10','--out',result,
   '--local',`http://127.0.0.1:${server.address().port}`]);
  const output=[];
  child.stdout.on('data',b=>{
   output.push(b.toString());
   if(b.toString().includes('pulse Enter'))setTimeout(()=>child.stdin.end('\n'),700);
  });
  child.stderr.on('data',b=>output.push(b.toString()));
  await new Promise((done,fail)=>{
   const timer=setTimeout(()=>{child.kill();fail(Error('Fixture runner timed out'));},45000);
   child.once('error',error=>{clearTimeout(timer);fail(error);});
   child.once('exit',()=>{clearTimeout(timer);done();});
  });
  const raw=await readFile(result,'utf8').catch(()=>{throw Error(output.join(''));});
  const all=raw+output.join('');
  for(const value of [token,'private-test-value','hidden-query-value',company,'Fictional'])assert.ok(!all.includes(value));
  return JSON.parse(raw);
 }finally{await new Promise(done=>server.close(done));}
}

test('Chrome offline permite las RPC verificadas, bloquea la escritura y distingue fecha cubierta', {skip:!playwright,timeout:50000},async()=>{
 const report=await runFixture(false);
 assert.equal(report.incomplete,undefined,JSON.stringify(report.failure));
 assert.equal(report.benchmarks.length,3);
 assert.ok(report.benchmarks.every(x=>x.samples===1&&x.errors===0&&x.pending===0));
 assert.equal(report.blockedNonReadRequests,1);
 assert.equal(report.unexpectedRpcBlocks,0);
 assert.equal(report.network.filter(x=>reads.includes(x.rpc)&&x.method==='POST'&&x.status===200).reduce((n,x)=>n+x.count,0),6);
 assert.ok(report.network.some(x=>x.rpc==='claim_eva_netsuite_sync'&&x.method==='POST'&&x.status===null&&x.reason==='sync_write_blocked'));
 assert.ok(report.coverage.some(x=>x.lastDay==='2026-12-11'&&x.pendingMonths.includes('2026-12-01')));
 assert.ok(report.coverage.some(x=>x.lastDay==='2026-12-10'&&x.pendingMonths.length===0));
});

test('Chrome offline localiza un panel de empresa equivocada antes del sondeo inicial', {skip:!playwright,timeout:50000},async()=>{
 const report=await runFixture(true);
 assert.deepEqual(report.failure,{stage:'detect_dashboard',window:null,sample:null,reason:'dashboard_company_mismatch'});
 assert.equal(report.benchmarks.length,0);
 assert.ok(!report.network.some(x=>x.stage==='query_baseline'));
});
