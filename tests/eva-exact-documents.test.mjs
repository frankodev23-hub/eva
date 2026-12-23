import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const company = "00000000-0000-0000-0000-000000000001";
const read = async (path) => (await readFile(path, "utf8")).replace(/\r\n/g, "\n");

test("exact invoice and credit lookup preserves context, exclusions, route validation and commercial detail", async () => {
  const db = new PGlite();
  const run = async (sql, args = []) => (await db.query(sql, args)).rows;
  const role = (value) => run("select set_config('eva.test_role',$1,false)", [value]);
  const find = (number, scope) => run("select * from eva_find_documents($1,$2,$3)", [company, number, scope]);
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema private; create schema auth; create schema eva_sync; create schema eva_compact;
      create function auth.uid() returns uuid language sql stable as $$select '${company}'::uuid$$;
      create function private.eva_sales_seller(uuid) returns boolean language sql stable as
        $$select current_setting('eva.test_role',true) in ('seller','combined')$$;
      create function private.eva_employee_permissions(uuid,uuid)
      returns table(access_level text,locations text[],sales_rep_key text,billing boolean,collections boolean)
      language sql stable as $$
        select case when r='owner' then 'owner' else 'employee' end,
          case when r='empty' then '{}'::text[] else array['north'] end,'rep a',
          r in ('owner','billing','combined','empty'),r in ('owner','combined','collections')
        from current_setting('eva.test_role',true) r
        where $1='${company}' and r<>'outsider'
      $$;
      create function private.location_key(text) returns text language sql immutable as $$select lower(btrim($1))$$;
      create function private.followup_name_key(text) returns text language sql immutable as $$select lower(btrim($1))$$;
      create function private.billing_access(c uuid) returns boolean language sql stable as
        $$select billing from private.eva_employee_permissions(c,auth.uid())$$;
      create function private.can_manage_route_catalog(uuid) returns boolean language sql stable as $$select private.billing_access($1)$$;
      create function private.eva_dispatch_member(uuid,uuid) returns boolean language sql stable as $$select false$$;
      create function private.eva_archive_document_access(uuid,jsonb,text) returns boolean language sql stable as $$select true$$;
      create table customers(company_id uuid,internal_id text,location_key text,sales_rep_key text,fields jsonb);
      create table eva_sync.invoices(company_id uuid,internal_id text,payload jsonb,primary key(company_id,internal_id));
      create table eva_sync.credit_memos(like eva_sync.invoices including all);
      create table eva_transaction_archive(company_id uuid,kind text,record_id text,document jsonb,transaction_date date);
      create table billing_route_folders(company_id uuid,sheets jsonb);
      create table eva_sync.document_exclusions(company_id uuid,document_type text,internal_id text);
      create function eva_sync.document_excluded(uuid,text,text) returns boolean language sql stable as
        $$select exists(select from eva_sync.document_exclusions where (company_id,document_type,internal_id)=($1,$2,$3))$$;
      create function eva_sync.ev_numeric(text) returns numeric language sql immutable as $$select nullif($1,'')::numeric$$;
      create table eva_compact.sales_details_header(company_id uuid,doc bigint,customer_id bigint);
      create table eva_compact.sales_details_line(company_id uuid,doc bigint,line bigint,item_name int,units int,
        quantity numeric,unit_price numeric,amount numeric,estimated_cost numeric,estimated_gross_profit numeric);
      create table eva_compact.dictionary(company_id uuid,id int,value text);
      create table eva_sync.payment_applications(company_id uuid,payment_id text,applied_transaction_id text,
        line_unique_key text,applied_link_type text,payload jsonb);
    `);
    const originalDriver = await read("supabase/migrations/20261214090000_eva_driver_operations.sql");
    await db.exec(originalDriver.slice(originalDriver.indexOf("create function private.eva_dispatch_scope"),
      originalDriver.indexOf("alter policy billing_route_folders_read")));
    const oldBilling = await read("supabase/migrations/20261206001000_billing_customer_id_2474.sql");
    await db.exec(oldBilling);
    const employee = await read("supabase/migrations/20261210090000_eva_employee_access.sql");
    await db.exec(employee.slice(employee.indexOf("create function public.eva_validate_route_export"),
      employee.indexOf("grant execute on function public.eva_validate_route_export")));
    const billing = await read("supabase/migrations/20261214200000_eva_billing_synced_invoices.sql");
    await db.exec(billing.slice(0,billing.indexOf("-- Resolve the same customer"))
      .replace(",'private.assigned_driver_customers(uuid,date)',\n  'private.assigned_driver_stop_customer(uuid,date,text,text)'", "") + "commit;");
    await db.exec(await read("supabase/migrations/20261214210000_eva_exact_document_lookup.sql"));
    await db.exec((await read("diagnostics/eva-exact-document-verify.sql")).replace(/^\\set.*\r?\n/, ""));
    await run("insert into customers values($1,'1','north','rep a','{}'),($1,'2','north','rep b','{}'),($1,'3','south','rep a','{}')", [company]);
    const base = { status: "Open", currency: "USD", customer_id: "1", customer_name: "Cliente A", transaction_date: "07/23/2026",
      amount: "10", amount_remaining: "5.70", sales_rep: "Rep A", territory: "East" };
    for (const [id, kind, number, extra] of [
      ["10", "invoice", "INV10", {}], ["11", "invoice", "INV11", {customer_id:"2",sales_rep:"Rep B"}],
      ["12", "invoice", "INV12", {customer_id:"3"}], ["13", "invoice", "INV13", {status:"Paid In Full",amount_remaining:"0"}],
      ["231804", "credit", "CM231804", {}], ["21", "credit", "CM21", {}],
    ]) await run("insert into eva_sync." + (kind === "invoice" ? "invoices" : "credit_memos") + " values($1,$2,$3)",
      [company, id, JSON.stringify({ ...base, document_number: number, ...extra })]);
    await run("insert into eva_sync.document_exclusions values($1,'credit','21')", [company]);
    for (const [id, number, balance] of [["231804","CM231804",900],["22","cm-22",990]]) {
      await run("insert into eva_transaction_archive values($1,'credit',$2,$3,'2024-01-01')",
        [company, id, JSON.stringify({ number, date:"2024-01-01", customer:"Cliente A",customerId:"1",status:"Open",balance })]);
    }
    await role("billing");
    const credit = await find(" cm - 231804 ", "billing");
    assert.equal(credit.length, 1);
    assert.deepEqual([credit[0].document.date,credit[0].document.balance,credit[0].document.routeEligible], ["07/23/2026",570,true]);
    assert.equal((await find("CM22","billing"))[0].document.date,"2024-01-01");
    assert.equal((await find("INV13","billing"))[0].document.routeEligible,false);
    assert.deepEqual(await find("INV12","billing"),[]);
    assert.deepEqual(await find("CM21","billing"),[]);
    for (const [id, number, cents] of [["231804","CM231804",-570],["22","cm-22",-990]]) {
      const sheet = JSON.stringify([{id:"historic",rows:[{kind:"CREDIT",invoiceId:id,document:number}]}]);
      assert.equal((await run("select private.eva_dispatch_scope($1,$2) allowed",[company,sheet]))[0].allowed,true);
      await run("insert into billing_route_folders values($1,$2)",[company,sheet]);
      const rows = JSON.stringify([{invoice_id:id,kind:"CREDIT",document:number.replace(/^cm[- ]?/i,""),customer:"Cliente A",amount_cents:cents}]);
      assert.equal((await run("select eva_validate_route_export($1,$2) allowed",[company,rows]))[0].allowed,true);
    }
    await assert.rejects(run("insert into billing_route_folders values($1,$2)",[company,JSON.stringify([
      {id:"day",rows:[{kind:"INVOICE",invoiceId:"13",document:"INV13"}]},
    ])]), {code:"42501"});
    await role("combined");
    assert.equal((await find("INV11","collections")).length,1);
    assert.deepEqual(await find("INV11","sales"),[]);
    assert.deepEqual(await find("INV12","collections"),[]);
    await role("empty");
    assert.deepEqual(await find("CM231804","billing"),[]);
    await role("outsider");
    assert.deepEqual(await find("INV10","general"),[]);
    await run("insert into eva_compact.sales_details_header values($1,10,1)",[company]);
    await run("insert into eva_compact.sales_details_line values($1,10,1,1,2,2,5,10,6,4)",[company]);
    await run("insert into eva_compact.dictionary values($1,1,'Product'),($1,2,'Case')",[company]);
    await run("insert into eva_sync.payment_applications values($1,'99','10','1','Payment',$2)",[company,
      JSON.stringify({customer_id:"1",payment_number:"PYMT99",applied_amount:"4.30"})]);
    const detail = async (scope, id = "10") => (await run("select eva_exact_document_detail($1,'INV10',$2,$3,'invoice') detail",[company,scope,id]))[0].detail;
    await role("combined");
    assert.equal((await detail("sales")).lines[0].quantity,2);
    assert.equal((await detail("collections")).applications[0].amount,430);
    assert.equal("estimatedCost" in (await detail("sales")).lines[0],false);
    assert.equal(await detail("sales","12"),null);
    await role("owner");
    assert.equal((await detail("sales")).lines[0].estimatedCost,6);
    assert.deepEqual((await detail("billing")).lines,[]);

    await db.exec(`
      alter table eva_compact.sales_details_header add transaction_date int, add document_number int, add sales_rep int,
        add status int, add currency int;
      insert into eva_compact.dictionary values
        ('${company}',11,'2025-01-09'),('${company}',12,'INV18'),('${company}',13,'CM19'),
        ('${company}',14,'Paid In Full'),('${company}',15,'Fully Applied'),('${company}',16,'USD');
      insert into eva_compact.sales_details_header(company_id,doc,customer_id,transaction_date,document_number,status,currency) values
        ('${company}',18,1,11,12,14,16),('${company}',19,1,11,13,15,16);
      alter table eva_compact.sales_details_line add item_id bigint;
      create table public.eva_product_sales(company_id uuid,customer_id text,row_key text,sale_date date,invoice text,
        code text,description text,quantity numeric,unit_price numeric,total numeric,seller text);
      create function private.field_workspace(uuid) returns text language sql stable as
        $$select case current_setting('eva.test_role',true) when 'owner' then 'management' when 'combined' then 'seller' end$$;
      create function private.customer_quick_financial_access(uuid,text) returns boolean language sql stable as
        $$select $1='${company}' and $2='1' and private.field_workspace($1) in ('seller','management')$$;
      create function eva_sync.product_document_excluded(uuid,text,date,text) returns boolean language sql as $$select false$$;
      create function public.load_customer_financial_summary(uuid,text) returns table(kind text,documents jsonb)
        language sql as $$select 'credits'::text,'[{"id":"231804","number":"CM231804","cents":-570}]'::jsonb$$;
      create function eva_sync.filter_document_array(uuid,text,jsonb) returns jsonb language sql as $$select $3$$;
      create function public.eva_driver_stop_card(c uuid,d date,s text,r text) returns jsonb language sql as $$
        select case when entry.kind='invoices' then eva_sync.filter_document_array(c,'invoice',entry.documents) else entry.documents end
        from public.customers customer cross join lateral public.load_customer_financial_summary(c,customer.internal_id) entry
        where customer.internal_id=r limit 1
      $$;
      create function eva_compact.eva_report_rows(uuid,date,date) returns table(day date,invoice jsonb)
      language sql as $$select '2026-07-23'::date,'{"id":"10","amount":1000}'::jsonb where '2026-07-23' between $2 and $3$$;
      insert into public.eva_product_sales values
        ('${company}','1','zero','2026-07-24','INV20','1','Zero',0,5,0,'Rep A'),
        ('${company}','1','free','2026-07-24','INV20','2','Free',1,0,0,'Rep A'),
        ('${company}','1','return','2026-07-25','CM20','2','Free',-1,0,0,'Rep A');
      insert into eva_transaction_archive values ('${company}','credit','23',
        '{"number":"CM23","date":"2024-01-03","status":"Fully Applied","amount":1500,"balance":0,"customerId":"1"}','2024-01-03');
    `);
    const history = await read("supabase/migrations/20261215190000_eva_seller_history_and_reporting.sql");
    await db.exec(history.slice(history.indexOf("create function private.eva_customer_history_date"),
      history.indexOf("create function public.eva_sales_trend")));
    await db.exec(await read("supabase/migrations/20261215200000_eva_customer_operations.sql"));
    await db.exec(await read("diagnostics/eva-customer-operations-verify.sql"));
    const credits = (scope, customer = "1") => run(
      "select * from eva_customer_document_page($1,$2,'credit',null,null,0,$3)", [company,customer,scope]);
    const invoices = (scope) => run(
      "select * from eva_customer_document_page($1,'1','invoice',null,null,0,$2)", [company,scope]);
    assert.deepEqual((await invoices("all")).map((row)=>row.id).sort(),["10","13","18"]);
    assert.deepEqual((await invoices("paid")).map((row)=>row.id),["13","18"]);
    assert.deepEqual((await invoices("open")).map((row)=>row.id),["10"]);
    assert.deepEqual((await credits("all")).map((row)=>row.id).sort(),["19","22","23","231804"]);
    assert.deepEqual((await run("select id from eva_customer_document_history($1,'1','credit',null,null,0)",[company]))
      .map((row)=>row.id).sort(),["19","22","23","231804"]);
    const commercialCredit=(await credits("unavailable")).find((row)=>row.id==="19").document;
    assert.equal(commercialCredit.status,"Fully Applied");
    assert.equal(commercialCredit.balance,undefined);
    assert.equal((await credits("unavailable")).find((row)=>row.id==="23").document.status,"Fully Applied");
    assert.equal((await run("select eva_customer_open_credit_status($1,'1') credits",[company]))[0].credits[0].cents,-570);
    assert.deepEqual(await credits("all","3"),[]);
    assert.deepEqual((await run("select row_key from eva_customer_product_history($1,'1','',null,null,0)",[company]))
      .map((row)=>row.row_key),["return","free"]);
    assert.equal(Number((await run("select cents from eva_customer_commercial_months($1,'1','2026-01-01','2026-12-31')",[company]))[0].cents),1000);
    await db.exec(`
      create table public.companies(id uuid primary key,name text);
      insert into public.companies values('${company}','Fixture Company');
      alter table eva_compact.sales_details_header add terms int,add po_check int,add created_from int,add location int;
      update eva_compact.sales_details_header set document_number=17,transaction_date=11,currency=16 where doc=10;
      insert into eva_compact.dictionary values ('${company}',17,'INV10');
      create table eva_sync.items(company_id uuid,item_id text,payload jsonb);
      create table eva_sync.payments(company_id uuid,internal_id text,payload jsonb);
      insert into eva_sync.items values ('${company}','101','{"item_name":"ITEM101","display_name":"Catalog product"}');
      update eva_compact.sales_details_line set item_id=101 where doc=10;
      insert into eva_compact.sales_details_line(company_id,doc,line,item_name,units,quantity,unit_price,amount,item_id)
        values ('${company}',19,1,1,2,0,0,0,101);
      insert into eva_sync.payments values ('${company}','99','{"customer_id":"1","payment_method":"Check","po_check":"CHECK-99"}');
    `);
    await db.exec(await read("supabase/migrations/20261215203000_eva_document_print_detail.sql"));
    await db.exec(await read("diagnostics/eva-document-print-detail-verify.sql"));
    await db.exec("revoke execute on function public.eva_customer_product_history(uuid,text,text,date,date,integer) from public; grant execute on function public.eva_customer_product_history(uuid,text,text,date,date,integer) to authenticated,service_role");
    await db.exec(await read("supabase/migrations/20261216172000_eva_customer_product_catalog_names.sql"));
    await db.exec(await read("diagnostics/eva-customer-product-catalog-names-verify.sql"));
    await run("update eva_compact.sales_details_line set item_name=99999 where doc=10");
    const purchases = term => run("select code,description from eva_customer_product_history($1,'1',$2,null,null,0)",[company,term]);
    for (const term of ["ITEM101","Catalog product"]) {
      const matches=await purchases(term);
      assert.ok(matches.some(({code,description})=>code==="ITEM101" && description==="Catalog product"));
    }
    await role("outsider");
    assert.deepEqual(await purchases("ITEM101"),[]);
    await role("owner");
    await db.exec(await read("diagnostics/eva-customer-product-catalog-names-revert.sql"));
    await run("update eva_compact.sales_details_line set item_name=1 where doc=10");
    const printable = async (number, context, id, kind) => (await run(
      "select eva_document_print_detail($1,$2,$3,$4,$5) data",[company,number,context,id,kind]))[0].data;
    const invoicePrint=await printable("INV10","sales","10","invoice");
    assert.equal(invoicePrint.lines[0].catalogName,"Catalog product");
    assert.equal(invoicePrint.applications[0].method,"Check");
    assert.equal(invoicePrint.applications[0].reference,"CHECK-99");
    assert.equal(invoicePrint.applications[0].amount,430);
    const creditPrint=await printable("CM19","sales","19","credit");
    assert.equal(creditPrint.lines[0].quantity,0);
    assert.equal(creditPrint.document.amount,undefined);
    assert.deepEqual(creditPrint.applications,[]);
    assert.equal(await printable("INV10","sales","10","credit"),null);
    await role("outsider");
    assert.equal(await printable("CM19","sales","19","credit"),null);
    await db.exec(await read("diagnostics/eva-document-print-detail-revert.sql"));
    await role("billing");
    assert.equal((await find("CM22","billing"))[0].document.routeEligible,false);
    const ops=await read("supabase/migrations/20261217000100_eva_ops.sql");
    await db.exec(`begin;
      alter table eva_compact.dictionary add field text default 'document_number';
      create function private.general_sales_locations(uuid) returns text[] language sql as $$select null::text[]$$;
      create function private.general_sales_location_allowed(uuid,text) returns boolean language sql as $$select false$$;
      create function private.general_sales_invoice(jsonb) returns jsonb language sql as $$select $1$$;
    `);
    await db.exec(ops.slice(ops.indexOf("CREATE OR REPLACE FUNCTION private.eva_invoice_document_filtered"),ops.indexOf("create index ops_invoice_number")));
    await db.exec(ops.slice(ops.indexOf("CREATE OR REPLACE FUNCTION public.eva_ops_search"),ops.indexOf("commit;")));
    const search=q=>run("select id from eva_ops_search($1,$2,'general',0,'all')",[company,q]);
    await role("owner");
    for(const q of ["INV 10","INV-10","10","INV10"]) assert.equal((await search(q)).filter(r=>r.id==="10").length,1);
    assert.ok((await search("CM-2")).some(r=>r.id==="23"));
    assert.deepEqual((await run("select id from eva_ops_credit_page($1,'1',null,null,0,'all','{\"reference\":\"CM 23\",\"amountMin\":1500}')",[company])).map(r=>r.id),["23"]);
    await role("outsider");
    assert.deepEqual(await search("10"),[]);
    // Reproduce the billing part of the customer read-scope migration.
    const scope = await read("supabase/migrations/20261217000400_eva_customer_read_scope.sql");
    const patch = await read("supabase/migrations/20261222233000_eva_shipping_cm.sql");
    await db.exec(`
      create function private.eva_client_keys(uuid,text,text) returns boolean language sql as $$select true$$;
      create function private.eva_client_document(uuid,jsonb) returns boolean language sql as $$select true$$;
      do $$ declare r record; begin
        execute replace(pg_get_functiondef('private.eva_exact_document_rows(uuid,text,text)'::regprocedure),
          'FUNCTION private.eva_exact_document_rows(', 'FUNCTION private.eva_client_exact_rows(');
        for r in select * from (values ${scope.slice(scope.indexOf("(33,'public'"),scope.indexOf("(39,'public'")).trim().slice(0,-1)}
        ) t(i,s,f,before_sql,after_sql) order by i loop
          execute replace(pg_get_functiondef((r.s||'.'||r.f)::regproc),r.before_sql,r.after_sql);
          if r.i=34 then
            -- Fixture predates the General Sales branch of the scope check.
            execute regexp_replace(pg_get_functiondef('private.eva_client_exact_rows'::regproc),
              'and [(]p.manager or [(]x.internal_id is not null.*?else false end[)][)]',r.after_sql);
          end if;
        end loop;
      end $$;`);
    await role("billing");
    const eligible = async () => (await run("select document from private.eva_client_exact_rows($1,'INV12','billing')",[company]))[0]?.document.routeEligible;
    assert.equal(await eligible(),false);
    await db.exec(patch.slice(patch.indexOf("do $patch$"),patch.indexOf("create function private.eva_cm_po")));
    assert.equal(await eligible(),true);
    const sheet12=JSON.stringify([{id:"test",rows:[{kind:"INVOICE",invoiceId:"12",document:"INV12"}]}]);
    await run("insert into billing_route_folders values($1,$2)",[company,sheet12]);
    await role("collections");
    assert.notEqual(await eligible(),true);
    await assert.rejects(run("insert into billing_route_folders values($1,$2)",[company,sheet12]),{code:"42501"});
    await db.exec("rollback");
    const historicSheet = JSON.stringify([{id:"existing",rows:[{kind:"CREDIT",invoiceId:"22",document:"cm-22"}]}]);
    await assert.rejects(run("insert into billing_route_folders values($1,$2)",[company,historicSheet]), {code:"42501"});
    await run("update billing_route_folders set sheets=sheets where company_id=$1",[company]);
    await db.exec(await read("diagnostics/eva-customer-operations-revert.sql"));
    assert.equal((await find("CM22","billing"))[0].document.routeEligible,true);
    await db.exec((await read("diagnostics/eva-exact-document-rollback.sql")).replace(/^\\set.*\r?\n/, ""));
    assert.equal((await run("select to_regprocedure('public.eva_find_documents(uuid,text,text)') proc"))[0].proc,null);
  } finally { await db.close(); }
});
