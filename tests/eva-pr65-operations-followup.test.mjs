import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { summarizePortfolio } from "../app/receivables-portfolio.ts";

const read = name => readFile(new URL("../" + name, import.meta.url), "utf8");

test("an invoice without a due date does not hide known current and overdue balances", () => {
  const [row] = summarizePortfolio([{ invoices: [
    { due: "2026-12-15", balance: 2145 },
    { due: "2026-12-14", balance: 1012 },
    { due: "", balance: 553 },
    { due: "invalid", balance: 11 },
  ] }], "2026-12-15");
  assert.deepEqual([row.balance, row.current, row.overdue, row.unknown], [3721, 2145, 1012, 564]);
  assert.equal(row.balance, row.current + row.overdue + row.unknown);
});

test("company profiles preserve document authorization, reject cross-company writes and protect their private table", async () => {
  const db = new PGlite();
  const company = "10000000-0000-0000-0000-000000000001";
  const user = "20000000-0000-0000-0000-000000000001";
  try {
    await db.exec(`
      create role anon; create role service_role; create role authenticated;
      create schema private; create schema auth;
      create function auth.uid() returns uuid language sql as 'select nullif(current_setting(''test.user'',true),'''')::uuid';
      create table public.companies(id uuid primary key);
      insert into public.companies values ('${company}');
      create function private.company_access(uuid) returns text language sql as
      'select case when $1=''${company}'' and auth.uid()=''${user}'' then ''admin'' end';
      create function public.eva_document_print_detail(uuid,text,text,text,text) returns jsonb language sql as
      'select case when $1=''${company}'' and $2=''INV1'' then ''{"document":{"number":"INV1"},"lines":[{"code":"P1"}]}''::jsonb end';
      select set_config('test.user','${user}',false);
    `);
    await db.exec(await read("supabase/migrations/20261216171000_eva_company_document_profile.sql"));
    await db.exec(await read("diagnostics/eva-company-document-profile-verify.sql"));
    await db.exec("set role authenticated");
    const query = (sql, args = []) => db.query(sql, args).then(result => result.rows[0]?.value);
    const save = "select public.eva_save_company_document_profile($1,$2::jsonb,$3,$4) as value";
    const saved = await query(save,[company,JSON.stringify({legalName:"Example",additional:"private",footer:"Current"}),null,null]);
    assert.equal(saved.fields.additional,"private");
    await assert.rejects(query(save,[company,"{}",null,null]),{code:"40001"});
    await assert.rejects(query(save,[company,"{}","AAAA",saved.updated_at]),{code:"22023"});
    await assert.rejects(query("select fields as value from private.eva_company_document_profiles"),{code:"42501"});
    const print = "select public.eva_document_print_with_profile($1,$2,'sales','1','invoice') as value";
    assert.equal((await query(print,[company,"INV1"])).currentCompanyProfile.fields.additional,undefined);
    assert.equal(await query(print,[company,"INV2"]),null);
    await db.exec("select set_config('test.user','',false)");
    await assert.rejects(query(save,[company,"{}",null,saved.updated_at]),{code:"42501"});
    await db.exec("reset role");
    await db.exec(await read("diagnostics/eva-company-document-profile-revert.sql"));
    assert.equal(await query("select count(*)::integer as value from private.eva_company_document_profiles"),1);
  } finally {
    await db.close();
  }
});

