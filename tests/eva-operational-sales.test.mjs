import { test } from "node:test";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";

const company = "00000000-0000-0000-0000-000000000001";
const user = "00000000-0000-0000-0000-000000000002";
const period = [company, "2026-12-01", "2026-12-13"];
const migration = (name) => readFile(`supabase/migrations/${name}.sql`, "utf8");

test("commercial scope matches detail, CSV, KPI and product profitability", async () => {
  const db = new PGlite();
  const run = async (sql, args = []) => (await db.query(sql, args)).rows;
  const value = async (sql, args) => (await run(sql, args))[0].value;
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema private; create schema auth; create schema eva_sync; create schema eva_compact;
      create function auth.uid() returns uuid language sql stable as $$select '${user}'::uuid$$;
      create table company_members(company_id uuid,user_id uuid,active boolean,sales_rep text,locations text[],access text,
        role_id text default 'driver',additional_role_ids text[] default array['sales']);
      insert into company_members values('${company}','${user}',true,'Rep A',array['south'],'employee');
      create table company_roles(company_id uuid,id text,name text);
      insert into company_roles values('${company}','driver','driver'),('${company}','sales','sales');
      create function private.role_assignment(text) returns text language sql immutable as $$select $1$$;
      create function private.eva_employee_permissions(c uuid,u uuid)
      returns table(access_level text,workspace text,locations text[]) language sql stable as $$
        select m.access,'driver',m.locations from public.company_members m where (m.company_id,m.user_id)=(c,u) and m.active
      $$;
      create function private.company_access(uuid) returns text language sql stable as
        $$select access_level from private.eva_employee_permissions($1,auth.uid())$$;
      create function private.field_workspace(uuid) returns text language sql stable as
        $$select workspace from private.eva_employee_permissions($1,auth.uid())$$;
      create function private.followup_name_key(text) returns text language sql immutable as $$select lower(btrim($1))$$;
      create function private.location_key(text) returns text language sql immutable as $$select lower(btrim($1))$$;
      create table eva_transaction_archive_state(company_id uuid);
      create table eva_transaction_archive(company_id uuid,transaction_date date,kind text,record_id text,document jsonb);
      create function public.read_eva_sales_archive(uuid,date,date) returns table(invoices jsonb)
        language sql as $$select null::jsonb where false$$;
      create table eva_sync.document_exclusions(company_id uuid,document_type text,internal_id text);
      create table eva_compact.reporting_invoice_rows(company_id uuid,month_start date,sale_day date,document_id text,invoice jsonb);
      create table eva_compact.kpi_typed_invoice(company_id uuid,month_start date,sale_day date,document_id text,
        invoice_number text,customer text,seller text,seller_key text,location text,route text,payment text,amount numeric);
      create table eva_compact.kpi_common_result(company_id uuid,first_day date,last_day date,payload jsonb,generation jsonb);
      create table eva_compact.kpi_month_generation(company_id uuid,month_start date,built_at timestamptz,exclusions jsonb,
        daily_enabled bool,monthly_enabled bool);
      create table eva_compact.reporting_indexed_months(company_id uuid,month_start date,built_at timestamptz);
      create table eva_compact.sales_reporting_months(company_id uuid,month_start date,built_at timestamptz,block_count bigint,last_block_at timestamptz);
      create table eva_compact.import_blocks(company_id uuid,source text,date_from date,date_to date,committed_at timestamptz);
      create table eva_compact.kpi_rollup(company_id uuid,month_start date,grain text,first_day date,last_day date,
        amount numeric,invoice_count bigint,raw_customer text,seller_name text,location_name text,raw_route text,payment_method text,
        seller_key text);
      create function eva_compact.kpi_exclusions(uuid,date,date) returns jsonb language sql as $$select '[]'::jsonb$$;
      create function eva_compact.kpi_generation(uuid,date,date) returns jsonb language sql as $$select '[]'::jsonb$$;
      create function eva_compact.kpi_archive_free(uuid) returns boolean language sql as $$select true$$;
      create function eva_compact.kpi_typed_ready(uuid,date,date) returns boolean language sql as $$select true$$;
      create table eva_compact.dictionary(company_id uuid,id integer,value text);
      create table eva_compact.sales_details_header(company_id uuid,doc bigint,document_number integer);
      create table eva_compact.sales_details_line(company_id uuid,doc bigint,item_id bigint,item_name integer,units integer,
        quantity numeric,amount numeric,estimated_cost numeric,estimated_gross_profit numeric);
    `);
    const performance = await migration("20261210070000_eva_reporting_performance");
    await db.exec(performance.slice(performance.indexOf("create or replace function eva_compact.eva_report_filter"),
      performance.indexOf("create or replace function public.eva_sales_summary")));
    const rollups = await migration("20261210080000_eva_kpi_rollups");
    await db.exec(rollups.slice(rollups.indexOf("create or replace function eva_compact.kpi_cells"),
      rollups.indexOf("create or replace function eva_compact.kpi_calendar_totals")));
    await db.exec(rollups.slice(rollups.indexOf("create or replace function eva_compact.kpi_personalized"),
      rollups.indexOf("create or replace function eva_compact.kpi_fill_result")));
    await db.exec(rollups.slice(rollups.indexOf("create or replace function public.eva_sales_summary"),
      rollups.indexOf("revoke all on function eva_compact.kpi_exclusions")));
    const intraday = await migration("20261213180000_eva_sales_intraday");
    await db.exec(intraday.slice(intraday.indexOf("create function public.eva_sales_csv_rows"),
      intraday.indexOf("create function public.eva_customer_sales_today")));
    await db.exec(await migration("20261214093000_eva_operational_sales"));
    const verifier = (await readFile("diagnostics/eva-operational-sales-verify.sql", "utf8")).replace(/^\\set.*\r?\n/, "");
    await db.exec(verifier);
    for (const [id, location, seller, route, customer] of [
      [1, "South", "Rep A", "East", "Client A"], [2, "North", "Rep A", "West", "Client B"],
      [3, "South", "Rep B", "East", "Client C"], [4, "South", "Rep A", "East", "Client A"],
    ]) {
      const invoice = { id: String(id), number: `INV${id}`, amount: 1234, location, seller, route, customer };
      await run("insert into eva_compact.reporting_invoice_rows values($1,'2026-12-01','2026-12-12',$2,$3)",
        [company, invoice.id, JSON.stringify(invoice)]);
      await run("insert into eva_compact.kpi_typed_invoice values($1,'2026-12-01','2026-12-12',$2,$3,$4,$5,lower($5::text),$6,$7,null,1234)",
        [company, invoice.id, invoice.number, customer, seller, location, route]);
      await run("insert into eva_compact.dictionary values($1,$2,$3)", [company, id, invoice.number]);
      await run("insert into eva_compact.sales_details_header values($1,$2,$3)", [company, id, id]);
      await run("insert into eva_compact.sales_details_line values($1,$2,90,90,91,1,7.34,3.12,4.22),($1,$2,90,90,91,2,5,null,null)", [company, id]);
    }
    await run("insert into eva_sync.document_exclusions values($1,'invoice','4')", [company]);
    await run("insert into eva_compact.dictionary values($1,90,'Product'),($1,91,'Each')", [company]);
    const csv = "select eva_sales_csv_rows($1,$2,$3,$4) value";
    const breakdown = "select eva_sales_products($1,$2,$3,$4) value";
    const scoped = { location: "South", seller: "Rep A", route: "East", customer: "Client A" };
    const page = await run("select invoice from eva_compact.eva_report_page_rows($1,$2,$3,$4,'date-desc',0)", [...period, "{}"]);
    assert.deepEqual(page.map(({ invoice }) => invoice.id), ["1"]);
    assert.deepEqual((await value(csv, [...period, JSON.stringify(scoped)])).map((row) => row.id), ["1"]);
    for (const filter of [{ location: "North" }, { seller: "Rep B" }, { route: "West" }, { customer: "Client C" }]) {
      assert.deepEqual(await value(csv, [...period, JSON.stringify(filter)]), []);
    }
    const data = await value(breakdown, [...period, JSON.stringify(scoped)]);
    assert.deepEqual([data.matched,data.line_count,data.cost_lines,data.profit_lines,data.cost,data.profit,data.margin], [1,2,1,1,3.12,4.22,57.49]);
    assert.equal(data.products[0].quantity, 3);
    assert.equal(data.products[0].amount, 12.34);
    assert.equal(await value("select count(*)::int value from eva_compact.kpi_cells($1,$2,$3,$2,$3,'rep a')", period), 1);
    const summary = "select eva_sales_summary($1,$2,$3,$2,$3,$4) value";
    assert.equal((await value(summary, [...period, "{}"])).total, 1234);
    assert.deepEqual((await value(summary, [...period, "{}"])).options.location, ["South"]);
    await db.exec("update company_members set locations=array['north','south']");
    assert.equal((await value(csv, [...period, "{}"])).length, 2);
    assert.equal((await value(summary, [...period, "{}"])).total, 2468);
    await db.exec("update company_members set additional_role_ids='{}'");
    assert.deepEqual(await value(csv, [...period, "{}"]), []);
    await assert.rejects(value(breakdown, [...period, "{}"]), { code: "42501" });
    await db.exec("update company_members set additional_role_ids=array['sales']");
    await db.exec("update company_members set locations='{}'");
    assert.deepEqual(await value(csv, [...period, "{}"]), []);
    await db.exec("update company_members set access='owner'");
    assert.equal((await value(csv, [...period, "{}"])).length, 3);
    const rollback = (await readFile("diagnostics/eva-operational-sales-rollback.sql", "utf8")).replace(/^\\set.*\r?\n/, "");
    await db.exec(rollback);
    assert.equal(await value("select to_regprocedure('public.eva_sales_products(uuid,date,date,jsonb)') value"), null);
  } finally {
    await db.close();
  }
});
