import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {PGlite} from "@electric-sql/pglite";

test("fresh provisional observations are scoped and available without a score policy",async()=>{
  const db=new PGlite();
  const company="00000000-0000-4000-8000-000000000001";
  const run="00000000-0000-4000-8000-000000000002";
  try{
    await db.exec(`
      create role authenticated;create role anon;create role service_role;
      create schema private;create schema eva_sync;
      create table eva_sync.publication_pilot(company_id uuid,source text,run_id uuid,published_at timestamptz,result jsonb);
      create table private.eva_open_cert_attempts(company_id uuid,run_id uuid,published_at timestamptz,certified_at timestamptz,attestation jsonb,finished_at timestamptz,reasons text[]);
      create table eva_sync.invoices(company_id uuid,internal_id text,payload jsonb);
      create table eva_sync.open_balance_seen(company_id uuid,source text,internal_id text,last_seen_run uuid,modified text,amount_remaining text);
      create function private.eva_intelligence_customers(uuid,text) returns table(internal_id text)
      language plpgsql as $$begin
        if current_setting('test.role',true)='driver' then raise insufficient_privilege;end if;
        return query select '10' where $1='${company}';
      end$$;
      create function private.legacy_route_date(text) returns date language sql as $$select $1::date$$;
      create function eva_sync.ev_numeric(text) returns numeric language sql as $$select $1::numeric$$;
      create function eva_sync.ev_modified(text) returns text language sql as $$select $1$$;
      create function eva_sync.document_excluded(uuid,text,text) returns boolean language sql as $$select false$$;
      insert into eva_sync.publication_pilot values('${company}','openInvoices','${run}',now(),'{"missing_retained":3}');
      insert into eva_sync.invoices
      select '${company}',id,jsonb_build_object('customer_id',customer,'currency','USD','last_modified_at','mark',
        'transaction_date',current_date-30,'due_date',current_date-2)
      from (values('11','10'),('12','20'),('13','10')) v(id,customer);
      insert into eva_sync.open_balance_seen values
        ('${company}','openInvoices','11','${run}','mark','50.50'),
        ('${company}','openInvoices','12','${run}','mark','200.00'),
        ('${company}','openInvoices','13','${run}','old-mark','300.00');
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261216179000_eva_financial_observations.sql",import.meta.url),"utf8"));
    const observe=async(c=company)=>(await db.query("select public.eva_financial_observations($1,$2) data",[c,["10","20"]])).rows[0].data;
    const result=await observe();
    assert.deepEqual(Object.keys(result),["10"]);
    assert.equal(result["10"].open,50.5);
    assert.equal(result["10"].documents,1);
    assert.equal(result["10"].reliability,"provisional");
    assert.equal(result["10"].observed_only,true);
    assert.deepEqual(await observe(run),{});
    await db.exec(await readFile(new URL("../supabase/migrations/20261216198000_eva_observed_debt_aging.sql",import.meta.url),"utf8"));
    const aging=(await observe())["10"];
    assert.deepEqual(aging.aging,[0,50.5,0,0,0,0,0]);
    assert.equal(aging.open_count,1);
    assert.equal(aging.overdue_count,1);
    await db.exec(`update eva_sync.invoices set payload=payload-'due_date' where internal_id='11'`);
    const unknown=(await observe())["10"];
    assert.deepEqual(unknown.aging,[0,0,0,0,0,0,50.5]);
    assert.equal(unknown.overdue,null);
    assert.deepEqual(await observe(run),{});
    await db.exec(await readFile(new URL("../diagnostics/eva-observed-debt-aging-revert.sql",import.meta.url),"utf8"));
    assert.equal((await observe())["10"].aging,undefined);
    await db.exec("set test.role='driver'");
    await assert.rejects(observe(),error=>error.code==="42501");
    await db.exec("reset test.role; update eva_sync.publication_pilot set published_at=now()-interval '49 hours'");
    assert.deepEqual(await observe(),{});
  }finally{await db.close();}
});
