import {readFile} from "node:fs/promises";
import test from "node:test";
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";

const sql=(await readFile('supabase/migrations/20261217000200_eva_operations3.sql','utf8')).replaceAll('\r','');
test("catalog masks apply independently and preserve C.O.D.", async()=>{
 const db=new PGlite();
 try{
 await db.exec('create schema private;'+sql.slice(sql.indexOf('create function private.eva_listing_match'),sql.indexOf('revoke all on function private.eva_listing_match')));
 const keys=['CAD Territory','Customer Location','Terms','Sales Rep'];
 for(let mask=0;mask<16;mask++){
  for(let missing=0;missing<16;missing++){
   const fields=Object.fromEntries(keys.map((k,i)=>[k,missing&(1<<i)?['  ','—',null,'N/A'][i]:i===2?'C.O.D.':'available']));
   const r=await db.query("select private.eva_listing_match($1,$2,'all') ok",[fields,mask]);
   assert.equal(r.rows[0].ok,!(mask&missing));
  }
 }
 }finally{await db.close()}
});
test("CM publication checks both sources, retains amounts, rejects duplicates and is idempotent",async()=>{
 const db=new PGlite();
 try{
 await db.exec(`create schema private;create schema eva_sync;create schema eva_compact;create role anon;create role authenticated;
 create table credit_drafts(company_id uuid,id uuid primary key,workflow_status text,credit_date date,details jsonb,po text,netsuite_document_number text);
 create table eva_sync.credit_memos(company_id uuid,internal_id text,payload jsonb);
 create table eva_compact.sales_details_header(company_id uuid,doc bigint,customer_id bigint,document_number int,po_check int);
 create table eva_compact.dictionary(company_id uuid,id int,value text);
 create function private.location_key(text) returns text language sql as $$select lower($1)$$;
 create function eva_sync.ev_numeric(text) returns numeric language sql as $$select $1::numeric$$;
 create function private.eva_customer_history_date(text) returns date language sql as $$select $1::date$$;
 create function eva_sync.document_excluded(uuid,text,text) returns boolean language sql as $$select false$$;
 create table eva_sync.publication_history(company_id uuid,source text,run_id uuid);
 `+sql.slice(sql.indexOf('create table private.eva_cm_links'),sql.indexOf('alter table private.eva_cm_links'))+
 sql.slice(sql.indexOf('create index eva_cm_by_po'),sql.indexOf('select private.eva_match_pending_cm(co.id')));
 const c="00000000-0000-4000-8000-000000000001";
 const details={submission:{date:'2026-12-16',po:'72368',customerId:'14220'},shops:[{internal_id:'14220',fields:{'Customer Location':'NJ'}}],reportLines:[{category:'PH',cells:[0,0,0,0,0,0,0,0,0,0,-22.49]}]};
 await db.query("insert into credit_drafts values($1,$1,'sent','2026-12-16',$2,'72368',null)",[c,details]);
 const add=async id=>db.query("insert into eva_sync.credit_memos values($1,$2,$3)",[c,id,{internal_id:id,customer_id:'14220',po_check:'72368',transaction_date:'2026-12-16',amount:'-22.49',location:'NJ',document_number:'CM'+id,currency:'USD'}]);
 const run=async()=>{await db.query("insert into eva_sync.publication_history values($1,'creditMemos',gen_random_uuid())",[c]);return (await db.query("select * from private.eva_cm_links")).rows[0]};
 assert.equal((await run()).state,'pending');
 await add('1');assert.equal((await run()).state,'review');
 await add('2');assert.equal((await run()).state,'ambiguous');
 await db.exec("delete from eva_sync.credit_memos where internal_id='2'");
 await db.query("insert into eva_compact.dictionary values($1,1,'CM1'),($1,2,'72368')",[c]);
 await db.query("insert into eva_compact.sales_details_header values($1,1,14220,1,2)",[c]);
 const match=await run();assert.equal(match.cm,'CM1');assert.deepEqual(await run(),match);
 const row=(await db.query('select * from credit_drafts')).rows[0];
 assert.equal(row.netsuite_document_number,null);assert.deepEqual(row.details,details);
 }finally{await db.close()}
});
