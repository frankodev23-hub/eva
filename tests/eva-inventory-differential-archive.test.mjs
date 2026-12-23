import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const sql = (name) => readFile(new URL("../supabase/migrations/"+name+".sql",import.meta.url),"utf8");

test("complete inventory archive deduplicates payloads, retains absences and rejects changed replays",async()=>{
 const db=new PGlite();
 const company=randomUUID(),holder=randomUUID();
 try{
  await db.exec(`create role anon; create role authenticated; create role service_role;
   create schema private; create schema eva_compact; create table companies(id uuid primary key);
   insert into companies values('${company}');
   create function public.ev_stage_authorize(uuid) returns void language plpgsql as
    'begin if $1<>''${company}''::uuid then raise insufficient_privilege; end if; end';
   create function eva_compact.capacity() returns jsonb language sql as
    'select jsonb_build_object(''state'',coalesce(current_setting(''eva.test_capacity'',true),''normal''))';`);
  const foundation=await sql("20261208010000_ev_sync_foundation");
  await db.exec(foundation.slice(0,foundation.indexOf("create table eva_sync.customers"))+"commit;");
  await db.exec(foundation.slice(foundation.indexOf("create table eva_sync.inventory"),foundation.indexOf("create table eva_sync.customer_balances")));
  await db.exec(`drop index eva_sync.ev_one_active_run;
   alter table eva_sync.sync_runs add column stage_manifest text;
   create table eva_sync.scheduler_pilot(company_id uuid,lease_id uuid,expires_at timestamptz);
   insert into eva_sync.scheduler_pilot values('${company}','${holder}',now()+interval '1 hour');
   create table eva_sync.publication_pilot(company_id uuid,source text,run_id uuid,result jsonb,
    published_at timestamptz default clock_timestamp(),primary key(company_id,source));
   create table eva_sync.publication_history(like eva_sync.publication_pilot);
   create function eva_sync.record_test_publication() returns trigger language plpgsql as
    'begin insert into eva_sync.publication_history select new.*; return new; end';
   create trigger copy_receipt after insert or update on eva_sync.publication_pilot
    for each row execute function eva_sync.record_test_publication();`);
  await db.exec(await sql("20261216191000_eva_inventory_differential_archive"));
  await db.exec(await sql("20261216195000_eva_inventory_grouped_publication"));
  const engine=await sql("20261223032000_eva_financial_receipts");
  await db.exec("do $install$ declare orig text; ddl text; begin "+engine.slice(engine.indexOf(" -- Reuse the exact coverage delta"),engine.indexOf("-- Compact Sales Details")));
  const query=async(text,params=[])=>(await db.query(text,params)).rows;
  const [{expected_headers:headers}]=await query("select expected_headers from eva_sync.sync_sources where source='inventory'");
  const row=(id,qty)=>Object.assign(Object.fromEntries(headers.map(key=>[key,""])),{
   item_id:String(id),location_id:"9",quantity_on_hand:String(qty),
  });
  const publish=async(rows,attempt=randomUUID(),opened=new Date(),total=rows.length,user=company,lease=holder)=>(
   await query("select public.eva_inventory_publish_complete($1,$2,$3,$4,$5,$6,$7) result",
    [user,lease,attempt,opened,total,"a".repeat(64),JSON.stringify(rows)])
  )[0].result;
  const initial=Array.from({length:20603},(_,i)=>row(i+1,1));
  const firstStart=performance.now();
  const first=await publish(initial);
  const firstMs=Math.round(performance.now()-firstStart);
  assert.equal(first.new_rows,20603);
  const last=initial.slice(0,-1);
  last[0]=row(1,12);
  const id=randomUUID(),opened=new Date();
  const nextStart=performance.now();
  const second=await publish(last,id,opened);
  console.log(JSON.stringify({inventoryRows:initial.length,archiveInitializationMs:firstMs,
   differentialPublicationMs:Math.round(performance.now()-nextStart)}));
  assert.equal(second.modified_rows,1);
  assert.equal(second.unchanged_rows,20601);
  assert.equal(second.missing_retained,1);
  assert.equal(second.completeness_verified,false);
  assert.equal((await publish(last,id,opened)).reused,true);
  await assert.rejects(publish([row(1,99)],id,opened),/replay differs/);
  await assert.rejects(publish([row(1,1),row(1,1)]),{code:"23505"});
  await assert.rejects(publish([row(1,1)],randomUUID(),new Date(),2),/source counter/);
  await assert.rejects(publish([row(1,1)],randomUUID(),new Date(Date.now()-600001)),/stale/);
  await assert.rejects(publish([row(1,1)],randomUUID(),new Date(),1,company,randomUUID()),{code:"42501"});
  await assert.rejects(publish([row(1,1)],randomUUID(),new Date(),1,randomUUID()),{code:"42501"});
  await db.exec("set eva.test_capacity='stop'");
  await assert.rejects(publish([row(1,1)]),/Capacity stop/);
  const [counts]=await query(`select
   (select count(*)::int from eva_sync.inventory) inventory,
   (select count(*)::int from eva_sync.staging_rows) staging,
   (select count(*)::int from private.eva_inventory_payload_versions) versions,
   (select count(*)::int from private.eva_inventory_capture_archive) captures`);
  assert.deepEqual(counts,{inventory:20603,staging:0,versions:20604,captures:2});
  const [archive]=await query("select previous_run,jsonb_array_length(membership_delta) deltas from private.eva_inventory_capture_archive where run_id=$1",[id]);
  assert.equal(archive.previous_run,first.run_id);
  assert.equal(archive.deltas,2);
  const restored=await query(`with history as (
    select d.change,a.opened_at from private.eva_inventory_capture_archive a
    cross join lateral jsonb_array_elements(a.membership_delta) d(change)
   ), latest as (
    select distinct on (change->>0,change->>1) change from history order by change->>0,change->>1,opened_at desc
   )
   select count(*)::int count,count(*) filter(where v.payload->>'quantity_on_hand'='12')::int modified
   from latest l join private.eva_inventory_payload_versions v on v.fingerprint=decode(l.change->>2,'hex')
   where l.change->>2 is not null`);
  assert.deepEqual(restored,[{count:20602,modified:1}]);
 }finally{await db.close();}
});
