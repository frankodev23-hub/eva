import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canRetryCommercialPublish, canResumeCommercialCapture, publishWithFreshCommercialLease, readJson} from '../integrations/netsuite-browser/ev-session.mjs';

test('commercial publication retries only transient SQL rollbacks', async () => {
 for (const code of ['55P03', '40001', '40P01', 'P0001', '57014', '42501']) {
  const error = await readJson(new Response(JSON.stringify({code, message:'test'}), {status:400}),
   'eva_sales_live_publish').catch(value=>value);
  assert.equal(error.code, code);
  assert.equal(canRetryCommercialPublish(error), ['55P03', '40001', '40P01'].includes(code), code);
 }
 assert.equal(canRetryCommercialPublish(new Error('connection lost')), false);
});
test('a staged commercial capture can be reused only for the same recent authorized window', () => {
 const window={from:'2026-12-15',to:'2026-12-15',mode:'historical',opened_at:'2026-12-15T17:40:00Z'};
 const saved={company:'cad',runId:'staged',window};
 const now=Date.parse('2026-12-15T17:42:00Z');
 assert.equal(canResumeCommercialCapture(saved,'cad',window,now),true);
 assert.equal(canResumeCommercialCapture(saved,'other',window,now),false);
 assert.equal(canResumeCommercialCapture(saved,'cad',{...window,mode:'modified'},now),false);
 assert.equal(canResumeCommercialCapture(saved,'cad',{...window,priority:true},now),false);
 assert.equal(canResumeCommercialCapture(saved,'cad',window,now+8*60000),false);
});
test('commercial publication suppresses heartbeat until the locked RPC finishes', async () => {
 const events=[];
 const settings={
  suspend:()=>events.push('suspend'),
  renew:async()=>events.push('renew'),
  publish:async()=>{events.push('publish');throw Error('SQL rollback');},
  resume:()=>events.push('resume'),
 };
 await assert.rejects(publishWithFreshCommercialLease(settings), /SQL rollback/);
 assert.deepEqual(events,['suspend','renew','publish','resume']);
 events.length=0;
 await assert.rejects(publishWithFreshCommercialLease({...settings,renew:async()=>{throw Error('lease lost');}}), /lease lost/);
 assert.deepEqual(events,['suspend','resume']);
});