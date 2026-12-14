import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const company = "00000000-0000-4000-8000-000000000001";
const outsider = "00000000-0000-4000-8000-000000000002";
const actor = "00000000-0000-4000-8000-000000000003";
const role = "00000000-0000-4000-8000-000000000004";

test("seller portfolio intersects location, updates the primary assignment and excludes the previous rep", async () => {
  const db = new PGlite();
  const execFile = async (name) => db.exec(await readFile(name, "utf8"));
  const run = async (sql, params = []) => (await db.query(sql, params)).rows;
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema private; create schema auth; create schema eva_sync;
      create function auth.uid() returns uuid language sql stable as $$select '${actor}'::uuid$$;
      create table company_members(company_id uuid,user_id uuid,role_id uuid,sales_rep text,customer_location text,additional_locations text[],additional_role_ids uuid[]);
      create table company_roles(company_id uuid,id uuid,name text);
      create table customers(company_id uuid,internal_id text,fields jsonb,location_key text,sales_rep_key text);
      create table customer_eva_details(company_id uuid,customer_id text,discount_percent numeric);
      create table customer_followups(company_id uuid,internal_id text,author_id uuid,completed_at timestamptz,due_at timestamptz);
      create table eva_sync.customer_balances(company_id uuid,customer_id text,payload jsonb);
      create table eva_sync.invoices(company_id uuid,payload jsonb);
      create function eva_sync.ev_numeric(text) returns numeric language sql immutable as $$select nullif($1,'')::numeric$$;
      create function private.role_assignment(text) returns text language sql immutable as $$select $1$$;
      create function private.resolve_customer_location(uuid,text,text) returns text language sql immutable as $$select $2$$;
      create function private.resolve_additional_locations(uuid,text,text[]) returns text[] language sql immutable as $$select $3$$;
      create function private.customer_catalog_scope(target_company uuid)
      returns table(workspace text,rep text,locations text[]) language sql stable as $$
        select 'seller',m.sales_rep,array_remove(array_prepend(m.customer_location,m.additional_locations),null)
        from public.company_members m where (m.company_id,m.user_id)=(target_company,auth.uid())
      $$;
      create function private.eva_employee_permissions(c uuid,u uuid)
      returns table(workspace text,sales_rep_key text,locations text[]) language sql stable as $$
        select * from private.customer_catalog_scope(c) where u=auth.uid()
      $$;
      create function private.eva_employee_customer_keys(target_company uuid,target_user uuid,location_key text,sales_rep_key text)
      returns boolean language sql stable as $$
        select exists(select from private.eva_employee_permissions(target_company,target_user) p
          where p.sales_rep_key = eva_employee_customer_keys.sales_rep_key)
      $$;
      create function private.seller_portfolio(target_company uuid) returns table(internal_id text,fields jsonb)
      language sql stable as $$
        select c.internal_id,c.fields from private.customer_catalog_scope(target_company) v
        join public.customers c on c.company_id=target_company and c.sales_rep_key=v.rep
      $$;
      create function customer_catalog_filter_options(target_company uuid,shared_catalog boolean)
      returns bigint language sql stable as $$
        select count(*) from private.customer_catalog_scope(target_company) viewer
        join public.customers c on c.company_id=target_company and c.sales_rep_key=viewer.rep
      $$;
      create function customer_dashboard_counts(target_company uuid,full_catalog boolean)
      returns bigint language sql stable as $$
        select count(*) from private.customer_catalog_scope(target_company) viewer
        join public.customers c on c.company_id=target_company and c.sales_rep_key=viewer.rep
      $$;
      create function filtered_customer_catalog(target_company uuid,query text,page integer,shared boolean,loc text,route text,seller text,terms text)
      returns bigint language sql stable as $$
        select count(*) from private.customer_catalog_scope(target_company) viewer
        join public.customers c on c.company_id=target_company and c.sales_rep_key=viewer.rep
      $$;
      create function update_employee_with_locations(target_company uuid,employee uuid,target_role uuid,target_location text,
        target_sales_rep text,active boolean,extra text[],additional_role_ids uuid[],additional_locations text[])
      returns void language plpgsql as $$begin
        update public.company_members m set sales_rep=target_sales_rep,
          additional_locations = private.resolve_additional_locations(target_company,target_location,update_employee_with_locations.additional_locations)
        where (m.company_id,m.user_id)=(target_company,employee);
      end$$;
      create function public.eva_sales_live_status(uuid) returns jsonb language sql stable as $$
        select '{"day":"2026-12-14","current_covered":false,"data_version":"technical timestamp","observed_at":"hidden"}'::jsonb
      $$;
      create function public.load_customer_financial_summary(uuid,text) returns table(kind text,documents jsonb)
      language sql stable as $$values('credits'::text,'[{"cents":-1200}]'::jsonb)$$;
    `);
    await run("insert into company_roles values($1,$2,'sales')",[company,role]);
    await run("insert into company_members values($1,$2,$3,'old',null,'{}','{}')",[company,actor,role]);
    await run(`insert into customers values($1,'old','{}','north','old'),($1,'mine','{}','north','new'),
      ($1,'outside','{}','south','new'),($2,'other','{}','north','new')`, [company,outsider]);
    await run(`insert into eva_sync.invoices values($1,'{"customer_id":"mine","transaction_date":"12/11/2026"}')`,[company]);
    await execFile("supabase/migrations/20261215170000_eva_seller_portfolio_scope.sql");
    await execFile("diagnostics/eva-seller-portfolio-scope-verify.sql");
    assert.deepEqual(await run("select internal_id from private.seller_portfolio($1)",[company]),[]);
    await run("select update_employee_with_locations($1,$2,$3,'north','new',true,'{}','{}','{}')",[company,actor,role]);
    assert.deepEqual(await run("select internal_id from private.seller_portfolio($1)",[company]),[{internal_id:"mine"}]);
    assert.deepEqual(await run("select internal_id from private.seller_portfolio($1)",[outsider]),[]);
    assert.deepEqual(await run(`select private.eva_employee_customer_keys($1,$2,'south','new') outside,
      private.eva_employee_customer_keys($1,$2,'north','old') previous`,[company,actor]),[{outside:false,previous:false}]);
    const measurements = await run("select customer_id,credit,last_purchase::text from eva_seller_customer_metrics($1,array['mine','outside','old'])",[company]);
    assert.deepEqual(measurements.map(({credit,...row})=>({...row,credit:Number(credit)})),[
      {customer_id:"mine",credit:12,last_purchase:"2026-12-11"},
    ]);
    const [health] = await run("select eva_seller_sales_health($1) as health",[company]);
    assert.equal(health.health.observed_at,undefined);
    assert.notEqual(health.health.data_version,"technical timestamp");
    await execFile("diagnostics/eva-seller-portfolio-scope-rollback.sql");
    assert.equal((await run("select to_regprocedure('public.eva_seller_customer_metrics(uuid,text[])') as fn"))[0].fn,null);
  } finally { await db.close(); }
});
