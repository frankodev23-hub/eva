import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {PGlite} from "@electric-sql/pglite";

test("EVA Score only publishes verified debt signals, preserves history and checks role scope",async()=>{
  const db=new PGlite();
  try {
    await db.exec(`
      create schema private;
      create schema eva_sync;
      create schema auth;
      create role authenticated;
      create role anon;
      create role service_role;
      create function auth.uid() returns uuid language sql as $$select current_setting('fixture.actor')::uuid$$;
      create table public.customers(company_id uuid,internal_id text,fields jsonb,location_key text,sales_rep_key text);
      create table eva_sync.publication_pilot (company_id uuid,source text,run_id uuid,published_at timestamptz,result jsonb);
      create table eva_sync.invoices(company_id uuid,internal_id text,payload jsonb);
      create table eva_sync.open_balance_seen(company_id uuid,internal_id text,source text,last_seen_run uuid);
      create function private.legacy_route_date(text) returns date language sql as $$select nullif($1,'')::date$$;
      create function eva_sync.ev_numeric(text) returns numeric language sql as $$select $1::numeric$$;
      create function eva_sync.document_excluded(uuid,text,text) returns boolean language sql as $$select false$$;
      create function private.eva_employee_permissions(uuid,uuid) returns table(workspace text) language sql as $$
        select case when $2='00000000-0000-0000-0000-000000000003' then 'driver' else 'collections' end
        where $1='00000000-0000-0000-0000-000000000001'
      $$;
      create function private.eva_employee_customer_keys(uuid,uuid,text,text) returns boolean language sql as $$
        select $1='00000000-0000-0000-0000-000000000001' and $3='nj' and $2='00000000-0000-0000-0000-000000000002'
      $$;
      insert into public.customers values
        ('00000000-0000-0000-0000-000000000001','buyer','{"Company Name":"Buyer","Terms":"Net 30"}','nj','staff'),
        ('00000000-0000-0000-0000-000000000001','inactive','{"CAD Territory":" Inactivo - FD "}','nj','staff'),
        ('00000000-0000-0000-0000-000000000001','new','{}','nj','staff'),
        ('00000000-0000-0000-0000-000000000001','elsewhere','{}','ny','staff');
      insert into eva_sync.publication_pilot values ('00000000-0000-0000-0000-000000000001','openInvoices',
        '00000000-0000-0000-0000-000000000004',now(),'{"completeness_verified":true}');
      insert into eva_sync.invoices
        select company_id, 'invoice-'||n,jsonb_build_object('customer_id','buyer','currency','USD','status','Open',
          'created_at',(now() at time zone 'America/New_York')::date-20,
          'due_date',(now() at time zone 'America/New_York')::date+10,'amount_remaining',1000)
        from eva_sync.publication_pilot cross join generate_series(1,5) n;
      insert into eva_sync.open_balance_seen
        select i.company_id,i.internal_id,p.source,p.run_id from eva_sync.invoices i join eva_sync.publication_pilot p using(company_id);
    `);
    const file=name=>readFile(new URL("../"+name,import.meta.url),"utf8");
    await db.exec(await file("diagnostics/eva-financial-score-preflight.sql"));
    await db.exec(await file("supabase/migrations/20261216140000_eva_financial_score.sql"));
    await db.exec(await file("diagnostics/eva-financial-score-verify.sql"));
    const company="00000000-0000-0000-0000-000000000001";
    const actor=who=>db.query("select set_config('fixture.actor',$1,false)",["00000000-0000-0000-0000-00000000000"+who]);
    const read=async(customer=null,state="active")=>(await db.query("select public.eva_score_read($1,$2,$3) result",[company,customer,state])).rows[0].result;
    const run=async()=>{await db.query("select public.eva_score_enqueue($1)",[company]);return db.query("select public.eva_score_process($1)",[company]);};
    await actor(2);
    await run();
    assert.equal((await read("buyer")).rows[0].points,100);
    assert.equal((await read("buyer")).rows[0].metrics.confidence,35);
    assert.equal((await read()).matched,2);
    assert.equal((await read(null,"inactive")).rows[0].internal_id,"inactive");
    assert.equal((await read("new")).rows[0].points,null);
    assert.equal((await read("elsewhere")).rows.length,0);
    await db.exec("update eva_sync.invoices set payload=jsonb_set(payload,'{due_date}',to_jsonb(((now() at time zone 'America/New_York')::date-130)::text))");
    await run();
    assert.equal((await read("buyer")).rows[0].points,0);
    assert.equal((await read("buyer")).history[0].score,100);
    await db.exec("update eva_sync.publication_pilot set result='{}'");
    await run();
    assert.equal((await read("buyer")).rows[0].points,null);
    assert.equal((await read("buyer")).rows[0].metrics.open,5000);
    await actor(3);
    await assert.rejects(read("buyer"),/fuera de tu acceso/);
    await db.exec(await file("diagnostics/eva-financial-score-revert.sql"));
    assert.equal((await db.query("select count(*)::int n from private.eva_score_history")).rows[0].n,4);
  }finally{await db.close();}
});
