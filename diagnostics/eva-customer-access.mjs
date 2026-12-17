import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {pg_trgm} from '@electric-sql/pglite/contrib/pg_trgm';
const read=(file)=>readFileSync(file,'utf8').replaceAll('\r','');
const db=new PGlite({extensions:{pg_trgm}});
const sql=q=>db.exec(q);
const query=async(q,p=[])=> (await db.query(q,p)).rows;
const c='11111111-1111-1111-1111-111111111111',other='22222222-2222-2222-2222-222222222222';
try{
await sql(`create schema auth;create schema extensions;create extension pg_trgm with schema extensions;create schema private;create schema eva_sync;create schema eva_compact;
create role anon;create role authenticated;create role service_role;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
set check_function_bodies=off;`);
await sql(read('diagnostics/fixtures/employee-customer-scope.sql','utf8'));
await sql(`set check_function_bodies=on;
grant usage on schema auth,private to authenticated;
grant select on public.customers to authenticated;
alter table public.customers enable row level security;
create policy customers_read on public.customers for select to authenticated using (private.can_read_customer(company_id,location_key,sales_rep_key));
create table public.customer_eva_details(company_id uuid,customer_id text,discount_percent numeric);
create table if not exists public.billing_invoices(company_id uuid,customer_id text);
create table if not exists public.customer_financial_snapshots(company_id uuid,customer_id text);
alter table public.customer_eva_details enable row level security;
grant select,insert,update on public.customer_eva_details to authenticated;
create policy customer_eva_details_read on public.customer_eva_details for select to authenticated using (private.company_access(company_id) is not null);
create policy customer_eva_details_update on public.customer_eva_details for update to authenticated using (private.company_access(company_id) is not null);
create policy customer_eva_details_insert on public.customer_eva_details for insert to authenticated with check (private.company_access(company_id) is not null);
create policy customer_eva_details_field_scope on public.customer_eva_details as restrictive for all to authenticated using
(private.field_workspace(company_id) in ('management','other') or (private.field_workspace(company_id)='seller' and exists(select from public.customers c where c.company_id=customer_eva_details.company_id and c.internal_id=customer_eva_details.customer_id)));
insert into public.companies values ('${c}','A','5616726'),('${other}','B','5616726');
insert into public.customers(company_id,internal_id,location_key,sales_rep_key,fields)
select '${c}',k,l,s,jsonb_build_object('Name','Customer '||k,'Company Name','Customer '||k,'Sales Rep',s,'Customer Location',l,'CAD Territory',case when k='202' then 'INACTIVA' else '01' end,'Terms','COD')
from (values ('101','nj','alpha'),('102','nj','beta'),('201','nc','alpha'),('202','nc','beta'),('301',null,null)) as x(k,l,s);
insert into public.customers(company_id,internal_id,location_key,sales_rep_key,fields) values ('${other}','101','nj','alpha','{"Name":"Foreign"}');
insert into public.company_roles select gen_random_uuid(),'${c}',n,case when n='Owner' then 'owner' when n='Admin' then 'admin' else 'employee' end
from unnest(array['Owner','Admin','Facturación','Cuentas por cobrar','Ventas General','Conductor','Operaciones','Secretaría','Despachos','Otros','Vendedor','Subvendedor','Mixto','Sin cartera','Inactivo']) n;
insert into public.company_members(company_id,user_id,role_id,active,customer_location,sales_rep,additional_role_ids)
select '${c}',gen_random_uuid(),id,name<>'Inactivo',l,case when name<>'Sin cartera' then 'alpha' end,
case when name='Mixto' then array[(select id from public.company_roles where name='Subvendedor'),(select id from public.company_roles where name='Facturación')]
when name='Sin cartera' then array[(select id from public.company_roles where name='Vendedor')] end
from public.company_roles cross join unnest(array['nj','nc']) l;
insert into eva_sync.publication_history(company_id,source,published_at) values ('${c}','invoices',now()),('${c}','creditMemos',now());
`);
let members=await query('select m.user_id u,r.name role,m.customer_location loc from public.company_members m join public.company_roles r on m.role_id=r.id order by 2,3');
await sql(`insert into public.sales_invoice_months(company_id,month,invoices) values ('${c}','2025-05-01','[]');
insert into eva_sync.payments(company_id,internal_id,payload)
select company_id,'60'||internal_id,jsonb_build_object('customer_id',internal_id,'document_number','PAY'||internal_id,'transaction_date','12/04/2026','currency','USD','amount','25.00') from public.customers;
insert into public.customer_eva_details select company_id,internal_id,3 from public.customers;
insert into eva_sync.invoices(company_id,internal_id,payload)
 select company_id,'70'||internal_id,jsonb_build_object('customer_id',internal_id,'document_number','INV70'||internal_id,'transaction_date','12/01/2026','due_date','12/03/2026','amount','50.00','amount_remaining','25.00','status','Open','currency','USD') from public.customers;
insert into eva_sync.credit_memos(company_id,internal_id,payload)
select company_id,'80'||internal_id,jsonb_build_object('customer_id',internal_id,'document_number','CM80'||internal_id,'transaction_date','12/01/2026','amount','20.00','amount_remaining','10.00','status','Open','currency','USD') from public.customers;
insert into eva_sync.publication_pilot(company_id,source,published_at) values ('${c}','invoices',now()),('${c}','creditMemos',now()),('${c}','openInvoices',now());
update eva_sync.invoices set payload=payload||jsonb_build_object('last_modified_at','12/02/2026');
update eva_sync.publication_pilot set run_id='${c}';
insert into eva_sync.open_balance_seen(company_id,source,internal_id,last_seen_run,amount_remaining)
select company_id,'openInvoices',internal_id,company_id,'25.00' from eva_sync.invoices;
update eva_sync.open_balance_seen set modified='2026-12-02';
insert into private.eva_intelligence_policies(company_id,model,version,approved_at) values ('${c}','commercial',1,now());
insert into private.eva_intelligence_snapshots(company_id,model,policy_version,customer_id,evaluated_at,score)
select company_id,'commercial',1,internal_id,now(),60 from public.customers;
insert into eva_sync.unapplied_payments(company_id,payment_id,customer_id,payload,active,last_seen_run)
select company_id,'90'||internal_id,internal_id,jsonb_build_object('payment_number','P'||internal_id,'unapplied_amount','5.00'),true,company_id from public.customers;
insert into eva_sync.publication_pilot(company_id,source,published_at,run_id) values ('${c}','unappliedPayments',now(),'${c}');
insert into eva_compact.reporting_invoice_rows
select company_id,'2026-12-01','2026-12-01','70'||internal_id,jsonb_build_object('customerId',internal_id,'id','70'||internal_id,'number','INV70'||internal_id,'amount',5000,'location',location_key,'seller',sales_rep_key,'customer','Customer '||internal_id,'date','12/01/2026') from public.customers;
insert into eva_compact.sales_details_header(company_id,doc,customer_id) select company_id,('70'||internal_id)::bigint,internal_id::bigint from public.customers;
`);
async function as(m){await sql(`reset role;set request.jwt.claim.sub='${m.u}';set role authenticated;`)}
async function before(){
 const result={};
 for(const m of members){
  await as(m);
  const entry={};
  for(const k of ['101','102','201','202','301']){
    const vals=[];
    for(const expression of ["exists(select from public.customers where company_id=$1 and internal_id=$2)","public.can_read_customer_finances($1,$2)","exists(select from public.eva_history_page($1,$2,'invoice',null,null,0,'all','{}'))","exists(select from public.search_customers($1,$2,0) where internal_id=$2)"]){
     try{vals.push((await query('select '+expression+' ok',[c,k]))[0].ok?'Y':'-')}
     catch(e){if(e.code!=='42501')throw e;vals.push('-')}
    }
    entry[k]=vals.join('');
  }
  result[m.role+' '+m.loc]=entry;
 }
 console.log('Before: RLS, finance, invoices, search',JSON.stringify(result));
 await sql('reset role');
}
await before();
await sql('set check_function_bodies=off;');
await sql(read('supabase/migrations/20261216214000_eva_score_payment_behavior.sql','utf8'));
await sql('set check_function_bodies=on;');
await sql(read('supabase/migrations/20261217000400_eva_customer_read_scope.sql','utf8'));
const migration=read('supabase/migrations/20261217051000_eva_financial_consistency.sql','utf8');
await sql(migration);
await sql(migration);
await sql(`
insert into eva_sync.sync_runs(company_id,id,source,started_at,finished_at)
values ('${c}','${other}','customerBalances',now()-interval '5 minutes',now()-interval '4 minutes');
insert into eva_sync.publication_pilot(company_id,source,run_id,published_at)
values ('${c}','customerBalances','${other}',now()-interval '3 minutes');
update public.customers set fields=fields||'{"Balance":"783.51"}';
insert into eva_sync.customer_balances(company_id,run_id,source,payload,customer_id,updated_at)
select company_id,'${other}','customerBalances',jsonb_build_object('customer_id',internal_id,'balance',
 case internal_id when '101' then '-13.04' when '102' then '0.00' when '201' then '25.00' when '202' then '40.50' else '' end),
 internal_id,now()-interval '2 days' from public.customers where company_id='${c}';
`);
// All mutations below are in-memory PGlite fixtures, never remote data.
const assert=(await import("node:assert/strict")).default;
const financeMember=members.find(m=>m.role==='Facturación'&&m.loc==='nj');
const balanceRead=async id=>(await query(`select
 (select (fields->>'Balance')::numeric from public.search_customers($1,$2,0) where internal_id=$2) search,
 (public.ev_customer_reconciliation($1,$2)->>'official')::numeric card,
 public.ev_customer_reconciliation($1,$2)->>'status' reconciliation,
 public.eva_card_observation($1,$2)->'balance'->>'publication' publication`,[c,id]))[0];
async function verifyAmount(id,want){
 const r=await balanceRead(id);
 for(const key of ['card','search'])assert.equal(r[key]==null?null:Number(r[key]),want,id+' '+key+' '+JSON.stringify(r));
}
await as(financeMember);
for(const [id,v] of [['101',-13.04],['102',0],['201',25],['202',40.5],['301',null]])await verifyAmount(id,v);
const simulate=async query=>{await sql('reset role;begin;'+query);await as(financeMember)};
const undo=async()=>{await sql('rollback;');await as(financeMember)};
await simulate(`update eva_sync.payment_applications set updated_at=now();
insert into eva_sync.payments(company_id,internal_id,payload,updated_at) values ('${c}','99','{"customer_id":"101"}',now());`);
await verifyAmount('101',null);
await verifyAmount('102',0);
await undo();
await simulate("update eva_sync.sync_runs set started_at=now()-interval '1 hour';");
await verifyAmount('101',-13.04);await undo();
await simulate(`update eva_sync.publication_pilot set published_at=now()-interval '1 hour' where source='customerBalances';`);
await verifyAmount('101',null);await undo();
await simulate(`insert into eva_sync.sync_runs(company_id,id,source,started_at,status) values ('${c}','${c}','customerBalances',now(),'validated');`);
await verifyAmount('101',null);await undo();
await simulate(`
insert into eva_sync.sync_runs(company_id,id,source,started_at,finished_at,status,expected_rows,received_rows)
select '${c}','${c}',src,now(),now(),'validated',n,n from (values ('openInvoices',6),('openCreditMemos',1)) t(src,n);
update eva_sync.publication_pilot set result='{"rows":6}' where source='openInvoices';
insert into eva_sync.publication_pilot(company_id,source,run_id,published_at,result)
values ('${c}','openCreditMemos','${c}',now(),'{"rows":1}');
insert into eva_sync.open_balance_seen(company_id,source,internal_id,last_seen_run,amount_remaining)
values ('${c}','openCreditMemos','80101','${c}','10'),('${c}','openInvoices','7777','${c}','5');
insert into eva_sync.invoices(company_id,internal_id,payload) values ('${c}','7777','{"customer_id":"101","currency":"USD","status":"Open","amount_remaining":"5","document_number":"INV7777"}');
`);
const totals=(await query("select public.ev_customer_reconciliation($1,'101') a",[c]))[0].a;
assert.equal(totals.open,30);assert.equal(totals.credits,10);assert.equal(totals.unapplied,5);
assert.equal(totals.calculated,15);assert.equal(totals.official,-13.04);assert.equal(totals.status,'pending');
await undo();
await simulate(`update eva_sync.customer_balances set run_id='${c}' where customer_id='101';
insert into eva_sync.staging_rows(company_id,run_id,row_key,payload)
select company_id,'${other}',jsonb_build_array(customer_id),payload from eva_sync.customer_balances;`);
await verifyAmount('101',-13.04);
await sql("reset role;update eva_sync.staging_rows set payload='{}';");
await as(financeMember);await verifyAmount('101',null);await undo();
await simulate(`update eva_sync.invoices set payload=payload||'{"status":"Paid In Full","amount_remaining":".00"}'::jsonb where internal_id='70101';`);
const paid=await query("select document from public.eva_ops_search($1,'INV70101','general',0,'all')",[c]);
assert.equal(paid[0].document.balance,0);assert.equal(paid[0].document.status,'Paid In Full');
await undo();
await simulate(`update eva_sync.open_balance_seen set amount_remaining='19.00' where internal_id='70101';`);
const pending=await query("select document from public.eva_ops_search($1,'INV70101','general',0,'all')",[c]);
assert.equal(pending[0].document.balancePending,true);assert.equal(pending[0].document.balance,null);
await undo();
await sql('reset role;');
console.log('P0 balance freshness, unchanged staging, late data, settlement, conflicting open receipt OK');
const all=['101','102','201','202','301'];
const claims={};
const failures=[];
async function testCase(label,sqlText,params,expected){
  let actual;
  try{actual=(await query(sqlText,params))[0].ok===true}
  catch(e){if(e.code==='42501')actual=false;else {throw Error(label+' '+e.message+' '+e.where?.slice(-200))}}
  if(actual!==expected)failures.push([label,params.at(-1),actual,expected]);
}
for(const m of members){
 await as(m);
 const allowed=k=>m.role!=='Inactivo'&&m.role!=='Sin cartera'&&(!['Vendedor','Subvendedor','Mixto'].includes(m.role)||k===(m.loc==='nj'?'101':'201'));
 const req=all.filter(allowed);
 const start=failures.length;
 for(const [company,k] of [...all.map(id=>[c,id]),[other,'101']]){
   const want=company===c&&allowed(k);
   const checks={
     account:"public.ev_customer_reconciliation($1,$2) is not null",
     detailsTable:"exists(select from public.customer_eva_details where company_id=$1 and customer_id=$2)",
     paid:"exists(select from public.eva_customer_payments($1,$2,0) where id='60'||$2)",
     overdue:"(public.eva_financial_observations($1,array[$2]) -> $2 ->>'overdue')::numeric=25",
     rls:"exists(select from public.customers where company_id=$1 and internal_id=$2)",
     search:"exists(select from public.search_customers($1,$2,0) where internal_id=$2)",
     catalog:"exists(select from public.eva_catalog_filtered($1,'',0,false,'','','','',0,'all') where internal_id=$2)",
     shared:"exists(select from public.filtered_customer_catalog($1,'',0,true,'','','','') where internal_id=$2)",
     finance:"public.can_read_customer_finances($1,$2)",
     details:"public.eva_card_observation($1,$2) ? 'documents'",
     invoices:"exists(select from public.eva_history_page($1,$2,'invoice',null,null,0,'all','{}') where id='70'||$2)",
     credits:"exists(select from public.eva_history_page($1,$2,'credit',null,null,0,'all','{}') where id='80'||$2)",
     general:"exists(select from public.eva_ops_search($1,'INV70'||$2,'general',0,'all') where id='70'||$2)",
     forgedBilling:"exists(select from public.eva_ops_search($1,'CM80'||$2,'billing',0,'all') where id='80'||$2)",
     exact:"exists(select from public.eva_find_documents($1,'INV70'||$2,'general') where id='70'||$2)",
     print:"public.eva_document_print_detail($1,'INV70'||$2,'general','70'||$2,'invoice') is not null",
     payments:"exists(select from public.load_customer_financial_summary($1,$2) where kind='unappliedPayments' and documents->0->>'id'='90'||$2)",
     balance:"(public.eva_financial_observations($1,array[$2]) -> $2 ->>'open')::numeric=25",
     history:"exists(select from public.eva_customer_commercial_months($1,$2,'2026-12-01','2026-12-31') where invoices=1)",
     commercial:"exists(select from public.eva_commercial_read($1,array[$2]) where customer_id=$2)",
     score:"jsonb_array_length(public.eva_score_read($1,$2)->'rows')=1"
   };
   for(const [key,expr] of Object.entries(checks))await testCase(m.role+' '+m.loc+' '+key,'select ('+expr+') ok',[company,k],want);
 }
 if(m.role!=='Inactivo'){
   await testCase(m.role+' counts',"select (public.customer_dashboard_counts($1,false)->>'customers')::int=$2 ok",[c,req.length],true);
   await testCase(m.role+' score list',"select (public.eva_score_read($1,null,'all')->>'total')::int=$2 ok",[c,req.length],true);
 }
 if(['Vendedor','Ventas General','Owner','Admin'].includes(m.role)){
   await testCase(m.role+' export',"select jsonb_array_length(public.eva_sales_csv_rows($1,'2026-12-01','2026-12-31','{}'))=$2 ok",[c,req.length],true);
   await testCase(m.role+' trend',"select sum(invoices)=$2 ok from public.eva_sales_trend($1,'2026-12-01','2026-12-31','{}',true)",[c,req.length],true);
   await testCase(m.role+' chart',"select (public.eva_sales_summary($1,'2026-12-01','2026-12-31','2026-12-01','2026-12-31','{}')->>'count')::int=$2 ok",[c,req.length],true);
   await testCase(m.role+' report',"select jsonb_array_length(public.eva_sales_page($1,'2026-12-01','2026-12-31','{}','date',0))=$2 ok",[c,req.length],true);
 }
 if(m.role==='Cuentas por cobrar'){
   await testCase(m.role+' accounts',"select jsonb_array_length(public.eva_receivables_portfolio($1)->'customers')=5 ok",[c],true);
 }
 if(m.role==='Conductor'){
   await testCase('driver write',"with changed as (update public.customer_eva_details set discount_percent=80 returning *) select exists(select from changed) ok",[],false);
   try{await sql("insert into public.customer_eva_details select company_id,internal_id,10 from public.customers limit 1");throw Error('driver insert')}catch(e){if(e.code!=='42501')throw e}
 }
 const rows=await query('select internal_id from public.customers where company_id=$1 order by 1',[c]);
 claims[m.role+' '+m.loc]=[rows.map(x=>x.internal_id).join(','),failures.length-start];
 try{await sql("update public.customers set fields='{}' where internal_id='202'");throw Error('Unauthorized write')}catch(e){if(e.code!=='42501')throw e}
}
console.log(claims,failures.slice(0,12));if(failures.length)throw Error('access failures '+failures.length);
if(process.env.EVA_SCOPE_BROWSER){
 const {pathToFileURL}=await import('node:url');
 const {chromium}=await import(pathToFileURL(process.env.EVA_PLAYWRIGHT_TEST_MODULE).href);
 const base=process.env.EVA_ACTIVATION_TEST_URL;
 if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(base))throw Error('Local only');
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
 for(const m of members.filter(m=>['Secretaría','Despachos','Operaciones','Otros','Facturación','Conductor','Cuentas por cobrar','Ventas General','Subvendedor','Vendedor'].includes(m.role))){
  await as(m);
  const ctx=await browser.newContext({serviceWorkers:'block'});
  try{
  const user={id:m.u,email:'example@example.test',aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}};
  const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp=Math.floor(Date.now()/1000)+3600,token=enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub:m.u,role:'authenticated',exp})+'.synthetic';
  await ctx.addInitScript(s=>localStorage.setItem('sb-test-auth-token',JSON.stringify(s)),{access_token:token,refresh_token:'fixture',expires_at:exp,expires_in:3600,token_type:'bearer',user});
  const role='33333333-3333-3333-3333-333333333333';
  const personal=['Vendedor','Subvendedor'].includes(m.role);
  let calls=0;
  await ctx.routeWebSocket('wss://test.supabase.co/**',ws=>ws.close());await ctx.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url());
   if(url.origin===base)return route.continue();
   if(url.hostname!=='test.supabase.co')return route.abort();
   const reply=(json,status=200)=>route.fulfill({status,json,headers:{'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'*'}});
   if(r.method()==='OPTIONS')return reply({});
   const f=url.pathname.split('/').at(-1);
   if(f==='user')return reply(user);
   if(f==='companies')return reply([{id:c,name:'Company A',netsuite_account:'5616726'}]);
   if(f==='company_roles')return reply([{id:role,name:m.role,access_level:'employee'}]);
   if(f==='company_members')return reply(url.searchParams.get('select')?.startsWith('company_id')?[{company_id:c,company_roles:{access_level:'employee'}}]:
     {user_id:m.u,role_id:role,active:true,sales_rep:'alpha',customer_location:'nj',additional_role_ids:[],operational_roles:[],additional_locations:[]});
   if(f==='eva_dispatch_candidates')return reply({drivers:[],sheets:[],routes:[],vehicles:[]});
   if(['eva_seller_sales_health','eva_sales_live_status','eva_receivables_portfolio','eva_sales_products'].includes(f))return reply(null);
   const permitted=['eva_financial_revision','ev_customer_reconciliation','can_read_customer_finances','load_customer_financial_summary','eva_sales_summary','eva_sales_page','customer_dashboard_counts','customer_catalog_filter_options','eva_ops_search','search_customers','filtered_customer_catalog','eva_catalog_filtered','eva_catalog_seller','eva_history_page','eva_card_observation','eva_customer_payments'];
   if(permitted.includes(f)&&r.method()==='POST'){
     const data=r.postDataJSON(),keys=Object.keys(data);
     if(keys.some(k=>!/^[a-z_]+$/.test(k)))return reply({},400);
     try{
       const rows=await query('select * from public.'+f+'('+keys.map((k,i)=>k+'=> $'+(i+1)).join(',')+')',Object.values(data));
       if(f.includes('catalog')||f==='search_customers')calls++;
       return reply(['eva_financial_revision','ev_customer_reconciliation','can_read_customer_finances','eva_card_observation','eva_sales_summary','eva_sales_page','customer_dashboard_counts','customer_catalog_filter_options'].includes(f)?rows[0][f]:rows);
     }catch(e){console.log('RPC',f,e.message);return reply({code:e.code},403)}
   }
   return reply([]);
  });
  const page=await ctx.newPage();page.on('pageerror',e=>console.log('runtime',e.stack.slice(0,380)));page.setDefaultTimeout(30000);
  try{
   await page.goto(base+(m.loc==='nj'?'/employee':'/business')+'?customerId=202&company='+c,{waitUntil:'domcontentloaded'});
   const btn=page.getByRole('button',{name:/Buscar en EVA|Search EVA/i}).first();
   await btn.waitFor();
   if(personal&&await page.getByText('Customer 202',{exact:true}).count())throw Error('Direct URL leaked');
   await btn.click();
   const search=async k=>{
    const response=page.waitForResponse(r=>r.request().method()==='POST'&&/\/(filtered_customer_catalog|search_customers)$/.test(new URL(r.url()).pathname)&&r.request().postDataJSON().query_text===k);
    await page.locator('[cmdk-input]').fill(k);
    const res=await response;if(!res.ok())throw Error('search failed');
    return await res.json();
   };
   const away=m.loc==='nj'?'202':'102';
   const otherRows=await search(away);
   if(personal){
    if(otherRows.some(x=>x.internal_id===away))throw Error('portfolio search leak');
    await search(m.loc==='nj'?'101':'201');
   }
   const k=personal?(m.loc==='nj'?'101':'201'):away;
   const item=page.locator('[cmdk-item][data-value="'+k+'"]').first();
   const due={'101':'-$13.04','102':'$0.00','201':'$25.00','202':'$40.50'}[k];
   const live=m.role==='Facturación'&&m.loc==='nj';
   const publish=async amount=>{
    const start=Date.now();
    await sql(`reset role;
      update eva_sync.customer_balances set payload=payload||jsonb_build_object('balance','${amount}'::text) where customer_id='${k}';
      update eva_sync.publication_pilot set published_at=clock_timestamp() where source='customerBalances';
      set role authenticated;`);
    return start;
   };
   await item.getByText(due,{exact:true}).first().waitFor();
   if(live){
     const at=await publish('0.00');
     await item.getByText('$0.00',{exact:true}).first().waitFor({timeout:32000});
     console.log('P0 search refresh ms',Date.now()-at);
   }
   await item.click();
   const card=page.locator('[data-finance="balance"] dd');
   await card.getByText(live?'$0.00':due,{exact:true}).first().waitFor();
   if(live){
     const at=await publish('-13.04');
     await card.getByText('-$13.04',{exact:true}).first().waitFor({timeout:32000});
     console.log('P0 open card refresh ms',Date.now()-at);
     await publish('40.50');
   }
   await page.getByRole('tab',{name:/^Facturas$|^Invoices$/}).click();
   await page.getByRole('button',{name:new RegExp('^(Abrir|Open) INV70'+k+'$')}).waitFor();
   await page.getByRole('tab',{name:/^Historial$|^History$/}).click();
   await page.getByRole('button',{name:/Historial de pagos|Payment history/}).click();
   await page.getByText('PAY'+k,{exact:true}).first().waitFor();
   console.log('Chrome OK',m.role,m.loc,k,calls);
  }catch(e){console.log('Chrome failure',m.role,e.message.slice(0,170),(await page.locator('body').innerText()).slice(0,210));throw e}
  }finally{await ctx.close()}
 }
 }finally{await browser.close()}
} }catch(e){console.error(e.message,e.detail,e.hint,e.where?.slice(-420),e.internalQuery?.slice(0,200),e.query?.slice(Math.max(0,Number(e.position)-95),Number(e.position)+115));process.exitCode=1}finally{await db.close()}