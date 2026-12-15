import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("commercial staging retirement requires a live checkpoint and an exact retained backup", async () => {
  const db = new PGlite();
  const c = "10000000-0000-0000-0000-000000000001";
  const old = "10000000-0000-0000-0000-000000000002";
  const backup = "10000000-0000-0000-0000-000000000003";
  const committed = "10000000-0000-0000-0000-000000000004";
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema eva_sync; create schema eva_compact;
      create table eva_sync.scheduler_pilot(company_id uuid, expires_at timestamptz);
      create table eva_sync.sync_runs(company_id uuid, id uuid, job_id uuid, source text,
        started_at timestamptz, finished_at timestamptz, status text, stage_manifest text,
        expected_rows bigint, received_rows bigint, primary key(company_id,id));
      create table eva_sync.sync_jobs(company_id uuid,id uuid,mode text,date_from date,date_to date);
      create table eva_sync.staging_rows(company_id uuid, run_id uuid, row_key jsonb, payload jsonb,
        primary key(company_id,run_id,row_key));
      create table eva_sync.sync_batches(company_id uuid,run_id uuid,batch_no integer,row_count integer,payload_sha256 text,
        primary key(company_id,run_id,batch_no));
      create table eva_sync.sync_checkpoints(company_id uuid, run_id uuid);
      create table eva_compact.sales_minute_profile(company_id uuid, run_id uuid);
      create table eva_compact.sales_live_checkpoint(company_id uuid,run_id uuid,baseline_run uuid,priority_run uuid);
      create table eva_sync.maintenance_history(started_at timestamptz,finished_at timestamptz,duration_ms bigint,
        status text,candidates integer,removed_rows integer,details jsonb,errors jsonb,expired_records integer);
      insert into eva_sync.sync_runs
      select '${c}',v.id,v.id,'salesDetails',now()-v.age,now()-v.age,'validated',repeat('a',64),2,2
      from (values ('${old}'::uuid,interval '48 hours'),('${backup}',interval '12 hours'),
        ('${committed}',interval '10 hours')) v(id,age);
      insert into eva_sync.sync_jobs select company_id,id,'modified','2026-12-15','2026-12-15' from eva_sync.sync_runs;
      insert into eva_sync.sync_batches select company_id,id,0,2,repeat('b',64) from eva_sync.sync_runs;
      insert into eva_sync.staging_rows
      select '${c}',id,jsonb_build_array(1,n),jsonb_build_object('amount',n)
      from eva_sync.sync_runs cross join generate_series(1,2) n where id<>'${committed}';
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261216186000_eva_retire_backed_commercial_staging.sql",import.meta.url),"utf8"));
    const retire = async () => (await db.query("select eva_sync.retire_backed_sales_staging($1,$2,$3,$4) as n",
      [c,old,backup,committed])).rows[0].n;
    assert.equal(await retire(),0,"unpublished manifest");
    await db.query("insert into eva_compact.sales_live_checkpoint values($1,$2,null,null)",[c,committed]);
    await db.query("insert into eva_sync.scheduler_pilot values($1,now()+interval '3 minutes')",[c]);
    assert.equal(await retire(),0,"active turn");
    await db.exec("delete from eva_sync.scheduler_pilot");
    await db.query("insert into eva_sync.sync_checkpoints values($1,$2)",[c,old]);
    assert.equal(await retire(),0,"checkpoint protection");
    await db.exec("delete from eva_sync.sync_checkpoints");
    await db.query("update eva_sync.sync_batches set payload_sha256=repeat('c',64) where run_id=$1",[committed]);
    assert.equal(await retire(),0,"equal run manifest cannot override different server batch proof");
    await db.query("update eva_sync.sync_batches set payload_sha256=repeat('b',64) where run_id=$1",[committed]);
    await db.query("update eva_sync.staging_rows set payload='{}' where run_id=$1 and row_key='[1,1]'",[backup]);
    assert.equal(await retire(),0,"backup with differing payload");
    await db.query("update eva_sync.staging_rows set payload='{\"amount\":1}' where run_id=$1 and row_key='[1,1]'",[backup]);
    assert.equal(await retire(),2);
    assert.equal(await retire(),0,"repeat is idempotent");
    assert.deepEqual((await db.query("select distinct run_id from eva_sync.staging_rows")).rows,[{run_id:backup}]);
    assert.equal((await db.query("select count(*)::int as n from eva_sync.sync_runs")).rows[0].n,3);
    assert.equal((await db.query("select count(*)::int as n from eva_sync.maintenance_history")).rows[0].n,1);
    assert.equal((await db.query("select has_function_privilege('authenticated','eva_sync.retire_backed_sales_staging(uuid,uuid,uuid,uuid)','execute') as allowed")).rows[0].allowed,false);
  } finally {
    await db.close();
  }
});