test("seller comment indicators only include the authorized company, location and portfolio", async () => {
  const db = new PGlite();
  const company = "10000000-0000-0000-0000-000000000001";
  const elsewhere = "10000000-0000-0000-0000-000000000002";
  const user = "20000000-0000-0000-0000-000000000001";
  const day = "(now() at time zone 'America/New_York')::date";
  try {
    await db.exec(`
      create role anon; create role service_role; create role authenticated;
      create schema private; create schema auth;
      create function auth.uid() returns uuid language sql as 'select nullif(current_setting(''test.user'',true),'''')::uuid';
      create table public.company_roles(company_id uuid,id int,name text);
      create table public.company_members(company_id uuid,user_id uuid,role_id int,additional_role_ids int[],active boolean);
      create table public.customers(company_id uuid,internal_id text,sales_rep_key text,location_key text);
      create table private.eva_route_comments(company_id uuid,day date,sheet_id text,row_key text,customer_id text,invoice text);
      create function private.role_assignment(text) returns text language sql as 'select $1';
      create function private.eva_employee_permissions(uuid,uuid) returns table(sales_rep_key text,locations text[]) language sql as
        'select ''rep'',array[''NJ''] where $2=''${user}''';
      create function private.eva_route_comment_read(uuid,date,text,text,text,text) returns boolean language sql as 'select $4<>''denied''';
      insert into public.company_roles values ('${company}',1,'sales');
      insert into public.company_members values ('${company}','${user}',1,null,true);
      insert into public.customers values ('${company}','1','rep','NJ'),('${company}','2','rep','NY'),
        ('${company}','3','other','NJ'),('${elsewhere}','1','rep','NJ');
      insert into private.eva_route_comments values
        ('${company}',${day},'A','1','1','INV1'),('${company}',${day},'A','1','1','INV1'),
        ('${company}',${day},'A','2','2','INV2'),('${company}',${day},'A','3','3','INV3'),
        ('${company}',${day},'A','denied','1','INV4'),('${elsewhere}',${day},'B','1','1','INV5');
    `);
    await db.exec(await read("supabase/migrations/20261216170000_eva_seller_delivery_comment_index.sql"));
    await db.exec(await read("diagnostics/eva-seller-delivery-comment-index-verify.sql"));
    await db.query("select set_config('test.user',$1,false)",[user]);
    await db.exec("set role authenticated");
    const index = c => db.query(`select * from public.eva_seller_delivery_comment_index($1,${day})`,[c]).then(result=>result.rows);
    assert.deepEqual(await index(company),[{sheet_id:"A",document:"INV1"}]);
    assert.deepEqual(await index(elsewhere),[]);
    await db.exec("reset role; update public.company_members set active=false; set role authenticated");
    assert.deepEqual(await index(company),[]);
  } finally {
    await db.close();
  }
});

test("unassigned route sheets follow planning dates and expose only authorized document counts", async () => {
  const db = new PGlite();
  const company = "10000000-0000-0000-0000-000000000001";
  const other = "10000000-0000-0000-0000-000000000002";
  try {
    await db.exec(`
      create role anon; create role service_role; create role authenticated;
      create schema private; create schema auth;
      create function auth.uid() returns uuid language sql as 'select null::uuid';
      create function private.eva_employee_permissions(uuid,uuid)
        returns table(access_level text, locations text[], collections bool) language sql as
        'select current_setting(''test.access'',true),array[''NJ''],true';
      create function private.eva_delivery_document_customer(uuid,jsonb) returns text language sql as 'select $2->>''customer''';
      create table public.customers(company_id uuid,internal_id text,location_key text);
      create table private.delivery_sheets(company_id uuid,route_day date,id int,sheet_order int,sheet jsonb);
      create table private.eva_route_dispatch(company_id uuid,day date,sheet_id text);
      insert into public.customers values ('${company}','1','NJ'),('${company}','2','NY');
      insert into private.delivery_sheets values
        ('${company}','2026-12-15',1,1,'{"id":"A","rows":[{"kind":"INVOICE","customer":"1"},{"kind":"CREDIT","customer":"2"}]}'),
        ('${company}','2026-12-15',1,2,'{"id":"B","rows":[]}'),
        ('${company}','2026-12-15',1,3,'{"id":"C","rows":[{"kind":"INVOICE","customer":"1"}]}'),
        ('${other}','2026-12-15',2,1,'{"id":"D","rows":[]}');
      insert into private.eva_route_dispatch values ('${company}','2026-12-15','C');
    `);
    await db.exec(await read("supabase/migrations/20261216173000_eva_unassigned_route_sheets.sql"));
    await db.exec(await read("diagnostics/eva-unassigned-route-sheets-verify.sql"));
    await db.exec("set role authenticated; select set_config('test.access','employee',false)");
    const query=(day)=>db.query("select sheet_id, documents::int from public.eva_unassigned_route_sheet_page($1,$2,$2,0)",[company,day]).then(result=>result.rows);
    assert.deepEqual(await query("2026-12-14"),[]);
    assert.deepEqual(await query("2026-12-15"),[{sheet_id:"A",documents:1}]);
    await db.exec("select set_config('test.access','admin',false)");
    assert.deepEqual(await query("2026-12-15"),[{sheet_id:"A",documents:2},{sheet_id:"B",documents:0}]);
  } finally {
    await db.close();
  }
});
