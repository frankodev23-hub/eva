import { fileURLToPath, pathToFileURL } from 'node:url';
import {join} from 'node:path';
import {mkdir, unlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

const origin=process.env.EVA_CREDIT_TEST_URL ?? 'http://localhost:3203';
assert.match(origin,/^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const modulePath=process.env.EVA_PLAYWRIGHT_TEST_MODULE;
assert.ok(modulePath,'Set EVA_PLAYWRIGHT_TEST_MODULE to the local Playwright module.');
const {chromium}=await import(pathToFileURL(modulePath));
const workspace=fileURLToPath(new URL('../',import.meta.url));
const fixtureDirectory=join(workspace,'app','eva-credit-inspection');
const fixturePage=join(fixtureDirectory,'page.tsx');
const directory=join(tmpdir(),'eva-203-credit-ui');
await mkdir(directory,{recursive:true});
const products=[
  {code:'08-1001',upc_code:'000000001001',display_name:'PH Fixture',sale_unit:'CASE 12',base_price:'24.00'},
  {code:'08-1002',upc_code:'000000001002',display_name:'Mix Fixture',sale_unit:'PCS',base_price:'5.00'},
  {code:'08-1003',upc_code:'000000001003',display_name:'GNA Fixture',sale_unit:'PCS',base_price:'7.00'},
];
const browser=await chromium.launch({channel:'chrome',headless:true});
let fixtureCreated=false;
try {
 await mkdir(fixtureDirectory,{recursive:true});
 await writeFile(fixturePage,`import { CreditWorkspace } from "../credit-workspace";
export default function CreditInspection() {
  return process.env.NODE_ENV === "development" ?
    <CreditWorkspace companyId="00000000-0000-4000-8000-000000000011" token="isolated-fixture" userLocation="009-NJ"/> : null;
}
`,{flag:'wx'});
 fixtureCreated=true;
 const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:true,viewport:{width:1440,height:1000},timezoneId:'America/New_York'});
 const history=[{key:'legacy',category:'Mix',cells:['000000001002','Mix anterior',1,'PIEZAS','LEGACY',null,5,'009-NJ',5]}];
 const page=await context.newPage();
 await page.clock.setFixedTime(new Date('2026-12-16T15:00:00-05:00'));
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname.endsWith('/monthly-export')){
   const report=url.searchParams.get('report'), category=url.searchParams.get('category'),month=url.searchParams.get('month');
   assert.equal(url.searchParams.get('location'),'009-NJ');
   assert.equal(month,'2026-12');
   const rows=await page.evaluate(()=>window.__creditReport());
   const body=execFileSync('python',['-c','import json,sys; from backend.credit_reports import build_credit_workbook; p=json.load(sys.stdin); sys.stdout.buffer.write(build_credit_workbook(p["rows"],p["report"],"all",p["category"]))'],{cwd:workspace,input:JSON.stringify({rows,report,category})});
   return route.fulfill({status:200,body,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}});
  }
  if(url.origin===origin)return route.continue();
  return route.abort();
 });
 await context.addInitScript(({products,history})=>{
  Object.defineProperty(navigator,'locks',{value:{request:async(...args)=>args.at(-1)({name:args[0]})},configurable:true});
  const nativeFetch=window.fetch.bind(window);
  let draft=null;
  window.__creditReport=()=>[...history,...(draft?.details.reportLines??[])];
  window.__creditDraft=()=>draft;
  window.__changePrice=()=>{products[1].base_price="99.00";};
  window.fetch=async (input,init={})=>{
   const url=new URL(input instanceof Request?input.url:input,location.origin);
   const name=url.pathname.split('/').at(-1);
   if(url.pathname.endsWith('/monthly-export') || (url.origin===location.origin&&!url.pathname.includes('/rest/')))return nativeFetch(input,init);
   const body=init.body ? JSON.parse(init.body):{};
   const json=value=>new Response(JSON.stringify(value),{status:200,headers:{'content-type':'application/json'}});
   if(name==='eva_midway_status')return json(products.slice(1).map((p,i)=>({
     upc:p.upc_code,item_id:String(i+1),ns_code:p.code,inactive:'No',candidates:1,price:Number(p.base_price),
   })));
   if(name==='credit_midway_products')return json(products.slice(1).map((p,i)=>({...p,upc:p.upc_code,description:p.display_name,price:Number(p.base_price),category:i?'GNA':'Mix',fixed_report_price:true})));
   if(name==='credit_products')return json(products);
   if(name==='credit_customer_choices')return json([{internal_id:'1',fields:{Name:'Cliente de prueba','Company Name':'Cliente de prueba','Customer Location':'009-NJ','Sales Rep':'Vendedor de prueba'}}]);
   if(name==='read_eva_credit_product_sales')return json([{customer:'Cliente de prueba',customer_id:'1',code:body.product_code,invoice:'INV-FIXTURE',description:'PH Fixture CASE X12',sales_price:'24.00'}]);
   if(name==='credit_monthly_product_metadata')return json(body.products.map(p=>({...p,expiry:'2026-12-22',lot:p.category==='PH'?null:'LOTE-SUGERIDO'})));
   if(name==='credit_drafts'){
     if(['POST','PATCH'].includes(init.method)){
       draft={...draft,...body,id:'00000000-0000-4000-8000-000000000033'};
       return json({id:draft.id});
     }
     if(url.searchParams.has('id'))return json(draft);
     return json(draft?[draft]:[]);
   }
   if(name==='credit_month_report')return json({credits:draft?1:0,locations:['009-NJ','011-NC'],
     rows:body.target_location==='011-NC'||body.target_month!=='2026-12-01'?[]:window.__creditReport()});
   return json([]);
  };
 },{products,history});
 page.setDefaultTimeout(6500);
 await page.goto(origin+'/eva-credit-inspection');
 await page.getByRole('tab',{name:'Nuevo crédito'}).click();
 await page.getByRole('textbox',{name:/PO/}).fill('PO-AISLADO-01');
 await page.getByRole('textbox',{name:'Buscar cliente principal'}).fill('Cliente de prueba');
 await page.getByRole('button',{name:'Buscar',exact:true}).click();
 await page.getByRole('button',{name:/Cliente de prueba/}).click();
 const code=page.getByRole('textbox',{name:'Código del producto',exact:true});
 const qty=page.getByRole('spinbutton',{name:'Cantidad',exact:true});
 for(const [index, product] of [...products,products[1]].entries()){
  if(index)await page.getByRole('button',{name:'Agregar producto',exact:true}).filter({visible:true}).last().click();
  await code.nth(index).fill(product.code);
  await qty.nth(index).fill(String(index+1));
  const meta=page.locator('tr[data-metadata=true]').nth(index);
  await meta.getByRole('button',{name:/Fecha de vencimiento/}).click();
  await page.getByRole('grid').getByRole('button').filter({hasText:/^22$/}).first().click();
  if(index)await meta.getByRole('textbox',{name:/lote/i}).fill(index===1?'MIX-A':index===2?'GNA-B':'MIX-C');
 }
 await page.getByRole('button',{name:/Consultar y previsualizar/}).click();
 await page.getByText(/Vista previa guardada/).waitFor();
 await page.getByRole('button',{name:/Guardar crédito/}).click();
 await page.getByText(/Crédito guardado/).waitFor();
 let draft=await page.evaluate(()=>window.__creditDraft());
 assert.equal(draft.details.entries.length,4);
 assert.deepEqual(draft.details.reportLines.map(row=>row.category),['PH','Mix','GNA','Mix']);
 assert.equal(draft.details.reportLines[1].cells[7],'009-NJ');
 assert.equal(draft.details.entries[1].midwayBase,5);
 const applied=draft.details.reportLines[1].cells[6];
 await page.evaluate(()=>window.__changePrice());
 await page.getByRole('tab',{name:'Créditos guardados'}).click();
 await page.getByRole('button',{name:/Abrir crédito de Cliente/}).click();
 await qty.nth(1).fill('4');
 await page.getByRole('button',{name:/Consultar y previsualizar/}).click();
 await page.getByText(/Vista previa guardada/).waitFor();
 await page.getByRole('button',{name:/Guardar crédito/}).click();
 await page.getByText(/Crédito guardado/).waitFor();
 draft=await page.evaluate(()=>window.__creditDraft());
 assert.equal(draft.details.entries[1].quantity,'4');
 assert.equal(draft.details.reportLines[1].cells[6],applied);
 assert.equal(draft.details.reportLines.length,4);
 await page.getByRole('tab',{name:'Reportes mensuales'}).click();
 for(const category of ['PH','Mix','GNA']){
  await page.locator('label').filter({hasText:/^Reporte/}).locator('select').selectOption(category);
  const exportButton=page.getByRole('button',{name:/Exportar Excel/});
  const pending=page.waitForEvent('download');
  await exportButton.click();
  const download=await pending;
  const file=join(directory,category+'.xlsx');
  await download.saveAs(file);
  const values=JSON.parse(execFileSync('python',['-c',
    'import json,sys; from openpyxl import load_workbook; ws=load_workbook(sys.argv[1]).worksheets[0]; print(json.dumps(list(ws.values),default=str))',file],{encoding:'utf8'}));
  const expected=await page.evaluate(category=>window.__creditReport().filter(row=>row.category===category).map(row=>row.cells),category);
  const tableRows=await page.locator('table tbody tr').evaluateAll(rows=>rows.map(row=>Array.from(row.cells,cell=>cell.innerText.trim())));
  assert.equal(tableRows.length,expected.length);
  assert.equal(values.length,expected.length+2);
  for(const [index,row] of expected.entries()){
   const workbook=values[index+1];
   for(const col of category==='PH'?[4,6,9,10]:[0,2,3,4,6,7,8]) {
    assert.equal(workbook[col],row[col]);
    assert.equal(tableRows[index][col],String(row[col]));
   }
   const expiry=category==='PH'?8:5;
   assert.equal(workbook[expiry]?.slice(0,10)??null,row[expiry]);
   assert.equal(tableRows[index][expiry],row[expiry]??String.fromCharCode(8212));
  }
  await page.screenshot({path:join(directory,category+'.png')});
 }
 await page.locator('label').filter({hasText:/^Locaci/}).locator('select').selectOption('011-NC');
 await page.getByText(/0 registros/).first().waitFor();
 await page.locator('label').filter({hasText:/^Locaci/}).locator('select').selectOption('009-NJ');
 await page.getByRole('combobox',{name:'Mes',exact:true}).selectOption('11');
 await page.getByText(/0 registros/).first().waitFor();
 await page.getByRole('button',{name:'Vencimientos y lotes'}).click();
 await page.getByText('1 de 1 productos · GNA').waitFor();
 await page.getByRole('combobox',{name:'Mes',exact:true}).selectOption('12');
 await page.getByRole('button',{name:'Año siguiente'}).click();
 await page.getByRole('combobox',{name:'Mes',exact:true}).selectOption('01');
 await page.getByText('GNA Fixture',{exact:true}).waitFor();
 const excel=page.waitForEvent('download');
 await page.getByRole('button',{name:/Exportar catálogo GNA/}).click();
 const master=join(directory,'catalog.xlsx');
 await (await excel).saveAs(master);
 execFileSync('python',['-c','import sys,openpyxl; s=openpyxl.load_workbook(sys.argv[1]).active; assert s.max_row==2 and s["A2"].value=="000000001003" and s["D2"].value==7',master]);
 await page.getByRole('button',{name:'Registros EVA'}).click();
 await page.getByText(/0 registros/).first().waitFor();
 await page.getByRole('button',{name:'Conciliación',exact:true}).click();
 await page.getByText('Sin registros EVA',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Catálogo maestro'}).click();
 await page.locator('label').filter({hasText:/^Reporte/}).locator('select').selectOption('Mix');
 await page.getByRole('searchbox').fill('08-1002');
 await page.getByText('Mix Fixture',{exact:true}).waitFor();
 console.log('Registro, edicion, guardados, reportes PH/Midway y XLSX comparados con el estado aislado.');
} finally {
 await browser.close();
 if(fixtureCreated)await unlink(fixturePage);
}
