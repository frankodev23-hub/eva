import { test } from "node:test";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";

test("saved route assignment, authorization, notification replay and reported collections", async () => {
  const db = new PGlite();
  const uuid = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
  const [company, biller, driver, replacement, outsider, collector, billing, driving, collections] =
    Array.from({ length: 9 }, (_, index) => uuid(index + 1));
  const day = "2026-12-11";
  const run = async (sql, args = []) => (await db.query(sql, args)).rows;
  const as = (user) => run("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  const count = async (sql, args) => (await run(sql, args))[0].n;
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema private; create schema eva_sync;
      grant usage on schema auth,private to authenticated;
      create function auth.uid() returns uuid language sql stable as
        $$select current_setting('request.jwt.claim.sub',true)::uuid$$;
      create function private.followup_name_key(text) returns text language sql immutable as $$select lower($1)$$;
      create function private.role_assignment(text) returns text language sql immutable as $$select lower($1)$$;
      create table company_roles(company_id uuid,id uuid,name text);
      create table company_members(company_id uuid,user_id uuid,role_id uuid,additional_role_ids uuid[] default '{}',
        active boolean default true,locations text[],access_level text default 'employee',sales_rep_key text);
      create table customers(company_id uuid,internal_id text,location_key text,sales_rep_key text,fields jsonb);
      create table eva_sync.invoices(company_id uuid,internal_id text,payload jsonb);
      create table eva_sync.credit_memos(like eva_sync.invoices);
      create table eva_transaction_archive(company_id uuid,kind text,record_id text,document jsonb,transaction_date date);
      create table eva_sync.document_exclusions(company_id uuid,document_type text,internal_id text);
      create function eva_sync.document_excluded(uuid,text,text) returns boolean language sql stable as
        $$select exists(select from eva_sync.document_exclusions e where (e.company_id,e.document_type,e.internal_id)=($1,$2,$3))$$;
      create function eva_sync.ev_numeric(text) returns numeric language sql immutable as $$select $1::numeric$$;
      create function private.location_key(text) returns text language sql immutable as $$select lower(btrim($1))$$;
      create table billing_route_folders(id uuid primary key,company_id uuid,route_date date,name text,sheets jsonb,created_by uuid);
      alter table billing_route_folders enable row level security;
      grant select,insert on billing_route_folders to authenticated;
      create policy billing_route_folders_read on billing_route_folders for select using(true);
      create policy billing_route_folders_insert on billing_route_folders for insert with check(true);
      create policy billing_route_folders_update on billing_route_folders for update using(true);
      create policy billing_route_folders_delete on billing_route_folders for delete using(true);
      create table driver_route_assignments(company_id uuid,user_id uuid,route_label text);
      create table driver_delivery_results(company_id uuid,driver_id uuid,delivery_day date,sheet_id text,row_key text,
        invoice text,outcome text,payment text,amount numeric,notes text,returned boolean,complaint boolean,receipt_name text,
        updated_at timestamptz default now(),receipt bytea,receipt_type text);
      create table customer_followups(id uuid default gen_random_uuid() primary key,company_id uuid,
        internal_id text,body text,shared_notification boolean,kind text,due_at timestamptz,assignee_id uuid,
        author_id uuid default auth.uid(),created_at timestamptz default now(),attachment_path text,attachment_name text,
        check ((kind='note' and due_at is null and assignee_id is null) or (kind='activity' and due_at is not null and assignee_id is not null)));
      create table customer_notifications(followup_id uuid,company_id uuid,recipient_id uuid,due_at timestamptz,completed_at timestamptz);
      alter table customer_followups enable row level security;
      grant select on customer_followups to authenticated;
      create policy followups_read on customer_followups for select using (false);
      create function private.eva_employee_permissions(c uuid,u uuid)
      returns table(access_level text,workspace text,locations text[],sales_rep_key text,billing boolean,collections boolean)
      language sql stable as $$
        select m.access_level,r.name,m.locations,m.sales_rep_key,r.name='billing',r.name='collections'
        from public.company_members m join public.company_roles r on (r.company_id,r.id)=(m.company_id,m.role_id)
        where (m.company_id,m.user_id)=(c,u) and m.active
      $$;
      create function private.billing_access(c uuid) returns boolean language sql stable security definer as
        $$select billing from private.eva_employee_permissions(c,auth.uid())$$;
      create function private.can_manage_route_catalog(c uuid) returns boolean language sql stable as
        $$select private.billing_access(c)$$;
      create function private.eva_archive_document_access(c uuid,doc jsonb,text) returns boolean language sql stable as
        $$select private.billing_access(c)$$;
      create function private.field_workspace(c uuid) returns text language sql stable as
        $$select workspace from private.eva_employee_permissions(c,auth.uid())$$;
      create function private.company_access(c uuid) returns text language sql stable security definer as
        $$select access_level from private.eva_employee_permissions(c,auth.uid())$$;
      create function private.can_read_customer(uuid,text,text) returns boolean language sql stable as $$select false$$;
      create function private.eva_employee_customer_access(uuid,text,uuid) returns boolean language sql stable as $$select false$$;
      create function public.save_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean)
        returns boolean language sql as $$
          insert into public.driver_delivery_results(company_id,driver_id,delivery_day,sheet_id,row_key,invoice,outcome,payment,amount,notes,returned,complaint)
          values($1,auth.uid(),$2,$3,$4,'INV10',$5,$6,$7,$8,$9,$10) returning true
        $$;
      create function private.is_location_admin(uuid) returns boolean language sql stable as $$select false$$;
      create function private.seller_portfolio(uuid) returns setof public.customers language sql stable as
        $$select * from public.customers where false$$;
      create function private.legacy_route_date(text) returns date language sql immutable as $$select $1::date$$;
      create function private.driver_sheet_matches(uuid,text,text) returns boolean language sql immutable as $$select $2=$3$$;
    `);
    const legacy = await readFile("supabase/migrations/20261204015000_driver_route_history_ui.sql", "utf8");
    await db.exec(legacy.slice(legacy.indexOf("create view private.delivery_sheets"), legacy.indexOf("create or replace function public.record_driver_delivery")));
    await db.exec(legacy.slice(legacy.indexOf("create function public.driver_route_dates"), legacy.indexOf("create function public.driver_stop_seller")));
    await db.exec(legacy.slice(legacy.indexOf("create or replace function public.eva_delivery_detail"), legacy.indexOf("create or replace function public.admin_driver_route_history")));
    await db.exec(legacy.slice(legacy.indexOf("create or replace function public.record_driver_delivery"), legacy.indexOf("create or replace function public.eva_delivery_detail")));
    const notices = await readFile("supabase/migrations/20261201020000_eva_shared_notifications.sql", "utf8");
    await db.exec(notices.slice(notices.indexOf("create function public.customer_notifications_inbox"), notices.indexOf("revoke all on function public.share_customer_notification")));
    await db.exec(notices.slice(notices.indexOf("create function private.can_read_shared_followup"), notices.indexOf("alter policy followups_read")));
    await db.exec("alter policy followups_read on customer_followups using (private.can_read_shared_followup(id))");
    const employee = await readFile("supabase/migrations/20261210090000_eva_employee_access.sql", "utf8");
    await db.exec(employee.slice(employee.indexOf("create table private.eva_notification_requests"), employee.indexOf("create function public.share_customer_notification_once")));
    await db.exec(employee.slice(employee.indexOf("create function private.eva_claim_event"), employee.indexOf("create function public.eva_save_sales_visit_once")));
    await db.exec(employee.slice(employee.indexOf("create function private.eva_notification_visible"), employee.indexOf("revoke all on function private.eva_employee_permissions")));
    const migration = await readFile("supabase/migrations/20261214090000_eva_driver_operations.sql", "utf8");
    const verifier = (await readFile("diagnostics/eva-driver-operations-verify.sql", "utf8")).replace(/^\\set.*\r?\n/, "");
    const rollback = (await readFile("diagnostics/eva-driver-operations-rollback.sql", "utf8")).replace(/^\\set.*\r?\n/, "");
    await db.exec(migration);
    const oldBilling = await readFile("supabase/migrations/20261206001000_billing_customer_id_2474.sql", "utf8");
    await db.exec(oldBilling);
    await db.exec(employee.slice(employee.indexOf("create function public.eva_validate_route_export"),
      employee.indexOf("grant execute on function public.eva_validate_route_export")) +
      "grant execute on function public.eva_validate_route_export(uuid,jsonb) to authenticated;");
    await db.exec(verifier);
    await db.exec(rollback);
    assert.equal((await run("select to_regprocedure('public.eva_dispatch_candidates(uuid,date)') as rpc"))[0].rpc, null);
    await db.exec(migration);
    await db.exec(await readFile("supabase/migrations/20261214200000_eva_billing_synced_invoices.sql", "utf8"));
    const billingVerifier = (await readFile("diagnostics/eva-billing-synced-verify.sql", "utf8")).replace(/^\\set.*\r?\n/, "");
    const billingRollback = (await readFile("diagnostics/eva-billing-synced-rollback.sql", "utf8")).replace(/^\\set.*\r?\n/, "");
    await db.exec(billingVerifier);
    for (const [id, name] of [[billing, "billing"], [driving, "driver"], [collections, "collections"]]) {
      await run("insert into company_roles values($1,$2,$3)", [company, id, name]);
    }
    for (const [id, role, locations] of [[biller, billing, ["north", "south"]], [driver, driving, []],
      [replacement, driving, []], [outsider, billing, []], [collector, collections, ["north", "south"]]]) {
      await run("insert into company_members(company_id,user_id,role_id,locations) values($1,$2,$3,$4)", [company, id, role, locations]);
    }
    const sheet = { id: "sheet", header: { driver: "Legacy", route: "R1" }, rows: [
      { key: "stop", kind: "INVOICE", invoiceId: "10", document: "INV10", customer: "Previous customer label" },
    ] };
    await run("insert into billing_route_folders values($1,$2,$3,'R1',$4,$5)", [uuid(21), company, day, JSON.stringify([sheet]), biller]);
    await run("insert into customers values($1,'30','south','rep',$2)", [company, JSON.stringify({ Name: "Buyer" })]);
    const invoice = { customer_id: "30", customer_name: "Buyer", document_number: "INV10", transaction_date: "12/11/2026",
      status: "Open", currency: "USD", amount: "50.00", amount_remaining: "42.10" };
    await run("insert into eva_sync.invoices values($1,'10',$2)", [company, JSON.stringify(invoice)]);
    await run("insert into eva_sync.invoices values($1,'11',$2),($1,'12',$3),($1,'13',$4)", [company,
      JSON.stringify({ ...invoice, document_number: "INV11", transaction_date: "12/14/2026", created_at: "12/13/2026" }),
      JSON.stringify({ ...invoice, document_number: "INV12", transaction_date: "12/14/2026", status: "Paid In Full" }),
      JSON.stringify({ ...invoice, document_number: "INV13", transaction_date: "12/14/2026" })]);
    await run("insert into eva_sync.document_exclusions values($1,'invoice','13')", [company]);
    await run("insert into eva_transaction_archive values($1,'invoice','12',$2,'2026-12-14')", [company,
      JSON.stringify({ kind: "invoice", number: "INV12", status: "Open", customerId: "30" })]);
    await run("insert into driver_route_assignments values($1,$2,'Legacy'),($1,$3,'Replacement')", [company, driver, replacement]);
    await as(outsider);
    await db.exec("set role authenticated");
    assert.equal(await count("select count(*)::int n from billing_route_folders", []), 0);
    assert.equal((await run("select eva_dispatch_candidates($1,$2) as value", [company, day]))[0].value, null);
    await assert.rejects(run("select eva_dispatch_assign($1,$2,'sheet',$3,$4)", [company, day, driver, uuid(22)]), { code: "42501" });
    await as(biller);
    assert.equal(await count("select count(*)::int n from billing_route_folders", []), 1);
    const invoices = await run("select * from read_eva_billing_documents($1,'2026-12-11','2026-12-14')", [company]);
    assert.deepEqual(invoices.map(({ id, document }) => [id, document.date, document.balance]),
      [["10", "2026-12-11", 4210], ["11", "2026-12-14", 4210]]);
    assert.equal(await count("select count(*)::int n from read_eva_billing_documents($1,'2026-12-13','2026-12-13')", [company]), 0);
    const planned = invoices[1].document;
    const futureSheet = { ...sheet, id: "future-sheet", rows: [
      { key: "future-stop", kind: "INVOICE", invoiceId: planned.id, document: planned.number, customer: planned.customer },
    ] };
    await run("insert into billing_route_folders values($1,$2,'2026-12-14','Future',$3,$4)",
      [uuid(25), company, JSON.stringify([futureSheet]), biller]);
    await run("select eva_dispatch_assign($1,'2026-12-14','future-sheet',$2,$3)", [company, driver, uuid(26)]);
    const exportRows = JSON.stringify([{ invoice_id: "11", kind: "INVOICE", customer: "Buyer", document: "11", amount_cents: 4210 }]);
    assert.equal((await run("select eva_validate_route_export($1,$2) allowed", [company, exportRows]))[0].allowed, true);
    await as(outsider);
    assert.equal(await count("select count(*)::int n from read_eva_billing_documents($1,'2026-12-11','2026-12-14')", [company]), 0);
    assert.equal((await run("select eva_validate_route_export($1,$2) allowed", [company, exportRows]))[0].allowed, false);
    await as(biller);
    await run("select eva_dispatch_assign($1,$2,'sheet',$3,$4)", [company, day, driver, uuid(22)]);
    await db.exec("reset role");
    assert.equal(await count("select count(*)::int n from billing_route_folders", []), 2);
    await as(driver);
    assert.equal(await count("select count(*)::int n from driver_delivery_stops($1,$2)", [company, day]), 1);
    await run("select record_driver_delivery($1,$2,'sheet','stop','failed','unpaid',null,'Door closed',true,true,'/9j/','image/jpeg','delivery.jpg')",
      [company, day]);
    assert.equal(await count("select count(*)::int n from driver_delivery_results where receipt_name='delivery.jpg' and amount is null", []), 1);
    const event = "select eva_driver_event($1,$2,'sheet','stop','promise','Pay Friday',now()+interval '1 day',$3)";
    await db.exec("begin");
    await run(event, [company, day, uuid(23)]);
    await run(event, [company, day, uuid(23)]);
    await db.exec("commit");
    assert.equal(await count("select count(*)::int n from customer_notifications n join customer_followups f on f.id=n.followup_id where recipient_id=$1 and f.kind='activity'", [collector]), 1);
    await as(collector);
    await db.exec("set role authenticated");
    assert.match((await run("select body from customer_notifications_inbox($1,false) where due_at is not null", [company]))[0].body, /Promesa de pago.*INV10/);
    assert.equal(await count("select count(*)::int n from customer_followups where internal_id='30' and kind='activity' and assignee_id=$1", [collector]), 1);
    await as(outsider);
    assert.equal(await count("select count(*)::int n from customer_notifications_inbox($1,false)", [company]), 0);
    assert.equal(await count("select count(*)::int n from customer_followups", []), 0);
    await db.exec("reset role");
    await run("update company_members set locations=array['north'] where user_id=$1", [collector]);
    await as(collector);
    assert.equal(await count("select count(*)::int n from customer_notifications_inbox($1,false)", [company]), 0);
    await as(driver);
    await run("update driver_delivery_results set outcome='delivered',payment='cash',amount=42 where (company_id,driver_id,delivery_day)=($1,$2,$3)", [company, driver, day]);
    await as(biller);
    await run("select eva_dispatch_assign($1,$2,'sheet',$3,$4)", [company, day, replacement, uuid(24)]);
    await as(driver);
    assert.equal(await count("select count(*)::int n from driver_delivery_stops($1,$2)", [company, day]), 0);
    await as(replacement);
    assert.equal(await count("select count(*)::int n from driver_delivery_stops($1,$2)", [company, day]), 1);
    assert.equal((await run("select outcome from eva_delivery_detail($1,$2,null)", [company, day]))[0].outcome, "delivered");
    await assert.rejects(run("insert into driver_delivery_results values($1,$2,$3,'sheet','stop','INV10','delivered','cash',42,'',false,false,null)", [company, replacement, day]));
    assert.equal(await count("select count(*)::int n from driver_delivery_results", []), 1);
    await assert.rejects(db.exec(rollback), /Hay rutas o actividades operativas/);
    await db.exec("rollback");
    await db.exec(verifier);
    await db.exec(billingRollback);
    await as(biller);
    assert.equal(await count("select count(*)::int n from read_eva_billing_documents($1,'2026-12-11','2026-12-11')", [company]), 0);
  } finally {
    await db.close();
  }
});
