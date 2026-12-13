import test from 'node:test';
import assert from 'node:assert/strict';
import {buildEvUrl} from '../integrations/netsuite-browser/ev-csv.mjs';
import {parseDeletedRecords,syncDeletedRecords} from '../integrations/netsuite-browser/ev-deleted-records.mjs';

const headers='Date Deleted,Record Type,Name,Deleted By,Context,External ID';
const syntheticInvoice='INV-EVA-TEST-0001';
const evidence=`12/10/2026 4:31 pm,Invoice,Invoice #${syntheticInvoice},Test Operator,UI,`;

test('2890 uses its saved window and accepts evidence without inventing an ID',()=>{
 const url=new URL(buildEvUrl('deletedRecords','all'));
 assert.equal(url.searchParams.get('searchid'),'2890');
 assert.equal(url.pathname,'/app/common/search/searchresults.csv');
 assert.throws(()=>buildEvUrl('deletedRecords','historical'));
 const [row]=parseDeletedRecords(`${headers}\n${evidence}`);
 assert.equal(row.name,`Invoice #${syntheticInvoice}`);
 assert.equal(row.deleted_local,'2026-12-10T16:31:00');
 assert.equal(row.precision,'minute');
 assert.equal(row.internal_id,null);
 assert.equal(row.external_id,null);
});

test('malformed and truncated rows cannot produce evidence',()=>{
 assert.throws(()=>parseDeletedRecords(`${headers}\n${evidence.replace('12/10','02/30')}`),/Fecha/);
 assert.throws(()=>parseDeletedRecords(`${headers}\n${evidence.slice(0,-4)}`),/incompleta/);
 assert.throws(()=>parseDeletedRecords(`${headers}\n"12/10/2026 4:31 pm`),/truncado/);
 assert.throws(()=>parseDeletedRecords('Access denied'),/Encabezados/);
});

test('disabled feed never downloads and an empty export performs no transitions',async()=>{
 for(const enabled of [false,true]){
  const calls=[];
  const result=await syncDeletedRecords({rpc:async name=>{calls.push(name);return {enabled};},
   download:async request=>{calls.push(request.report);return {csv:headers};},guard:async()=>{},step:()=>{}});
  assert.deepEqual(calls,enabled?['ev_document_sync_plan','deletedRecords']:['ev_document_sync_plan']);
  if(!enabled)assert.equal(result.message,'integración documental desactivada');
 }
});

test('HTTP failures propagate and untyped plan replies are rejected before download',async()=>{
 const options={download:async()=>assert.fail('Unexpected download'),guard:async()=>{},step:()=>{}};
 for(const status of [401,403,404,503]){
  const error=Object.assign(Error(`HTTP ${status}`),{status});
  await assert.rejects(syncDeletedRecords({...options,rpc:async()=>{throw error;}}),e=>e===error);
 }
 for(const invalid of [null,{},[],[{enabled:false}],{enabled:0},{enabled:'false'}]){
  await assert.rejects(syncDeletedRecords({...options,rpc:async()=>invalid}),/respuesta inválida/);
 }
});

test('replays the saved window in bounded batches and retries after failed submission',async()=>{
 const rows=Array.from({length:205},(_,i)=>evidence.replace(syntheticInvoice,`INV${i+1}`));
 const options={download:async()=>({csv:[headers,...rows].join('\n')}),guard:async()=>{},step:()=>{}};
 await assert.rejects(syncDeletedRecords({...options,rpc:async(name)=>{if(name==='ev_document_sync_plan')return {enabled:true};throw Error('temporary');}}),/temporary/);
 const sizes=[];
 await syncDeletedRecords({...options,rpc:async (name,body)=>{
  if(name==='ev_document_sync_plan')return {enabled:true};
  sizes.push(body.capture.length);return {confirmed:0,review:body.capture.length};
 }});
 assert.deepEqual(sizes,[100,100,5]);
});
