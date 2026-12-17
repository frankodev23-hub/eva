import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {controls,get,delay,save} from '../scripts/eva-release.mjs';
test('CI exige los cuatro controles y rechaza fallos adicionales',()=>{
 const st=[{context:'netlify/cadimportinc/deploy-preview',state:'success'}];
 const runs=['Header rules','Redirect rules','Pages changed'].map((n,i)=>({name:n+' - cadimportinc',conclusion:i===2?'neutral':'success'}));
 assert(!controls([],[])); assert(!controls(st,runs.slice(1)));
 assert(controls(st,runs));assert(!controls(st,[...runs,{conclusion:'failure'}]));
});
test('400 detiene, 429 respeta segundos y fecha, espera acotada',async()=>{
 let i=0;const wait=[];
 const fetcher=async()=>++i===1?new Response('',{status:429,headers:{'retry-after':'2'}}):Response.json({ok:true});
 assert((await get('https://example.invalid','fixture',fetcher,n=>wait.push(n))).ok);
 assert.deepEqual(wait,[2000]);assert.equal(delay(new Date(5000).toUTCString(),1000),4000);
 for(const status of [400,429]){
   let calls=0;
   await assert.rejects(get('https://example.invalid','fixture',async()=>{calls++;return new Response('',{status,headers:{'retry-after':'90'}})}),new RegExp('HTTP '+status));
   assert.equal(calls,1);
 }
});
test('recibo idempotente y reanudable con escritura interrumpida',()=>{
 const dir=mkdtempSync(join(tmpdir(),'eva-verify-')),sha='a'.repeat(40);
 assert(save(dir,sha,{ci:false}));assert(!save(dir,sha,{ci:false}));
 writeFileSync(join(dir,sha+'.json.0.tmp'),'partial');
 assert(save(dir,sha,{ci:true}));assert.deepEqual(JSON.parse(readFileSync(join(dir,sha+'.json'))),{ci:true});
 assert.throws(()=>save(dir,'../x',{}));
});

test('204 renders the same guarded transaction for both directions without connecting',async()=>{
 const {database204}=await import('../scripts/eva-release.mjs');
 assert.throws(()=>database204('other'));
 const sql=database204('install');
 assert.equal(sql.replace("if 'install'='install'","if 'revert'='install'"),database204('revert'));
 assert.equal(sql.match(/^commit;$/gm)?.length,1);
 assert.equal(sql.match(/^begin;$/gm)?.length,1);
 for(const key of ['eva_behavior_reader_backup','eva_behavior_worker_backup','eva_queue_resume_backup','eva_client_scope','payment_behavior_version','Restore mismatch','pg_try_advisory_xact_lock'])assert(sql.includes(key));
 assert(!/drop table|drop column|drop .* cascade/i.test(sql));
});
