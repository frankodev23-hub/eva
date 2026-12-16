import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('calendar cycles use purchase dates, preserve leap dates and restart after three empty months', async () => {
  const db=new PGlite();
  try {
    await db.exec('create schema private; create role anon; create role authenticated; create role service_role;');
    await db.exec(await readFile(new URL('../supabase/migrations/20261216207000_eva_financial_activity_calendar.sql',import.meta.url),'utf8'));
    const activity=async(days,reference)=>(await db.query(
      'select state, first_purchase::text, last_purchase::text, effective_start::text, inactive_on::text from private.eva_financial_activity($1::date[],$2::date)',
      [days,reference])).rows[0];
    assert.equal((await activity([], '2026-12-16')).state,'insufficient');
    assert.equal((await activity(['2026-03-31'], '2026-06-30')).state,'new');
    assert.equal((await activity(['2026-03-31'], '2026-07-01')).state,'inactive');
    const resumed=await activity(['2026-02-11','2026-03-31','2026-08-05','2026-08-05','2026-09-01'],'2026-09-16');
    assert.equal(resumed.state,'reactivated');
    assert.equal(resumed.effective_start,'2026-08-05');
    assert.equal(resumed.last_purchase,'2026-09-01');
    assert.equal((await activity(['2028-02-29'],'2028-06-01')).inactive_on,'2028-06-01');
    const continuous=Array.from({length:15},(_,idx)=>new Date(Date.UTC(2025,idx+10,5)).toISOString().slice(0,10));
    assert.equal((await activity(continuous,'2026-12-16')).effective_start,'2025-12-16');
  } finally { await db.close(); }
});
