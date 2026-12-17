import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {PGlite} from "@electric-sql/pglite";

test("additional driver collections reconcile a single check across invoices without changing the delivery or official balance",async()=>{
 const db=new PGlite();
 const c="11111111-1111-4111-8111-111111111111", driver="22222222-2222-4222-8222-222222222222",
  reviewer="33333333-3333-4333-8333-333333333333", foreign="44444444-4444-4444-8444-444444444444",
  id="55555555-5555-4555-8555-555555555555", other="66666666-6666-4666-8666-666666666666";
 const read=async(sql,args=[])=> (await db.query(sql,args)).rows;
 const v=async(sql,args=[])=>Object.values((await read(sql,args))[0])[0];
 try{
  await db.exec(`
   create role anon;create role authenticated;create role service_role;create schema auth;create schema private;create schema eva_sync;
   create function auth.uid() returns uuid language sql as $$select nullif(current_setting('fixture.user',true),'')::uuid$$;
   create table public.companies(id uuid primary key);
   create table private.eva_201_release_gates(company_id uuid primary key,extra_receipts boolean default false);
   insert into public.companies values('${c}'),('${foreign}');
   create table public.customers(company_id uuid,internal_id text,location_key text,fields jsonb);
   insert into public.customers values ('${c}','123','nj','{"Name":"Laboratorio"}'),('${foreign}','123','ny','{}');
   create table public.driver_delivery_results(company_id uuid,invoice text,amount numeric,payment text,updated_at timestamptz default now());
   create table public.billing_route_folders(company_id uuid,route_date date);
   create table private.delivery_sheets(company_id uuid,route_day date,sheet jsonb);
   insert into private.delivery_sheets values('${c}',(now() at time zone 'America/New_York')::date,
     '{"id":"sheet","rows":[{"document":"INV100","invoiceId":"100","kind":"INVOICE","amount":640.65}]}');
   create table private.eva_route_dispatch(company_id uuid,day date,sheet_id text,driver_label text);
   create table eva_sync.publication_pilot(company_id uuid,source text,run_id uuid,published_at timestamptz);
   insert into eva_sync.publication_pilot values('${c}','openInvoices','${other}',now());
   create table eva_sync.open_balance_seen(company_id uuid,source text,last_seen_run uuid,internal_id text,amount_remaining text,modified text);
   create table eva_sync.invoices(company_id uuid,internal_id text,payload jsonb);
   insert into eva_sync.invoices select '${c}',n,
     jsonb_build_object('document_number','INV'||n,'customer_id','123','currency','USD','transaction_date','2025-01-01',
       'due_date','2025-02-01','amount','640.65','last_modified_at','ok') from (values ('100'),('101'),('102')) a(n);
   insert into eva_sync.open_balance_seen select '${c}','openInvoices','${other}',internal_id,'640.65','ok' from eva_sync.invoices;
   create function private.eva_employee_permissions(uuid,uuid) returns table(workspace text,access_level text,collections boolean,locations text[])
   language sql as $$select case when $2='${driver}' then 'driver' else 'other' end,'employee',$2='${reviewer}',array['nj']
     where $1='${c}' and $2 in ('${driver}','${reviewer}')$$;
   create function public.driver_delivery_stops(uuid,date) returns table(sheet_id text,row_key text) language sql as
     $$select 'sheet','stop' where auth.uid()='${driver}' and $1='${c}'$$;
   create function public.driver_route_day(uuid,date) returns table(sheet_id text,row_key text,invoice text,customer text) language sql as
     $$select 'sheet','stop','INV100','Test' where auth.uid()='${driver}' and $1='${c}'$$;
   create function private.assigned_driver_stop_customer(uuid,date,text,text) returns table(customer_id text) language sql as
     $$select '123' where auth.uid()='${driver}' and $1='${c}' and $3='sheet' and $4='stop'$$;
   create function private.legacy_route_date(text) returns date language sql as $$select $1::date$$;
   create function eva_sync.ev_numeric(text) returns numeric language sql as $$select $1::numeric$$;
   create function eva_sync.ev_modified(text) returns text language sql as $$select $1$$;
   create function eva_sync.document_excluded(uuid,text,text) returns boolean language sql as $$select false$$;
   create table public.customer_followups(id uuid default gen_random_uuid(),company_id uuid,internal_id text,body text,shared_notification boolean,kind text);
   create table public.customer_notifications(followup_id uuid,company_id uuid,recipient_id uuid);
   create function private.eva_driver_followup_recipients(uuid,text) returns table(user_id uuid,receives_calendar boolean)
     language sql as $$select '${reviewer}'::uuid,true where $1='${c}'$$;
   create table private.fixture_events(c uuid,id uuid,actor uuid,result int, primary key(c,id,actor));
   create function private.eva_claim_event(uuid,uuid,jsonb) returns int language plpgsql as $$
   begin insert into private.fixture_events values($1,$2,auth.uid(),null) on conflict do nothing;
     return (select result from private.fixture_events where (c,id,actor)=($1,$2,auth.uid())); end $$;
   create function private.eva_finish_event(uuid,uuid,integer) returns integer language sql as $$
     update private.fixture_events set result=$3 where (c,id,actor)=($1,$2,auth.uid()) returning result $$;
  `);
  await db.exec(await readFile(new URL("../supabase/migrations/20261216201000_eva_driver_extra_receipts.sql",import.meta.url),"utf8"));
  const as=uid=>read("select set_config('fixture.user',$1,false)",[uid]);
  await as(driver);
  const day=await v("select ((now() at time zone 'America/New_York')::date)::text");
  const invoices=()=>v("select public.eva_driver_extra_invoices($1,$2,'sheet','stop')",[c,day]);
  await assert.rejects(invoices(),{code:"42501"});
  await read("insert into private.eva_201_release_gates values($1,true)",[c]);
  assert.deepEqual((await invoices()).map(i=>i.id),["101","102"]);
  assert.equal((await invoices())[0].balance_cents,64065);
  assert.equal((await invoices())[0].days_late>0,true);
  await assert.rejects(v("select public.eva_driver_extra_invoices($1,$2,'sheet','other')",[c,day]),{code:"42501"});
  const report={method:"check",check:"CHECK123",total_cents:50000,notes:"Prueba controlada",
    allocations:[{invoice_id:"101",cents:30000},{invoice_id:"102",cents:20000}],
    evidence:{name:"prueba.pdf",mime:"application/pdf",content:"JVBERi0="}};
  const submit=(rid,body)=>v("select public.eva_report_driver_extra_receipt($1,$2,'sheet','stop',$3,$4)",[c,day,rid,body]);
  await assert.rejects(submit(other,{...report,total_cents:50001}),{code:"23514"});
  assert.equal(await submit(id,report),1);
  assert.equal(await submit(id,report),1);
  assert.equal(await v("select count(*)::int from public.customer_notifications"),1);
  await assert.rejects(read("insert into public.driver_delivery_results(company_id,invoice,amount,payment) values($1,'INV101',300,'cash')",[c]),{code:"23514"});
  await read("insert into public.driver_delivery_results(company_id,invoice,amount,payment) values($1,'INV100',null,'unpaid')",[c]);

  assert.equal(await v("select count(*)::int from private.eva_driver_extra_allocations"),2);
  assert.deepEqual(await invoices(),[]);
  await db.exec(`
    alter table public.driver_delivery_results add column driver_id uuid, add column delivery_day date,add column sheet_id text,add column row_key text,add column customer text,add column payment_reference text;
    create table private.eva_route_driver_details(company_id uuid,day date,sheet_id text,row_key text,driver_id uuid,invoice text,report_version timestamptz,check_number text,reference text,payment_state text);
  `);
  await db.exec(await readFile(new URL("../supabase/migrations/20261217110000_eva_route_collections.sql",import.meta.url),"utf8"));
  await read("insert into public.driver_delivery_results(company_id,invoice,amount,payment,driver_id,delivery_day,sheet_id,row_key,customer) values($1,'INV100',12.34,'cash',$2,$3,'sheet','stop','Test')",[c,driver,day]);
  const collections=()=>v("select public.eva_route_collections($1,$2,'sheet')",[c,day]);
  const entries=await collections();
  assert.equal(entries.length,2);
  assert.equal(entries.reduce((sum,r)=>sum+r.cents,0),51234);
  assert.equal(entries.find(r=>r.method==="check").cheque,"CHECK123");
  assert.equal(await v("select public.eva_route_collections($1,$2,'other')",[c,day]),null);
  await read("delete from public.driver_delivery_results where driver_id=$1",[driver]);
  assert.equal((await v("select public.eva_driver_extra_receipts_summary($1,$2,'sheet')",[c,day])).cents,50000);
  await assert.rejects(submit(other,{...report,check:"OTHER"}),{code:"23514"});
  assert.equal(await v("select public.eva_extra_receipt_file($1,$2)",[c,id]),null);
  await assert.rejects(v("select public.eva_review_extra_receipt($1,$2,1,'approved','', '{}'::jsonb)",[c,id]),{code:"42501"});
  await as(reviewer);
  assert.deepEqual(await v("select public.eva_extra_receipts_review_page($1,$2)",[foreign,day]),[]);
  assert.equal((await v("select public.eva_extra_receipts_review_page($1,$2)",[c,day]))[0].total_cents,50000);
  assert.equal((await v("select public.eva_extra_receipt_file($1,$2)",[c,id])).mime,"application/pdf");
  assert.equal(await v("select public.eva_review_extra_receipt($1,$2,1,'approved','ajuste verificado',$3)",[c,id,{"102":19500}]),2);
  await assert.rejects(v("select public.eva_review_extra_receipt($1,$2,1,'approved','', '{}'::jsonb)",[c,id]),{code:"40001"});
  assert.equal(await v("select sum(reported_cents)::int from private.eva_driver_extra_allocations"),50000);
  assert.equal(await v("select sum(checked_cents)::int from private.eva_driver_extra_allocations"),49500);
  assert.equal(await v("select count(*)::int from private.eva_driver_extra_audit"),2);
  assert.equal(await v("select amount_remaining from eva_sync.open_balance_seen where internal_id='102'"),"640.65");
 }finally{await db.close();}
});
