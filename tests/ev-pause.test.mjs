import test from 'node:test';
import assert from 'node:assert/strict';
import {installBackground} from '../integrations/netsuite-browser/ev-background.mjs';
test('pause persists during active turn and finishes without starting another',async()=>{
 const a={url:'https://tqeufbxwkjnrkdsfnvcf.supabase.co',company:'11111111-1111-4111-8111-111111111111',token:'token',key:'key',refresh:'refresh',expires:Date.now()/1000+3600};
 const data={evBackground:{enabled:true,due:{},log:[]},evBackgroundAuth:a};
 let alarm,release,entered;const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r);
 const storage={get:async k=>({[k]:data[k]}),set:async v=>Object.assign(data,v),remove:async k=>delete data[k],setAccessLevel:async()=>{}};
 globalThis.chrome={storage:{local:storage,session:{...storage,remove:async()=>{}}},alarms:{get:async()=>({periodInMinutes:.5}),onAlarm:{addListener:f=>alarm=f}},runtime:{getManifest:()=>({version:'2.0.0'}),onStartup:{addListener(){}},onInstalled:{addListener(){}}}};
 globalThis.fetch=async()=>new Response('true');
 const command=installBackground(async()=>{throw Error('unexpected download');},async()=>{entered();await gate;return false;});
 alarm({name:'ev-sync-pilot'});await started;
 const result=await command({type:'eva-background-pause',controlAuth:a});assert.equal(result.pausePending,true);assert.equal(data.evBackground.enabled,true);assert.equal(data.evBackground.pausePending,true);assert.ok(data.evBackgroundAuth);
 release();for(let i=0;i<100&&(await command({type:'eva-background-status',controlAuth:a})).running;i++)await new Promise(r=>setTimeout(r,5));
 assert.equal(data.evBackground.enabled,false);assert.equal(data.evBackground.pausePending,false);assert.equal(data.evBackgroundAuth,undefined);
});
