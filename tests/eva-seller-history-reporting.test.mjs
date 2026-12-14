import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("history combines authorized sources and removes seller profitability keys", async () => {
  const db = new PGlite();
  const company = "00000000-0000-4000-8000-000000000001";
  const run = async (sql,args=[]) => (await db.query(sql,args)).rows;
  const file = async (path) => db.exec(await readFile(path,"utf8"));
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema private; create schema eva_sync; create schema eva_compact;
      create table public.customers(company_id uuid,internal_id text,fields jsonb);
      create table public.eva_transaction_archive(company_id uuid,kind text,record_id text,document jsonb,transaction_date date);
      create table public.eva_product_sales(company_id uuid,row_key text,sale_date date,invoice text,customer_id text,
        code text,description text,quantity numeric,unit_price numeric,total numeric,seller text);
      create table eva_sync.invoices(company_id uuid,internal_id text,payload jsonb);
      create table eva_sync.credit_memos(like eva_sync.invoices);
      create table eva_sync.document_exclusions(company_id uuid,document_type text,internal_id text);
      create table eva_compact.dictionary(company_id uuid,id int,value text);
      create table eva_compact.sales_details_header(company_id uuid,doc bigint,customer_id bigint,
        transaction_date int,document_number int,sales_rep int);
      create table eva_compact.sales_details_line(company_id uuid,doc bigint,line int,item_id bigint,item_name int,
        quantity numeric,unit_price numeric,amount numeric);
      create function private.company_access(uuid) returns text language sql stable as $$select current_setting('eva.role',true)$$;
      create function private.field_workspace(uuid) returns text language sql stable as $$select 'seller'::text$$;
      create function private.customer_quick_financial_access(uuid,text) returns boolean language sql stable as $$select $2='7'$$;
      create function private.followup_name_key(text) returns text language sql immutable as $$select lower($1)$$;
      create function private.eva_sync_document(text,text,jsonb) returns jsonb language sql stable as $$select $3$$;
      create function eva_sync.product_document_excluded(uuid,text,date,text) returns boolean language sql stable as $$select false$$;
      create function eva_compact.eva_report_rows(uuid,date,date) returns table(day date,invoice jsonb)
        language sql stable as $$values ('2026-12-10'::date,'{"amount":1000}'::jsonb),('2026-12-11'::date,'{"amount":2400}'::jsonb)$$;
      create function eva_compact.eva_report_filter(jsonb,jsonb,uuid) returns boolean language sql stable as $$select true$$;
      create function public.eva_sales_products(c uuid,first_day date,last_day date,filters jsonb)
      returns jsonb language plpgsql as $$declare result jsonb:='{"cost":7,"profit":3,"margin":30,"products":[{"cost":7,"profit":3,"margin":30,"label":"Tea"}]}';
      begin
        return result;
      end$$;
    `);
    await run("insert into customers values($1,'7','{}'),($1,'8','{}')",[company]);
    await run(`insert into eva_sync.invoices values($1,'70','{"customer_id":"7","transaction_date":"12/11/2026","number":"INV70"}'),
      ($1,'80','{"customer_id":"8","transaction_date":"12/11/2026"}')`,[company]);
    await run(`insert into eva_sync.credit_memos values($1,'21','{"customer_id":"7","transaction_date":"2026-12-10","number":"CM21"}')`,[company]);
    await run("insert into eva_compact.dictionary values($1,1,'12/11/2026'),($1,2,'INV70'),($1,3,'Tea')",[company]);
    await run("insert into eva_compact.sales_details_header values($1,70,7,1,2,null)",[company]);
    await run("insert into eva_compact.sales_details_line values($1,70,1,10,3,2,3,6)",[company]);
    await file("supabase/migrations/20261215190000_eva_seller_history_and_reporting.sql");
    await file("diagnostics/eva-seller-history-and-reporting-verify.sql");
    assert.deepEqual(await run("select id from eva_customer_document_history($1,'7','invoice','2026-12-11',null,0)",[company]),[{id:"70"}]);
    assert.deepEqual(await run("select id from eva_customer_document_history($1,'7','credit',null,null,0)",[company]),[{id:"21"}]);
    assert.deepEqual(await run("select id from eva_customer_document_history($1,'8','invoice',null,null,0)",[company]),[]);
    assert.deepEqual(await run("select description from eva_customer_product_history($1,'7','tea',null,null,0)",[company]),[{description:"Tea"}]);
    assert.deepEqual(await run("select description from eva_customer_product_history($1,'8','',null,null,0)",[company]),[]);
    await run("select set_config('eva.role','employee',false)");
    const query="select eva_sales_products($1,'2026-12-01','2026-12-14','{}') data";
    assert.deepEqual((await run(query,[company]))[0].data,{products:[{label:"Tea"}]});
    await run("select set_config('eva.role','owner',false)");
    assert.equal((await run(query,[company]))[0].data.products[0].margin,30);
    assert.equal((await run("select cents from eva_sales_trend($1,'2026-12-01','2026-12-14','{}',false)",[company]))[0].cents,3400);
    await file("diagnostics/eva-seller-history-and-reporting-rollback.sql");
    assert.equal((await run(query,[company]))[0].data.products[0].margin,30);
  } finally { await db.close(); }
});
