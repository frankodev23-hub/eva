import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = await readFile(new URL('../supabase/migrations/20261210040000_ev_maintenance_1965.sql', import.meta.url), 'utf8');
const company = '00000000-0000-0000-0000-000000000001';
const run = number => `00000000-0000-0000-0000-${String(number).padStart(12, '0')}`;

test('EVA 1.9.65 applies twice and only deletes staging with valid coverage and evidence', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema eva_sync;
      create schema eva_compact;
      create schema cron;
      create table cron.job(jobid bigint primary key, jobname text, schedule text, database text, username text, command text, active boolean);
      insert into cron.job values (1, 'eva-ev-daily-maintenance', '17 8 * * *', current_database(), current_user,
        'select eva_sync.ev_daily_maintenance();', false);
      create function cron.alter_job(job_id bigint, schedule text default null, command text default null,
        database text default null, username text default null, active boolean default null)
        returns void language sql as $$ update cron.job set schedule = $2 where jobid = $1 $$;
      create table eva_sync.sync_jobs(company_id uuid, id uuid, mode text, status text, date_from date, date_to date);
      create function eva_sync.ev_history_retention_guard() returns trigger language plpgsql as
        $$ begin return new; end $$;
      create trigger ev_history_retention_guard before insert on eva_sync.sync_jobs
        for each row execute function eva_sync.ev_history_retention_guard();
      create table eva_compact.historical_jobs(date_from date constraint ev_retention_2025 check (date_from >= '2025-01-01'));
      create table eva_compact.historical_blocks(date_from date constraint ev_retention_2025 check (date_from >= '2025-01-01'));
      create table eva_compact.import_blocks(company_id uuid, source text,
        date_from date constraint ev_retention_2025 check (date_from >= '2025-01-01'), date_to date, row_count bigint);
      create table eva_sync.publication_history(id integer);
      create table eva_sync.sync_runs(company_id uuid, id uuid, job_id uuid, source text, status text,
        finished_at timestamptz, started_at timestamptz, stage_manifest text, expected_rows bigint, received_rows bigint);
      create table eva_sync.staging_rows(company_id uuid, run_id uuid, row_key text, primary key(company_id,run_id,row_key));
      create table eva_sync.sync_reconciliation(company_id uuid, run_id uuid, metric text, status text, expected bigint, observed bigint);
      create table eva_sync.publication_pilot(company_id uuid, source text, run_id uuid);
      create table eva_sync.sync_checkpoints(company_id uuid, run_id uuid);
      create function eva_sync.ev_staging_cleanup_candidates() returns table(company_id uuid,run_id uuid,source text,finished_at timestamptz)
        language sql as $$ select null::uuid,null::uuid,null::text,null::timestamptz where false $$;
      create function eva_sync.ev_daily_maintenance() returns jsonb language sql as $$ select '{}'::jsonb $$;
      create function public.ev_compact_history_queue_range(target_company uuid, window_from date, window_to date)
        returns table(plan_id uuid, date_from date, date_to date, pending_days bigint)
        language sql as $$ select null::uuid,null::date,null::date,null::bigint where false $$;
      create function public.ev_compact_history_control_range(target_company uuid,target_plan uuid,window_from date,window_to date,
        should_pause boolean default null) returns jsonb language sql as $$ select '{}'::jsonb $$;
      create function public.ev_stage_authorize(target_company uuid) returns void language plpgsql as $$ begin return; end $$;
    `);
    await db.query('update cron.job set command = $1', ['select 1']);
    await assert.rejects(db.exec(migration), /Expected exactly one accessible EVA cron job/);
    await db.exec('rollback');
    await db.query('update cron.job set command = $1', ['select eva_sync.ev_daily_maintenance();']);
    await db.exec(migration);
    await db.exec(migration);
    assert.deepEqual((await db.query('select jobid::integer,schedule,active from cron.job')).rows,
      [{jobid: 1, schedule: '*/5 * * * *', active: false}]);
    await assert.rejects(db.query("select * from public.ev_compact_history_queue_range($1,'2024-12-31','2025-01-01')", [company]),
      /Indica un período válido de días cerrados/);
    await assert.rejects(db.query("select public.ev_compact_history_control_range($1,$2,'2024-12-31','2025-01-01')", [company, run(1)]),
      /Rango inválido/);
    for (const id of [1, 2, 3, 4, 5, 6]) {
      const financial = id >= 5;
      const start = id === 4 ? '2024-01-01' : `2025-01-0${id}`;
      const end = id === 2 ? '2025-01-03' : start;
      await db.query('insert into eva_sync.sync_jobs values ($1,$2,$3,$4,$5,$6)',
        [company, run(id), financial ? 'incremental' : 'historical', financial ? 'succeeded' : 'failed', start, end]);
      await db.query(`insert into eva_sync.sync_runs values
        ($1,$2,$2,$3,$4,now()-interval '2 days',now()-interval '3 days','manifest',1,1)`,
        [company, run(id), financial ? 'payments' : 'salesOrders', financial ? 'validated' : 'failed']);
      await db.query('insert into eva_sync.staging_rows values ($1,$2,$3)', [company, run(id), 'test']);
    }
    await db.query(`insert into eva_compact.import_blocks values
      ($1,'salesOrders','2025-01-01','2025-01-01',0),
      ($1,'salesOrders','2025-01-02','2025-01-02',1),
      ($1,'salesOrders','2025-01-03','2025-01-03',0),
      ($1,'salesOrders','2025-01-03','2025-01-03',2)`, [company]);
    // Remove positive day 3 evidence for the first run, then show that full positive evidence restores eligibility.
    await db.exec("delete from eva_compact.import_blocks where row_count=2");
    assert.deepEqual((await db.query('select run_id from eva_sync.ev_staging_cleanup_candidates()')).rows, [{run_id: run(4)}]);
    await db.query("insert into eva_compact.import_blocks values ($1,'salesOrders','2025-01-03','2025-01-03',2)", [company]);
    await db.query(`insert into eva_sync.sync_runs values ($1,$2,$2,'payments','validated',now(),now(),'new',1,1);
    `, [company, run(7)]);
    await db.query("insert into eva_sync.publication_pilot values ($1,'payments',$2)", [company, run(7)]);
    await db.query("insert into eva_sync.sync_reconciliation values ($1,$2,'incremental_load_rows','matched',1,1)", [company, run(5)]);
    await db.exec(`insert into eva_sync.maintenance_history
      (started_at,finished_at,duration_ms,status,candidates,removed_rows,details,errors,expired_records)
      values (now()-interval '91 days',now(),0,'idle',0,0,'[]','[]',0)`);
    const result = (await db.query('select eva_sync.ev_daily_maintenance() as result')).rows[0].result;
    assert.equal(result.candidates, 4);
    assert.equal(result.removed_rows, 4);
    assert.equal(result.status, 'completed');
    assert.deepEqual((await db.query('select run_id from eva_sync.staging_rows order by run_id')).rows,
      [{run_id: run(1)}, {run_id: run(6)}]);
    const audit = (await db.query('select details,errors,expired_records from eva_sync.maintenance_history')).rows;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].expired_records, 1);
    assert.deepEqual(audit[0].errors, []);
    assert.ok(audit[0].details.every(entry => entry.company_id === company && entry.removed_rows === 1));
    assert.equal((await db.query("select has_function_privilege('authenticated','eva_sync.ev_daily_maintenance()','EXECUTE') as allowed")).rows[0].allowed, false);

    await db.query("insert into eva_sync.staging_rows values ($1,$2,'retry')", [company, run(4)]);
    await db.exec(`create function eva_sync.test_lock() returns trigger language plpgsql as
      $$ begin raise lock_not_available; end $$;
      create trigger test_lock before delete on eva_sync.staging_rows
      for each row execute function eva_sync.test_lock();`);
    const failure = (await db.query('select eva_sync.ev_daily_maintenance() as result')).rows[0].result;
    assert.equal(failure.removed_rows, 0);
    assert.equal(failure.status, 'error');
    const logged = (await db.query('select details,errors from eva_sync.maintenance_history order by id desc limit 1')).rows[0];
    assert.equal(logged.details[0].status, 'retry');
    assert.equal(logged.errors[0].sqlstate, '55P03');
    assert.equal((await db.query("select count(*)::integer as count from eva_sync.staging_rows where row_key='retry'")).rows[0].count, 1);
    await db.exec('drop trigger test_lock on eva_sync.staging_rows');
    assert.equal((await db.query('select eva_sync.ev_daily_maintenance() as result')).rows[0].result.removed_rows, 1);
  } finally {
    await db.close();
  }
});
