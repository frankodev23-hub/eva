import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {PGlite} from "@electric-sql/pglite";

const company="32a84624-e9e4-45da-af42-e9446f8f45a9",holder="00000000-0000-4000-8000-000000000001";
const run="00000000-0000-4000-8000-000000000002",attempt="00000000-0000-4000-8000-000000000003";
const factors=[["ontime",30],["overdue",20],["age",15],["history",15],["trend",10],["promises",5],["incidents",5]];
const declarations=`
create role anon; create role authenticated; create role service_role;
create schema private; create schema eva_sync;
create table private.eva_intelligence_policies(company_id uuid,model text,version integer,approved_at timestamptz,rules jsonb);
create table private.eva_score_policy(version integer,settings jsonb);
create table private.eva_intelligence_snapshots(company_id uuid,model text,policy_version integer);
create table private.eva_score_current(company_id uuid,policy_version integer,metrics jsonb);
create table eva_sync.publication_pilot(company_id uuid,source text,run_id uuid,published_at timestamptz,result jsonb);
create table eva_sync.publication_history(like eva_sync.publication_pilot);
create table private.eva_open_cert_attempts(company_id uuid,id uuid,holder uuid,run_id uuid,published_at timestamptz,
  finished_at timestamptz,documents integer,evidence jsonb,documentary_fingerprints jsonb,protected_documents jsonb,reasons text[],
  certified_at timestamptz,attestation jsonb);
create function public.ev_stage_authorize(uuid) returns void language sql as $$select null::void$$;
create function private.eva_open_cert_lease(uuid,uuid) returns boolean language sql as $$select $1='${company}' and $2='${holder}'$$;
create function private.eva_open_cert_cad(uuid) returns boolean language sql as $$select $1='${company}'$$;
create function public.eva_admin_can_view_sync(uuid) returns boolean language sql as $$select current_setting('test.admin',true)='on'$$;
create function private.eva_documentary_absences_resolved(uuid,uuid,timestamptz,jsonb,jsonb) returns boolean
language sql as $$select $4->>'missing_retained'='0'$$;
create function public.eva_score_v2_step(uuid,uuid,integer) returns integer language plpgsql as $$
begin
 if current_setting('test.fail_cycle',true)='on' then raise exception 'forced score failure'; end if;
 if not exists(select from private.eva_intelligence_policies where company_id=$1 and approved_at is not null) then
   raise exception 'step called before approval';
 end if;
 return 1;
end $$;
insert into private.eva_score_policy values(1,'${JSON.stringify({factors})}');
insert into private.eva_intelligence_policies values('${company}','financial',2,null,
 '${JSON.stringify({factors,minimum_documents:5,minimum_coverage:35,maximum_capture_hours:48,allow_reconciled_provisional:true})}');
insert into eva_sync.publication_pilot values('${company}','openInvoices','${run}',now(),'{"rows":1,"missing_retained":0,"completeness_verified":false}');
insert into eva_sync.publication_history select * from eva_sync.publication_pilot;
insert into private.eva_open_cert_attempts
select company_id,'${attempt}','${holder}',run_id,published_at,now(),1,
 (select jsonb_agg(jsonb_build_object('report',id,'total',1,'hash',repeat('a',64)) order by n)
   from unnest(array[2895,2883,2883,2895]) with ordinality x(id,n)),
 (select jsonb_agg(jsonb_build_object('report',id,'raw_sha256',repeat('a',64),'documents_sha256',repeat('b',64)) order by n)
   from unnest(array[2895,2883,2883,2895]) with ordinality x(id,n)),
 '[]',array['independent_attestation_pending'],null,null from eva_sync.publication_pilot;
`;
const migration=()=>readFile(new URL("../supabase/migrations/20261216182000_eva_documentary_automation.sql",import.meta.url),"utf8");
const cycle=`select public.eva_documentary_score_cycle('${company}','${holder}',35) n`;

test("automatic activation rejects missing proof then commits once with its source run",async()=>{
 const db=new PGlite();
 try{
   await db.exec(declarations);
   await db.exec(await migration());
   const count=async()=>(await db.query(cycle)).rows[0].n;
   await db.exec("update eva_sync.publication_pilot set result=jsonb_set(result,'{missing_retained}','1')");
   assert.equal(await count(),0);
   await db.exec("update eva_sync.publication_pilot set result=jsonb_set(result,'{missing_retained}','0'); update private.eva_open_cert_attempts set evidence=jsonb_set(evidence,'{0,total}','2')");
   assert.equal(await count(),0);
   await db.exec("update private.eva_open_cert_attempts set evidence=jsonb_set(evidence,'{0,total}','1');set test.fail_cycle='on'");
   await assert.rejects(count(),/forced score failure/);
   const policy=async()=>(await db.query("select approved_at,rules from private.eva_intelligence_policies")).rows[0];
   assert.equal((await policy()).approved_at,null);
   await db.exec("reset test.fail_cycle");
   assert.equal(await count(),1);
   const activation=await policy();
   assert.equal(activation.rules.activation_run_id,run);
   assert.equal(await count(),1);
   assert.deepEqual(await policy(),activation);
   assert.equal((await db.query("select result->>'completeness_verified' AS complete from eva_sync.publication_pilot")).rows[0].complete,"false");
 }finally{await db.close();}
});

test("rejections finalize a lease-owned attempt and remain restricted in the monitor",async()=>{
 const db=new PGlite();
 try{
   await db.exec(declarations);
   await db.exec(await migration());
   await db.exec("update private.eva_open_cert_attempts set run_id=null,finished_at=null");
   const reject=async()=>(await db.query("select public.eva_documentary_reject($1,$2,$3,$4) stored",
     [company,holder,attempt,JSON.stringify({message:"TOTAL difiere",documents:[{id:"11"}]})])).rows[0].stored;
   assert.equal(await reject(),true);
   assert.equal(await reject(),false);
   assert.equal((await db.query(cycle)).rows[0].n,0);
   await assert.rejects(db.query("select public.eva_documentary_status($1)",[company]),error=>error.code==="42501");
   await db.exec("set test.admin='on'");
   const status=(await db.query("select public.eva_documentary_status($1) status",[company])).rows[0].status;
   assert.equal(status.last_rejection.message,"TOTAL difiere");
   assert.equal(status.last_valid,null);
   assert.equal(status.activated_at,null);
 }finally{await db.close();}
});

if(process.env.EVA_DOCUMENTARY_PG_TEST_PORT){
 test("independent PostgreSQL sessions serialize the first score cycle",async()=>{
   const exec=promisify(execFile);
   const args=["-X","-qAt","-v","ON_ERROR_STOP=1","-h","127.0.0.1","-p",process.env.EVA_DOCUMENTARY_PG_TEST_PORT,"-U","eva_test","-d","postgres"];
   const psql=(sql)=>exec(process.env.EVA_DOCUMENTARY_PSQL??"psql",[...args,"-c",sql]).then(result=>result.stdout.trim());
   await psql(declarations+await migration());
   const locking=psql(`begin; select pg_advisory_xact_lock(hashtextextended('${company}:score-v2',0)); select pg_sleep(2); ${cycle}; commit;`);
   for(let i=0;i<30;i++){
     if(await psql("select count(*) from pg_locks where locktype='advisory' and granted")==="1")break;
     await new Promise(r=>setTimeout(r,40));
   }
   assert.equal(await psql(cycle),"0");
   assert.match(await locking,/1$/);
   assert.equal(await psql("select rules->>'activation_run_id' from private.eva_intelligence_policies"),run);
 });
}
