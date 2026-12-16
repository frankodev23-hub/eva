import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("December credit registration, edits and reports preserve distinct lines, scopes and legacy totals", async () => {
  const db = new PGlite();
  const company = "10000000-0000-0000-0000-000000000000";
  const other = "20000000-0000-0000-0000-000000000000";
  const employee = "30000000-0000-0000-0000-000000000000";
  const role = "40000000-0000-0000-0000-000000000000";
  try {
    await db.exec(`
      create role authenticated; create role anon; create role service_role;
      create schema private; create schema auth;
      grant usage on schema auth,private to authenticated;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql as 'select current_setting(''test.actor'')::uuid';
      create table public.companies(id uuid primary key);
      create table public.company_members(company_id uuid, user_id uuid, role_id uuid, active boolean,
        additional_role_ids uuid[], operational_roles text[]);
      create table public.company_roles(company_id uuid,id uuid,access_level text,name text);
      create table public.customers(company_id uuid,internal_id text,fields jsonb,location_key text);
      create table public.credit_products(company_id uuid,code text,display_name text,sale_unit text,
        base_price numeric,product_type text,last_modified text);
      create function private.followup_name_key(text) returns text language sql as 'select lower(trim($1))';
      create function private.can_manage_credit_products(uuid) returns boolean language sql as 'select false';
      insert into auth.users values ('${employee}');
      insert into public.companies values ('${company}'),('${other}');
      insert into public.company_roles values ('${company}','${role}','employee','credits and returns');
      insert into public.company_members values ('${company}','${employee}','${role}',true,'{}','{}');
      select set_config('test.actor','${employee}',false);
    `);
    for (const migration of [
      "20261204003000_mobile_credit_drafts.sql",
      "20261205000000_credit_monthly_reports.sql",
      "20261207002000_credit_report_location_filter.sql",
      "20261216210000_eva_credit_report_location.sql",
    ]) await db.exec(await read("supabase/migrations/" + migration));

    const mix = ["000123","Producto",2,"PIEZAS","A","2026-12-22",5,10];
    const mixSecond = ["000123","Producto",3,"PIEZAS","B",null,5,"009-NJ",15];
    const gna = ["000999","Otro",1,"CAJA",null,null,7,"009-NJ",7];
    const ph = ["Vendedor","2026-12-15","CM1","Cliente","009-NJ","Inventory Damage",1,"Producto",null,4,4];
    const details = reportLines => JSON.stringify({
      shops:[{fields:{"Customer Location":"009-NJ"}}],
      reportLines:reportLines.map(([key,category,cells])=>({key,category,cells})),
    });
    const insert = (c, day, lines) => db.query(`insert into public.credit_drafts(company_id,credit_date,po,customer_name,details)
      values($1,$2,'CM1','Cliente',$3) returning id,user_id`,[c,day,details(lines)]);
    const report = (c, month, location) => db.query("select public.credit_month_report($1,$2,$3) report",[c,month,location])
      .then(result=>result.rows[0].report);
    await db.exec("set role authenticated");
    const draft=(await insert(company,"2026-12-15",[["m1","Mix",mix],["m2","Mix",mixSecond],["g1","GNA",gna],["p1","PH",ph]])).rows[0];
    assert.equal(draft.user_id,employee);
    await insert(company,"2026-11-30",[["old","PH",ph]]);
    await assert.rejects(insert(other,"2026-12-15",[["x","Mix",mix]]), /row-level security/);
    await assert.rejects(report(other,"2026-12-01","009-NJ"), /Sin acceso/);
    const december=await report(company,"2026-12-01","009 - NJ");
    assert.equal(december.credits,1);
    assert.equal(december.rows.length,4);
    assert.deepEqual(december.rows.filter(row=>row.category==="Mix").map(row=>row.cells.slice(2)),[[2,"PIEZAS","A","2026-12-22",5,"009-NJ",10],mixSecond.slice(2)]);
    const more = [...mix];
    more[2] = 4;
    more[7] = 20;
    await db.query("update public.credit_drafts set details=$1 where id=$2",[
      details([["m1","Mix",more],["m2","Mix",mixSecond],["g1","GNA",gna],["p1","PH",ph]]),draft.id,
    ]);
    await db.query("select public.edit_credit_month_line($1,'2026-12-01',$2,'2026-12-30','C')",[company,draft.id+":m1"]);
    const edited=await report(company,"2026-12-01","009-NJ");
    const editedMix=edited.rows.find(row=>row.key===draft.id+":m1").cells;
    assert.equal(editedMix[4],"C");
    assert.equal(editedMix[2],4);
    assert.equal(editedMix[8],20);
    assert.equal(edited.rows.find(row=>row.key===draft.id+":m2").cells[5],null);
    assert.equal((await report(company,"2026-11-01","009-NJ")).rows.length,1);
    assert.equal((await report(company,"2026-12-01","010-NY")).rows.length,0);
    await db.exec("reset role");
    await db.exec(await read("diagnostics/eva-credit-report-location-revert.sql"));
  } finally {
    await db.close();
  }
});
