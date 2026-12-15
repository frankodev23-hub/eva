import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { agingBucket, emptyPortfolioFilters, filterPortfolio, summarizePortfolio } from "../app/receivables-portfolio.ts";

test("portfolio preserves integer cents, applies combined filters, and keeps same first names distinct",()=>{
  const customer=(id,seller,route,terms,invoices)=>({id,name:id,location:"North",seller,route,terms,invoices});
  const invoice=(balance,due)=>({balance,due});
  const summaries=summarizePortfolio([
    customer("A","Monica Silva","Paterson","COD",[invoice(1201,"2026-11-10"),invoice(625,"2026-12-14"),invoice(175,"")]),
    customer("B","Monica Ruiz","Paterson","Net 30",[invoice(900,"2026-12-01")]),
  ],"2026-12-14");
  assert.deepEqual(summaries.map(row=>[row.balance,row.overdue,row.current,row.unknown]),[[2001,1201,625,175],[900,900,0,0]]);
  assert.equal(agingBucket("2026-11-10","2026-12-14"),"days60");
  assert.equal(agingBucket("","2026-12-14"),"unknown");
  assert.deepEqual(filterPortfolio(summaries,{...emptyPortfolioFilters,seller:"Monica Silva",route:"Paterson",terms:"COD",state:"overdue",
    balanceMin:"20.01",overdueMax:"12.01",invoices:"3",due:"2026-12-14"}).map(row=>row.customer.id),["A"]);
  assert.deepEqual(filterPortfolio(summaries,{...emptyPortfolioFilters,seller:"Monica Ruiz",balanceMin:"9.01"}),[]);
});

test("only an authorized seller can remove an untouched planned visit",async()=>{
  const db=new PGlite();
  const company="00000000-0000-0000-0000-000000000001";
  const other="00000000-0000-0000-0000-000000000002";
  const uuid=id=>"00000000-0000-0000-0000-"+String(id).padStart(12,"0");
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema private;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create function private.eva_employee_permissions(c uuid,u uuid) returns table(sales_rep_key text,locations text[]) language sql stable as
        $$select 'monica',array['north'] where c='${company}' and u='${uuid(20)}'$$;
      create function private.field_workspace(c uuid) returns text language sql stable as $$ select 'seller' where auth.uid()='${uuid(20)}' $$;
      create function private.location_key(l text) returns text language sql stable as $$select lower(l)$$;
      create function private.sales_visit_access(c uuid,s text,l text,w boolean) returns boolean language sql stable as $$select s='Monica Silva'$$;
      create table public.customers(company_id uuid,internal_id text,sales_rep_key text,location_key text,primary key(company_id,internal_id));
      insert into public.customers values ('${company}','a','monica','north'),('${company}','b','monica','north'),('${company}','s','monica','south');
      create table public.sales_route_visits(id uuid primary key,company_id uuid,visit_date date,customer_id text,seller text,location text,
        outcome text,payment text,amount numeric,needs_followup boolean,notes text,visit_order int,
        foreign key(company_id,customer_id) references public.customers(company_id,internal_id));
      insert into public.sales_route_visits values
        ('${uuid(11)}','${company}','2099-12-14','a','Monica Silva','North','planned','pending',null,false,'',1),
        ('${uuid(12)}','${company}','2099-12-14','b','Monica Silva','North','visited','cash',20,false,'',2),
        ('${uuid(13)}','${company}','2099-12-14','s','Monica Silva','South','planned','pending',null,false,'',4),
        ('${uuid(14)}','${company}','2099-12-15','b','Monica Silva','North','planned','pending',null,true,'',3),
        ('${uuid(15)}','${company}','2020-01-01','b','Monica Silva','North','planned','pending',null,false,'',1),
        ('${uuid(16)}','${company}','2099-12-14','b','Monica Silva','North','planned','pending',null,false,'',3);
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261216103000_eva_remove_planned_sales_visit.sql",import.meta.url),"utf8"));
    await db.exec(await readFile(new URL("../diagnostics/eva-remove-planned-sales-visit-verify.sql",import.meta.url),"utf8"));
    await db.exec("set role authenticated");
    const as=id=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[uuid(id)]);
    const remove=(id,day="2099-12-14",c=company)=>db.query("select public.eva_remove_planned_sales_visit($1,$2,$3) removed",[c,day,uuid(id)]);
    await as(21);
    await assert.rejects(remove(11),{code:"42501"});
    await as(20);
    await assert.rejects(remove(11,"2099-12-14",other),{code:"42501"});
    await assert.rejects(remove(11,"2099-12-13"),{code:"42501"});
    await assert.rejects(remove(12),{code:"23514"});
    await assert.rejects(remove(13),{code:"42501"});
    await assert.rejects(remove(14,"2099-12-15"),{code:"23514"});
    await assert.rejects(remove(15,"2020-01-01"),{code:"23514"});
    assert.equal((await remove(11)).rows[0].removed,true);
    await assert.rejects(remove(11),{code:"42501"});
    await db.exec("reset role");
    assert.deepEqual((await db.query("select visit_order from public.sales_route_visits where visit_date='2099-12-14' order by visit_order")).rows.map(row=>row.visit_order),[2,3,4]);
    assert.equal((await db.query("select count(*)::int count from public.customers")).rows[0].count,3);
    await db.exec(await readFile(new URL("../diagnostics/eva-remove-planned-sales-visit-revert.sql",import.meta.url),"utf8"));
    assert.equal((await db.query("select to_regprocedure('public.eva_remove_planned_sales_visit(uuid,date,uuid)') f")).rows[0].f,null);
  } finally { await db.close(); }
});