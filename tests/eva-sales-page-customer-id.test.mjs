import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {PGlite} from "@electric-sql/pglite";

const company="00000000-0000-4000-8000-000000000101";
const other="00000000-0000-4000-8000-000000000102";
const read=path=>readFile(path,"utf8");

test("sales pages enrich only authorized documents, without changing filters, order or amounts",async()=>{
  const db=new PGlite();
  const page=async(number=0,sort="amount-desc",location="NJ")=>(await db.query(
    "select eva_sales_page($1,'2026-12-01','2026-12-15',jsonb_build_object('location',$2::text),$3,$4) result",
    [company,location,sort,number])).rows[0].result;
  try{
    await db.exec(`
      create role authenticated; create role anon; create role service_role;
      create schema private; create schema eva_compact;
      create table eva_compact.sales_details_header(company_id uuid,doc bigint,customer_id bigint,primary key(company_id,doc));
      create table eva_compact.test_sales(company_id uuid,day date,location text,invoice jsonb);
      create function eva_compact.eva_report_page_rows(c uuid,first_day date,last_day date,filters jsonb,sort_by text,page_number integer)
      returns table(day date,invoice jsonb) language sql stable as $$
        select s.day,s.invoice from eva_compact.test_sales s where s.company_id=c and s.day between first_day and last_day
          and s.location=current_setting('test.scope',true) and s.location=filters->>'location'
        order by case when sort_by='amount-desc' then (s.invoice->>'amount')::int end desc,
          (s.invoice->>'number')::int limit 25 offset page_number*25
      $$;
      create function public.eva_sales_page(target_company uuid,first_day date,last_day date,filters jsonb,sort_by text,page_number integer)
      returns jsonb language sql stable security definer set search_path='' as $$
        select coalesce(jsonb_agg(r.invoice order by r.ordinality),'[]'::jsonb)
        from eva_compact.eva_report_page_rows(target_company,greatest(first_day,date '2025-01-01'),last_day,
          filters,sort_by,page_number) with ordinality r;
      $$;
      revoke all on function public.eva_sales_page(uuid,date,date,jsonb,text,integer) from public;
      grant execute on function public.eva_sales_page(uuid,date,date,jsonb,text,integer) to authenticated;
      insert into eva_compact.test_sales
        select '${company}',date '2026-12-14',case when i<=28 then 'NJ' else 'NY' end,
          jsonb_build_object('id',case when i=2 then 'legacy-opaque' else i::text end,'number',i,'amount',i*125,'customer','Shared name')
        from generate_series(1,30) i;
      insert into eva_compact.test_sales values('${other}','2026-12-14','NJ','{"id":"28","amount":9000,"number":28}');
      insert into eva_compact.sales_details_header
        select '${company}',i,9000+i from generate_series(3,30) i;
      insert into eva_compact.sales_details_header values('${other}',1,8111),('${other}',28,8228);
      set test.scope='NJ';
    `);
    const original=await db.query("select pg_get_functiondef('public.eva_sales_page(uuid,date,date,jsonb,text,integer)'::regprocedure) as ddl");
    const before=[await page(),await page(1),await page(0,"date-asc"),await page(0,"amount-desc","NY")];
    await db.exec(await read("diagnostics/eva-sales-page-customer-id-preflight.sql"));
    await db.exec(await read("supabase/migrations/20261216164000_eva_sales_page_customer_id.sql"));
    await db.exec(await read("diagnostics/eva-sales-page-customer-id-verify.sql"));
    await db.exec("set role authenticated;");
    const after=[await page(),await page(1),await page(0,"date-asc"),await page(0,"amount-desc","NY")];
    assert.deepEqual(after.map(rows=>rows.map(({customerId,...invoice})=>invoice)),before);
    assert.equal(after[0].length,25);
    assert.equal(after[1].length,3);
    assert.deepEqual(after[3],[]);
    for(const invoice of after[0])assert.equal(invoice.customerId,String(9000+invoice.number));
    assert.equal(after[1][0].customerId,"9003");
    assert.equal(after[1][1].customerId,undefined);
    assert.equal(after[1][2].customerId,undefined);
    await db.exec("reset role; set role anon;");
    await assert.rejects(page(),{code:"42501"});
    await db.exec("reset role;");
    await db.exec(await read("diagnostics/eva-sales-page-customer-id-revert.sql"));
    assert.deepEqual((await db.query("select pg_get_functiondef('public.eva_sales_page(uuid,date,date,jsonb,text,integer)'::regprocedure) as ddl")).rows,original.rows);
    assert.deepEqual(await page(),before[0]);
  }finally{await db.close();}
});
