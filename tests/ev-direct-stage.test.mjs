import test from 'node:test';import assert from 'node:assert/strict';import {stageDirect} from '../integrations/netsuite-browser/ev-direct-stage.mjs';import {reports} from '../integrations/netsuite-browser/ev-csv.mjs';
const csv=(source,n,extra=[])=>{const h=[...reports[source].headers,...extra];return [h.join(','),...Array.from({length:n},(_,i)=>h.map(k=>reports[source].keys.includes(k)?String(i+1):'').join(','))].join('\n');};
const setup=()=>{const calls=[];return {calls,guard:async()=>{},rpc:async(name,args)=>{calls.push([name,args]);return {run_id:'run',reused:false};}};};
test('snapshot batches and finish',async()=>{const s=setup();await stageDirect({...s,source:'customers',window:{mode:'all'},csv:csv('customers',501)});assert.deepEqual(s.calls.map(c=>c[0]),['ev_stage_begin','ev_stage_batch','ev_stage_batch','ev_stage_finish']);assert.equal(s.calls[1][1].input_rows.length,500);assert.match(s.calls[0][1].manifest,/^[a-f0-9]{64}$/);});
test('payments remove extra fields; empty modified accepted',async()=>{const s=setup();const window={mode:'modified',from:'2026-12-09',to:'2026-12-09'};await stageDirect({...s,source:'payments',window,csv:csv('payments',1,['amount_paid','amount_remaining'])});assert.equal(s.calls[0][0],'ev_stage_begin_window');assert.equal(Object.hasOwn(s.calls[1][1].input_rows[0],'amount_paid'),false);const t=setup();await stageDirect({...t,source:'payments',window,csv:csv('payments',0)});assert.equal(t.calls.length,2);});
test('reject empty snapshot and malformed CSV before writes',async()=>{const s=setup();for(const input of [csv('customers',0),'invalid'])await assert.rejects(stageDirect({...s,source:'customers',window:{mode:'all'},csv:input}));assert.equal(s.calls.length,0);});
test('guard stops before finish',async()=>{const s=setup();let n=0;await assert.rejects(stageDirect({...s,guard:async()=>{if(++n===3)throw Error('lease lost');},source:'customers',window:{mode:'all'},csv:csv('customers',1)}),/lease lost/);assert.equal(s.calls.length,2);});

test('staging phase begins after validation and before the first RPC', async () => {
 const session = setup();
 let transitions = 0;
 const onStaging = () => {
  assert.equal(session.calls.length, 0);
  transitions++;
 };
 await assert.rejects(stageDirect({...session, source:'customers', window:{mode:'all'}, csv:'invalid', onStaging}));
 assert.equal(transitions, 0);
 await stageDirect({...session, source:'customers', window:{mode:'all'}, csv:csv('customers',1), onStaging});
 assert.equal(transitions, 1);
});

for (const [source, id] of [['items', 2876], ['inventory', 2877]]) {
 test(`saved search ${id} validates a complete ${source} capture before staging`, async () => {
  const session = setup();
  assert.equal(reports[source].id, id);
  await assert.rejects(stageDirect({...session, source, window:{mode:'all'}, csv:csv(source,0)}));
  assert.equal(session.calls.length, 0);
  await stageDirect({...session, source, window:{mode:'all'}, csv:csv(source,1)});
  assert.deepEqual(session.calls.map(([name]) => name), ['ev_stage_begin','ev_stage_batch','ev_stage_finish']);
 });
}

test('whitespace in territory cannot alternate open and incremental financial payloads',async()=>{
 for(const source of ['creditMemos','invoices']){
  const hashes=[];
  for(const territory of ['New Heaven ','New Heaven']){
   const headers=reports[source].headers;
   const input=[headers.join(','),headers.map(k=>k==='territory'?territory:k==='amount_remaining'?'38.17':k==='internal_id'?'00123':'').join(',')].join('\n');
   const session=setup();
   await stageDirect({...session,source,window:{mode:'modified',from:'2026-12-22',to:'2026-12-22'},csv:input});
   const row=session.calls[1][1].input_rows[0];
   assert.equal(row.territory,'New Heaven');assert.equal(row.internal_id,'00123');assert.equal(row.amount_remaining,'38.17');
   hashes.push(session.calls[0][1].manifest);
  }
  assert.equal(hashes[0],hashes[1]);
 }
});
