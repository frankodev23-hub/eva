import {test} from 'node:test';
import assert from 'node:assert/strict';
import {captureIdControl,financialTurn,reconciliationSources} from '../integrations/netsuite-browser/ev-scheduler.mjs';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
const failed=(status=null,bytes=0)=>new Error('NetSuite /app/common/search/searchresults.csv (openInvoiceIds): Failed to fetch '+JSON.stringify({status,bytes,phase:'headers'}));
test('2895 retries only transport failure before receiving headers, with renewed guards',async()=>{
 let calls=0,guards=0;
 const delays=[];
 const value=await captureIdControl(async()=>{if(++calls<3)throw failed();return 'verified later'},()=>guards++,()=>{},async ms=>delays.push(ms));
 assert.equal(value,'verified later');assert.equal(guards,3);
 assert(delays[0]>=2000&&delays[1]>=4000);
 for(const err of [failed(403),failed(null,3),new Error('bad hash')]){
  let tries=0;
  await assert.rejects(captureIdControl(()=>{tries++;throw err},()=>{},()=>{}),e=>e===err);assert.equal(tries,1);
 }
 let tries=0;
 await assert.rejects(captureIdControl(()=>{tries++;throw failed()},()=>{},()=>{},async()=>{}));
 assert.equal(tries,3);
});
test('a persisted probe avoids restart bursts and gets priority when due despite ordinary work',()=>{
 const now=Date.now(),progress={probeAfter:now+10,completed:Object.fromEntries(reconciliationSources.map(s=>[s,now]))};
 const state=JSON.parse(JSON.stringify({financialProgress:progress}));
 assert.equal(financialTurn(state,'invoices',now,0),'invoices');
 assert.equal(financialTurn(state,'invoices',now+10,0),'openCertificationCapture');
 assert.equal(financialTurn(state,'invoices',now+610000,0),'invoices');
});
test('card observation keeps negative balance distinct from missing amounts and enforces scope',async()=>{
 const db=new PGlite();
 try{
 await db.exec(`create role anon;create role authenticated;create schema private;create schema eva_sync;
 create table companies(id uuid,netsuite_account text);insert into companies values(md5('cad')::uuid,'5616726');
 create table private.eva_score_current(company_id uuid,customer_id text,evaluated_at timestamptz);
 create table eva_sync.publication_pilot(company_id uuid,source text,published_at timestamptz);
 create table eva_sync.customer_balances(company_id uuid,customer_id text,payload jsonb,updated_at timestamptz);
 insert into eva_sync.customer_balances values(md5('cad')::uuid,'13324','{"customer_id":"13324","balance":"-13.04"}',now());
 create function private.eva_intelligence_customers(uuid,text) returns table(company_id uuid,internal_id text) language sql as $$select id,$2 from public.companies where id=$1 and $2 in ('13324','allowed')$$;
 create function private.eva_settlement_amount(text) returns numeric language sql as $$select $1::numeric$$;`);
 await db.exec(readFileSync('supabase/migrations/20261217000300_eva_card_observation.sql','utf8'));
 await db.exec('set role authenticated');
 const read=async id=>(await db.query("select eva_card_observation(md5('cad')::uuid,$1) as data",[id])).rows[0].data;
 assert.equal((await read('13324')).balance.value,-13.04);
 assert.equal((await read('allowed')).balance,null);
 await assert.rejects(read('unauthorized'),e=>e.code==='42501');
 await db.exec('reset role;set role anon');
 await assert.rejects(read('13324'),e=>e.code==='42501');
 }finally{await db.close()}
});