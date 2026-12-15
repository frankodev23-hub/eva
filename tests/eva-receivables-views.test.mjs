import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const company = "00000000-0000-0000-0000-000000000001";
const outside = "00000000-0000-0000-0000-000000000002";
const owner = "00000000-0000-0000-0000-000000000011";
const collector = "00000000-0000-0000-0000-000000000012";
const unassigned = "00000000-0000-0000-0000-000000000013";
const seller = "00000000-0000-0000-0000-000000000014";
const driver = "00000000-0000-0000-0000-000000000015";
const day = "2026-12-14";

test("portfolio and delivery plan isolate company and locations and keep unreported stops", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create schema private;
      create schema eva_sync;
      create function public.record_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text)
        returns text language sql as $$ select 'Entrega Â· Registrada' $$;
      create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create table private.permissions(company_id uuid,employee uuid,access_level text,locations text[],collections boolean);
      insert into private.permissions values
      ('${company}','${owner}','owner',array[]::text[],true),
      ('${company}','${collector}','employee',array['north'],true),
      ('${company}','${unassigned}','employee',array[]::text[],true),
      ('${company}','${seller}','employee',array['north'],false),
      ('${company}','${driver}','employee',array['north'],false);
      create function private.eva_employee_permissions(c uuid,u uuid)
      returns table(access_level text,locations text[],collections boolean)
      language sql stable as $$ select access_level,locations,collections from private.permissions where company_id=c and employee=u $$;
      create function private.receivables_snapshot_scope(c uuid)
      returns text language sql stable as $$ select access_level from private.eva_employee_permissions(c,auth.uid()) where collections $$;
      create function private.legacy_route_date(t text) returns date language sql as $$ select nullif(t,'')::date $$;
      create function private.eva_delivery_document_customer(c uuid,doc jsonb) returns text language sql as $$ select doc->>'customer' $$;
      create function eva_sync.ev_numeric(t text) returns numeric language sql as $$ select nullif(t,'')::numeric $$;
      create function eva_sync.document_excluded(c uuid,kind text,i text) returns boolean language sql as $$ select i='excluded' $$;
      create table public.customers(company_id uuid,internal_id text,fields jsonb,location_key text);
      insert into public.customers values
       ('${company}','north','{"Name":"North customer","Customer Location":"North"}','north'),
       ('${company}','south','{"Name":"South customer","Customer Location":"South"}','south'),
       ('${outside}','north','{"Name":"Other company","Customer Location":"North"}','north');
      alter table public.customers add column sales_rep_key text;
      create table public.customer_notifications(company_id uuid,followup_id uuid,recipient_id uuid,due_at timestamptz,completed_at timestamptz);
      create table public.customer_followups(id uuid,company_id uuid,internal_id text,body text,created_at timestamptz,attachment_path text,attachment_name text);
      create function private.eva_driver_notice_allowed(c uuid,f uuid,k text,allowed boolean) returns boolean language sql as $$select allowed$$;
      create function private.can_read_customer(c uuid,l text,r text) returns boolean language sql as $$select true$$;
      insert into public.customer_followups values
        ('00000000-0000-0000-0000-000000000021','${company}','north','North notice',now(),null,null),
        ('00000000-0000-0000-0000-000000000022','${company}','south','South notice',now(),null,null);
      insert into public.customer_notifications select '${company}',id,'${collector}',null,null from public.customer_followups;
      create table eva_sync.publication_pilot(company_id uuid, source text, run_id int, published_at timestamptz, result jsonb);
      insert into eva_sync.publication_pilot values ('${company}','openInvoices',5,now(),'{"completeness_verified":false}');
      create table eva_sync.open_balance_seen(company_id uuid,source text,internal_id text,last_seen_run int);
      create table eva_sync.invoices(company_id uuid,internal_id text,payload jsonb);
      insert into eva_sync.open_balance_seen
      select '${company}','openInvoices',id,run from (values ('inv-north',5),('inv-south',5),('excluded',5),('stale',4)) t(id,run);
      insert into eva_sync.invoices
      select '${company}',id,jsonb_build_object('customer_id',customer,'currency','USD','status','Open',
        'document_number',id,'amount_remaining',amount,'created_at','2026-11-10','due_date','2026-12-10')
      from (values ('inv-north','north','12.34'),('inv-south','south','34.56'),('excluded','north','3'),('stale','north','6')) t(id,customer,amount);
      create table private.eva_route_dispatch(company_id uuid,day date,sheet_id text,resource_id uuid,driver_label text);
      create table private.eva_route_cancellations(company_id uuid,day date,sheet_id text,resource_id uuid,cancelled_at timestamptz);
      create table private.delivery_sheets(company_id uuid,route_day date,sheet jsonb,sheet_order int);
      create table public.route_catalog(company_id uuid,resource_id uuid,display_name text);
      create table private.eva_route_activity(company_id uuid,day date,sheet_id text,row_key text,kind text,id bigint);
      create table public.driver_delivery_results(company_id uuid,delivery_day date,sheet_id text,row_key text,invoice text,
        outcome text,payment text,amount numeric,notes text,returned boolean,complaint boolean,updated_at timestamptz);
      insert into private.eva_route_dispatch values ('${company}','${day}','sheet',null,'Driver');
      insert into private.eva_route_cancellations values ('${company}','${day}','cancelled-sheet',null,now()),('${company}','${day}','sheet',null,now());
      insert into private.delivery_sheets values ('${company}','${day}',
        '{"id":"sheet","header":{"route":"Route","vehicle":"Van"},"rows":[
          {"key":"a","kind":"INVOICE","document":"INV1","customer":"north"},
          {"key":"b","kind":"CREDIT","document":"CM1","customer":"north"},
          {"key":"c","kind":"INVOICE","document":"INV2","customer":"south"}]}',1),
        ('${company}','${day}','{"id":"cancelled-sheet","rows":[{"key":"d","kind":"INVOICE","document":"INV3","customer":"north"}]}',2);
      insert into public.driver_delivery_results values ('${company}','${day}','sheet','c','INV2','delivered','cash',12,'received',false,false,now());
      alter table public.customers enable row level security;
      alter table public.driver_delivery_results enable row level security;
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261216100000_eva_receivables_views.sql",import.meta.url),"utf8"));
    await db.exec(await readFile(new URL("../diagnostics/eva-receivables-views-verify.sql",import.meta.url),"utf8"));
    await db.exec("set role authenticated");
    const as = (id)=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
    const portfolio = async (id=company)=>(await db.query("select public.eva_receivables_portfolio($1) data",[id])).rows[0].data;
    const delivery = async ()=>(await db.query("select * from public.eva_receivables_delivery_plan($1,$2)",[company,day])).rows;
    await as(owner);
    const all=await portfolio();
    assert.deepEqual(all.locations,["North","South"]);
    assert.equal(all.provisional,true);
    assert.equal(all.customers.length,2);
    assert.equal((await delivery()).find(row=>row.customer_id==="south").outcome,"delivered");
    await as(collector);
    const filtered=await portfolio();
    assert.deepEqual(filtered.locations,["North"]);
    const notices=(await db.query("select body from public.eva_receivables_notices($1,false)",[company])).rows;
    assert.deepEqual(notices,[{body:"North notice"}]);
    assert.deepEqual(filtered.customers[0].invoices.map(invoice=>invoice.balance),[1234]);
    const assigned=await delivery();
    assert.deepEqual(assigned.map(row=>row.outcome),["pending","cancelled"]);
    assert.deepEqual(assigned[0].documents.map(doc=>doc.number),["INV1","CM1"]);
    assert.deepEqual(assigned[0].reports,[]);
    await assert.rejects(portfolio(outside),{code:"42501"});
    for(const id of [unassigned,seller,driver]){
      await as(id);
      await assert.rejects(portfolio(),{code:"42501"});
      await assert.rejects(delivery(),{code:"42501"});
    }
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../diagnostics/eva-receivables-views-revert.sql",import.meta.url),"utf8"));
    assert.match((await db.query("select pg_get_functiondef('public.record_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text)'::regprocedure) body")).rows[0].body,/Â·/);
    assert.equal((await db.query("select to_regprocedure('public.eva_receivables_portfolio(uuid)') fn")).rows[0].fn,null);
  } finally { await db.close(); }
});
