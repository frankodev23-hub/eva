import test from 'node:test';
import assert from 'node:assert/strict';
import {installBackground} from '../integrations/netsuite-browser/ev-background.mjs';
test('upgrade existing one-minute alarm to thirty seconds',async()=>{
 const calls=[];const event={addListener(){}};
 globalThis.chrome={alarms:{get:async()=>({periodInMinutes:1}),create:async(...args)=>calls.push(args),onAlarm:event},runtime:{onStartup:event,onInstalled:event}};
 installBackground(()=>{throw Error('unexpected download')});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(calls,[['ev-sync-pilot',{periodInMinutes:0.5}]]);
});
