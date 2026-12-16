import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('historical import is idempotent, isolates authority and preserves ordinary rows and checkpoints', async () => {
  const db = new PGlite();
  const cid = '11111111-2222-4333-8444-555555555555';
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema private; create schema eva_sync; create schema eva_compact;
      create table public.companies(id uuid primary key, netsuite_account text, name text);
      insert into public.companies values('${cid}','5616726','CAD Import Inc');
      create table eva_sync.sync_sources(source text primary key,target_table text,key_fields text[],expected_headers text[],snapshot boolean);
      insert into eva_sync.sync_sources values('invoices','invoices','{internal_id}','{internal_id,customer_id,transaction_date,amount}',false);
      create table eva_sync.sync_jobs(company_id uuid,id uuid default gen_random_uuid(),source text,mode text,date_from date,date_to date,status text);
      create table eva_sync.sync_runs(company_id uuid,id uuid default gen_random_uuid(),job_id uuid,source text,started_at timestamptz,
        finished_at timestamptz,status text constraint sync_runs_status_check check(status in ('running','validated','published','failed','cancelled')),
        expected_rows integer,received_rows integer,bytes integer,charset text,stage_manifest text,unique(company_id,id,source));
      create table eva_sync.invoices(company_id uuid,run_id uuid,payload jsonb,
        internal_id text generated always as (payload->>'internal_id') stored,primary key(company_id,internal_id));
      create table eva_sync.customers(company_id uuid,internal_id text,primary key(company_id,internal_id));
      insert into eva_sync.customers values('${cid}','100');
      create table eva_sync.sync_checkpoints(company_id uuid,source text,covered_through date);
      insert into eva_sync.sync_checkpoints values('${cid}','invoices','2026-12-15');
      create table eva_sync.publication_pilot(company_id uuid,source text,run_id uuid);
      insert into eva_sync.publication_pilot values('${cid}','invoices','11111111-1111-4111-8111-111111111111');
      create function private.legacy_route_date(text) returns date language sql as 'select $1::date';
      create function eva_sync.document_excluded(uuid,text,text) returns boolean language sql as 'select $3 = ''4''';
      create function eva_compact.capacity() returns jsonb language sql as 'select ''{"state":"ok"}''::jsonb';
      insert into eva_sync.invoices values('${cid}',gen_random_uuid(),'{"internal_id":"2","customer_id":"100","transaction_date":"2026-01-01","amount":"55"}'),
        ('${cid}',gen_random_uuid(),'{"internal_id":"3","customer_id":"100","transaction_date":"2026-01-01","amount":"20"}');
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261216203000_eva_financial_history_backfill.sql', import.meta.url), 'utf8'));
    const rows = ['1','2','3','4','5'].map(internal_id => ({ internal_id, customer_id: internal_id === '5' ? '999' : '100', transaction_date: '2026-01-01', amount: '20' }));
    const invoke = async (input, digest) => {
      const json = JSON.stringify(input);
      const hash = createHash('sha256').update(json).digest('hex');
      const { rows: [r] } = await db.query(
        "select private.eva_load_financial_history($1,'invoices','2026-01-01','2026-01-31',$2,now(),300,$3,$4,$5) result",
        [cid, hash, input.length, json, digest ?? hash]);
      return r.result;
    };
    const result = await invoke(rows);
    assert.deepEqual([result.new,result.updated,result.identical,result.preserved,result.rejected], [1,0,1,1,2]);
    assert.equal((await invoke(rows)).reused, true);
    await assert.rejects(invoke(rows, '0'.repeat(64)), /Invalid historical financial manifest/);
    await assert.rejects(invoke([...rows, rows[0]]), /Duplicate historical financial key/);
    assert.equal((await db.query("select payload->>'amount' amount from eva_sync.invoices where internal_id='2'")).rows[0].amount, '55');
    assert.equal((await db.query("select covered_through::text as checkpoint_day from eva_sync.sync_checkpoints")).rows[0].checkpoint_day, '2026-12-15');
    assert.equal((await db.query("select run_id from eva_sync.publication_pilot")).rows[0].run_id, '11111111-1111-4111-8111-111111111111');
    assert.equal((await db.query("select has_function_privilege('authenticated','private.eva_load_financial_history(uuid,text,date,date,text,timestamptz,integer,integer,text,text)','execute') allowed")).rows[0].allowed, false);
  } finally {
    await db.close();
  }
});
