import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

test('Oldest outstanding invoice precedes pagination and payment scores enforce company and portfolio',async t=>{
 const db=new PGlite();
 t.after(()=>db.close());
 const company='11111111-1111-1111-1111-111111111111';
 await db.exec(`
 create role anon;create role authenticated;create schema private;
 create table customers(company_id uuid, internal_id text, fields jsonb,location_key text,sales_rep_key text);
 create table eva_transaction_archive(company_id uuid,kind text,record_id text,document jsonb);
 create table private.eva_intelligence_policies(company_id uuid,model text,version int,rules jsonb);
 create table private.eva_behavior_cache(company_id uuid,customer_id text,metrics jsonb);
 create function private.eva_client_scope(uuid) returns table(portfolio boolean,rep text,locations text[]) language sql as $$
 select current_setting('test.role')='seller','a',array['NJ'] where $1='${company}' and current_setting('test.role')<>'inactive' $$;
 create function private.seller_portfolio(uuid) returns setof customers language sql as $$select * from public.customers where company_id=$1 and sales_rep_key='a'$$;
 create function private.followup_name_key(text) returns text language sql as $$select lower($1)$$;
 create function private.eva_listing_match(jsonb,integer,text) returns boolean language sql as $$select true$$;
 create function private.catalog_search_score(text,text,jsonb) returns numeric language sql as $$select 1::numeric$$;
 insert into customers select '${company}',i::text,'{}','NJ',case when i=31 then 'b' else 'a' end from generate_series(1,31)i;
 insert into eva_transaction_archive select '${company}','invoice',i::text,jsonb_build_object('customerId',i::text,'due',date '2020-02-01'-i,'balance',1) from generate_series(1,29)i;
 insert into eva_transaction_archive values ('${company}','invoice','x','{"customerId":"30","due":"2010-01-01","balance":9900,"status":"Paid in Full"}');
 insert into private.eva_behavior_cache select company_id,internal_id,'{"sample":3,"payment_score":82}' from customers;
 `);
 const sql=readFileSync('supabase/migrations/20261217083000_eva_catalog_age.sql','utf8');
 await db.exec(sql);await db.exec(sql);
 const page=async(desc,n)=>(await db.query("select internal_id from eva_catalog_seller_age($1,'',$2,'','',0,0,'all',$3)",[company,n,desc])).rows.map(x=>x.internal_id);
 assert.equal((await page(true,0))[0],'29');
 assert.equal((await page(false,0))[0],'1');
 for(const desc of [true,false])assert.equal((await page(desc,1)).at(-1),'30');
 const scores=async role=>{
   await db.query("select set_config('test.role',$1,false)",[role]);
   return (await db.query("select eva_catalog_payment_scores($1,array['1','31'])->'scores' s",[company])).rows[0].s;
 };
 assert.deepEqual(await scores('seller'),{'1':82});
 assert.deepEqual(await scores('office'),{'1':82,'31':82});
 assert.equal(await scores('inactive'),null);
 assert.equal((await db.query("select has_function_privilege('anon','eva_catalog_payment_scores(uuid,text[])','execute') ok")).rows[0].ok,false);
});
