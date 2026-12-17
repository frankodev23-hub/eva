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
 await db.exec(`
 create schema eva_sync;
 create table eva_sync.publication_pilot(company_id uuid,source text,run_id int,published_at timestamptz);
 create table eva_sync.open_balance_seen(company_id uuid,source text,last_seen_run int,internal_id text,amount_remaining text);
 create table eva_sync.invoices(company_id uuid,internal_id text,payload jsonb);
 create table eva_sync.document_exclusions(company_id uuid,document_type text,internal_id text);
 create function private.eva_customer_history_date(text) returns date language sql as $$select $1::date$$;
 create function private.eva_settlement_amount(text) returns numeric language sql as $$select $1::numeric$$;
 create function eva_sync.ev_numeric(text) returns numeric language sql as $$select $1::numeric$$;
 insert into eva_sync.publication_pilot values ('${company}','openInvoices',2,now());
 insert into eva_sync.invoices select company_id,internal_id,jsonb_build_object('customer_id',internal_id,'amount_remaining','10','currency','USD','status','Open','due_date',(now() at time zone 'America/New_York')::date-internal_id::integer) from customers;
 insert into eva_sync.open_balance_seen select company_id,'openInvoices',case when internal_id='30' then 1 else 2 end,internal_id,'10' from customers;
 truncate public.eva_transaction_archive;
 `);
 await db.exec(readFileSync('supabase/migrations/20261217090300_eva_portfolio_open_invoices.sql','utf8'));
 const page=async(desc,n)=>(await db.query("select internal_id from eva_catalog_seller_age($1,'',$2,'','',0,0,'all',$3)",[company,n,desc])).rows.map(x=>x.internal_id);
 assert.equal((await page(true,0))[0],'29');
 assert.equal((await page(false,0))[0],'1');
 for(const desc of [true,false])assert.equal((await page(desc,1)).at(-1),'30');
 const overdue=async days=>(await db.query("select internal_id from eva_catalog_seller($1,'',0,'','',$2,0,'all')",[company,days])).rows;
 assert.equal((await overdue(8)).length,22);
 assert.equal((await overdue(31)).length,0);
 await db.exec("update eva_sync.invoices set payload=payload||'{\"status\":\"Paid in Full\"}' where internal_id='29'; update eva_sync.open_balance_seen set amount_remaining='0' where internal_id='28'; insert into eva_sync.document_exclusions values ('"+company+"','invoice','27')");
 assert.equal((await overdue(8)).length,19);
 await db.exec("update eva_sync.publication_pilot set published_at=now()-interval '31 minutes'");
 await assert.rejects(overdue(1),{code:'P0484'});
 const scores=async role=>{
   await db.query("select set_config('test.role',$1,false)",[role]);
   return (await db.query("select eva_catalog_payment_scores($1,array['1','31'])->'scores' s",[company])).rows[0].s;
 };
 assert.deepEqual(await scores('seller'),{'1':82});
 assert.deepEqual(await scores('office'),{'1':82,'31':82});
 assert.equal(await scores('inactive'),null);
 assert.equal((await db.query("select has_function_privilege('anon','eva_catalog_payment_scores(uuid,text[])','execute') ok")).rows[0].ok,false);
 await t.test("Unified list filters scores before pagination, preserves scope and never reuses stale balances",async()=>{
  await db.exec(`
    create schema extensions;
    create function private.catalog_index_text(text,jsonb) returns text language sql as $$select $1$$;
    create function extensions.test_match(text,text) returns boolean language sql as $$select $1=$2$$;
    create operator extensions.%> (leftarg=text,rightarg=text,function=extensions.test_match);
    alter table private.eva_intelligence_policies add column approved_at timestamptz default now();
    create table private.eva_intelligence_snapshots(company_id uuid,model text,customer_id text,score int,policy_version int,evaluated_at timestamptz,source_run_id int);
    insert into private.eva_intelligence_policies(company_id,model,version,rules) values
      ('${company}','commercial',1,'{}'),('${company}','financial',3,'{"bands":[[90,"Excelente","excellent"],[75,"Saludable","healthy"],[0,"Otro","other"]]}');
    insert into private.eva_intelligence_snapshots select company_id,'commercial',internal_id,
      case when internal_id in ('30','31') then 82 when internal_id='2' then 95 else 52 end,1,now(),1 from customers;
    update customers set fields='{"Balance":"9999","Name":"Example"}';
    create function private.eva_balance_observation(uuid,text) returns jsonb language sql as $$
     select jsonb_build_object('fresh',$2<>'31','value',-13.04,'overdue',0)$$;
    update eva_sync.publication_pilot set published_at=now();
  `);
  const sql=readFileSync('supabase/migrations/20261217090500_eva_client_list.sql','utf8');
  await db.exec(sql);await db.exec(sql);
  const list=async p=>(await db.query("select eva_client_list($1,$2::jsonb) data",[company,JSON.stringify({sort:"name",direction:"asc",page:0,...p})])).rows[0].data;
  const selected={commercial:"75",low:75,high:89,payments:"healthy"};
  await db.exec("set test.role='office'");
  assert.equal((await list({})).rows.length,26);
  const office=await list(selected);
  assert.equal(office.total,2);
  assert.equal(office.rows.find(x=>x.internal_id==='31').fields.Balance,null);
  assert.equal(office.rows.find(x=>x.internal_id==='30').fields.Balance,-13.04);
  assert.equal((await list({...selected,payments:"excellent"})).total,0);
  await db.exec("set test.role='seller'");
  const seller=await list(selected);
  assert.equal(seller.total,1);assert.equal(seller.rows[0].internal_id,"30");
  assert.equal((await list({days:8,sort:"age",direction:"desc"})).rows[0].internal_id,"26");
  await db.exec("set test.role='inactive'");
  await assert.rejects(list({}),{code:"42501"});
  assert.equal((await db.query("select has_function_privilege('anon','eva_client_list(uuid,jsonb)','execute') ok")).rows[0].ok,false);
 });
});
