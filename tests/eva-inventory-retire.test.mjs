import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {test} from 'node:test';
test('inventory cleanup requires later coverage and a verified archive, which restores idempotently',async()=>{
const db=new PGlite();
  try {
    const c='00000000-0000-0000-0000-000000000001', r='00000000-0000-0000-0000-000000000002', n='00000000-0000-0000-0000-000000000003';
    await db.exec(`
     create schema eva_sync;
     create table eva_sync.sync_runs(company_id uuid,id uuid,source text,status text,job_id uuid,stage_manifest text,finished_at timestamptz,started_at timestamptz,expected_rows bigint,received_rows bigint);
     create table eva_sync.sync_jobs(company_id uuid,id uuid,mode text,status text);
     create table eva_sync.publication_history(company_id uuid,run_id uuid,source text);
     create table eva_sync.publication_pilot(company_id uuid,run_id uuid,source text);
     create table eva_sync.sync_reconciliation(company_id uuid,run_id uuid,metric text,status text,expected bigint,observed bigint);
     create table eva_sync.sync_checkpoints(company_id uuid,run_id uuid);
     create table eva_sync.inventory(company_id uuid,item_id text,location_id text,run_id uuid,payload jsonb);
     create table eva_sync.staging_rows(company_id uuid,run_id uuid,batch_no int,row_key jsonb,payload jsonb, primary key(company_id,run_id,row_key));
     create table eva_sync.maintenance_history(started_at timestamptz,finished_at timestamptz,duration_ms bigint,status text,candidates int,removed_rows int,details jsonb,errors jsonb,expired_records int);
     insert into eva_sync.sync_runs values ('${c}','${r}','inventory','validated','${r}',repeat('a',64),now()-interval '2 days',now()-interval '2 days',1,1),
     ('${c}','${n}','inventory','validated','${n}',repeat('b',64),now(),now(),1,1);
     insert into eva_sync.sync_jobs values ('${c}','${r}','all','succeeded');
     insert into eva_sync.publication_history values ('${c}','${r}','inventory'),('${c}','${n}','inventory');
     insert into eva_sync.publication_pilot values ('${c}','${n}','inventory');
     insert into eva_sync.sync_reconciliation values ('${c}','${r}','incremental_load_rows','matched',1,1);
     insert into eva_sync.staging_rows values ('${c}','${r}',0,'["one","x"]','{"amount":"1"}');
    `);
    await db.exec(await readFile(new URL('../diagnostics/eva-retire-backed-inventory-staging.sql',import.meta.url),'utf8'));
    const rows=(await db.query("select encode(convert_to(jsonb_build_array(batch_no,row_key,payload)::text,'UTF8'),'hex') line from eva_sync.staging_rows order by row_key")).rows;
    const hash=createHash('sha256').update(rows.map(x=>x.line+'\n').join('')).digest('hex');
    const clean=async(h=hash)=>(await db.query('select pg_temp.eva_retire_inventory_backup($1,$2,$3) n',[c,r,h])).rows[0].n;
    assert.equal(await clean(),0);
    await db.query("insert into eva_sync.inventory values($1,'one','x',$2,'{\"amount\":\"2\"}')",[c,n]);
    await assert.rejects(clean('0'.repeat(64)),/Archive does not match/);
    assert.equal(await clean(),1);
    assert.equal((await db.query("select count(*)::int n from eva_sync.inventory")).rows[0].n,1);
    assert.equal((await db.query("select count(*)::int n from eva_sync.sync_runs")).rows[0].n,2);
    assert.equal((await db.query("select sum(removed_rows)::int n from eva_sync.maintenance_history")).rows[0].n,1);
    await db.exec(await readFile(new URL('../diagnostics/eva-restore-inventory-staging-archive.sql',import.meta.url),'utf8'));
    await db.query('insert into pg_temp.eva_inventory_archive_input values($1)',[rows[0].line]);
    const restore=async()=>(await db.query('select pg_temp.eva_restore_inventory_archive($1,$2,$3) n',[c,r,hash])).rows[0].n;
    assert.equal(await restore(),1);
    assert.equal(await restore(),0);
  } finally {
    await db.close();
  }
});
