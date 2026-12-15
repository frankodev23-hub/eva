import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("KPI refresh prioritizes only stale months and yields to synchronization", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create schema eva_compact;
      create schema eva_sync;
      create table eva_sync.scheduler_pilot(expires_at timestamptz);
      create table eva_compact.reporting_indexed_months(company_id uuid, month_start date, built_at timestamptz);
      create table eva_compact.kpi_typed_month (like eva_compact.reporting_indexed_months);
      create table eva_compact.kpi_month_generation (like eva_compact.reporting_indexed_months, exclusions jsonb);
      create table eva_compact.kpi_retry(company_id uuid, task text, retry_at timestamptz, error_code text, primary key(company_id,task));
      create table eva_compact.kpi_common_result(company_id uuid, slot text, first_day date, last_day date, generation jsonb);
      create table eva_compact.work_log(task text);
      insert into eva_compact.reporting_indexed_months values
        ('00000000-0000-0000-0000-000000000001','2026-11-01','2026-12-01Z'),
        ('00000000-0000-0000-0000-000000000001','2026-12-01','2026-12-13Z');
      insert into eva_compact.kpi_typed_month select * from eva_compact.reporting_indexed_months;
      insert into eva_compact.kpi_month_generation
        select company_id,month_start,case when month_start='2026-12-01' then built_at-interval '1 hour' else built_at end,'[]'
        from eva_compact.reporting_indexed_months;
      create function eva_compact.kpi_exclusions(uuid,date,date) returns jsonb language sql as 'select ''[]''::jsonb';
      create function eva_compact.kpi_generation(uuid,date,date) returns jsonb language sql as 'select ''[]''::jsonb';
      create function eva_compact.kpi_archive_free(uuid) returns boolean language sql as 'select true';
      create function eva_compact.kpi_common_ranges()
      returns table(company_id uuid,slot text,lo date,hi date) language sql as
        'select ''00000000-0000-0000-0000-000000000001''::uuid,''current'',''2026-12-01''::date,''2026-12-13''::date';
      create function eva_compact.kpi_build_month(uuid,date) returns void language sql as $$
        update eva_compact.kpi_month_generation g set built_at=i.built_at
        from eva_compact.reporting_indexed_months i where (g.company_id,g.month_start)=($1,$2)
          and (i.company_id,i.month_start)=($1,$2);
        insert into eva_compact.work_log values($2::text);
      $$;
      create function eva_compact.kpi_fill_result(uuid,text,date,date) returns boolean language sql as $$
        insert into eva_compact.kpi_common_result values($1,$2,$3,$4,'[]');
        insert into eva_compact.work_log values($2);
        select true;
      $$;
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261213213000_eva_kpi_month_priority.sql",import.meta.url),"utf8"));
    const next = async () => (await db.query("select eva_compact.kpi_prepare_next() status")).rows[0].status;
    await db.exec("insert into eva_sync.scheduler_pilot values(clock_timestamp()+interval '1 minute')");
    assert.equal(await next(),"busy");
    await db.exec("delete from eva_sync.scheduler_pilot");
    assert.equal(await next(),"completed");
    assert.deepEqual((await db.query("select task from eva_compact.work_log")).rows,[{task:"2026-12-01"}]);
    assert.equal(await next(),"completed");
    assert.equal(await next(),"idle");
    assert.deepEqual((await db.query("select task from eva_compact.work_log order by task")).rows,
      [{task:"2026-12-01"},{task:"current"}]);
  } finally {
    await db.close();
  }
});
