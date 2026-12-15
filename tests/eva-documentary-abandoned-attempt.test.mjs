import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("documentary claim closes a stale orphan without altering evidence, leases or the hourly schedule", async () => {
  const db = new PGlite();
  const company = "10000000-0000-0000-0000-000000000001";
  const other = "10000000-0000-0000-0000-000000000002";
  const holder = "10000000-0000-0000-0000-000000000003";
  const previous = "10000000-0000-0000-0000-000000000004";
  try {
    await db.exec(`
      create schema eva_sync;
      create schema private;
      create table eva_sync.scheduler_pilot(company_id uuid primary key, lease_id uuid, expires_at timestamptz);
      create table private.eva_open_cert_schedule(company_id uuid primary key, last_attempt timestamptz, forced boolean default false);
      create table private.eva_open_cert_attempts(id uuid default gen_random_uuid(), company_id uuid, holder uuid,
        run_id uuid, published_at timestamptz, started_at timestamptz default now(),
        finished_at timestamptz, reasons text[], evidence jsonb);
      create function public.ev_stage_authorize(uuid) returns void language plpgsql as $$
      begin if $1 <> '${company}'::uuid then raise insufficient_privilege; end if; end $$;
      insert into eva_sync.scheduler_pilot values ('${company}','${holder}',now()+interval '3 minutes');
      insert into private.eva_open_cert_schedule values ('${company}',now()-interval '20 minutes',false);
      insert into private.eva_open_cert_attempts(company_id,holder,started_at,run_id,evidence) values
        ('${company}','${previous}',now()-interval '21 minutes',null,null),
        ('${company}','${previous}',now()-interval '20 minutes',null,'{"stored":true}'),
        ('${company}','${previous}',now()-interval '19 minutes',gen_random_uuid(),'{"bound":true}'),
        ('${company}','${previous}',now()-interval '11 minutes',null,null),
        ('${company}','${holder}',now()-interval '18 minutes',null,null),
        ('${other}','${previous}',now()-interval '20 minutes',null,null);
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261216185000_eva_expire_abandoned_documentary_attempts.sql",import.meta.url),"utf8"));
    const claim = (id=holder, tenant=company) =>
      db.query("select public.eva_open_cert_claim($1,$2) as id",[tenant,id]);
    await assert.rejects(claim(holder,other), error=>error.code==="42501");
    assert.deepEqual((await claim(previous)).rows,[{id:null}]);
    assert.deepEqual((await claim()).rows,[{id:null}]);
    const {rows}=await db.query(`select finished_at is not null as ended, evidence
      from private.eva_open_cert_attempts where company_id=$1 order by started_at`,[company]);
    assert.deepEqual(rows.map(row=>row.ended),[true,true,false,false,false]);
    assert.equal(rows[0].evidence.diagnostic.code,"expired_unbound_attempt");
    assert.deepEqual(rows[1].evidence,{stored:true});
    assert.deepEqual(rows[2].evidence,{bound:true});
    await db.query("update private.eva_open_cert_schedule set last_attempt=now()-interval '61 minutes' where company_id=$1",[company]);
    assert.match((await claim()).rows[0].id,/^[0-9a-f-]{36}$/);
    await db.exec(await readFile(new URL("../diagnostics/eva-expire-abandoned-documentary-attempts-revert.sql",import.meta.url),"utf8"));
  } finally {
    await db.close();
  }
});
