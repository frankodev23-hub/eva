import assert from "node:assert/strict";
import test from "node:test";
import {observedBalance} from "../app/observed-balance.ts";
import {backgroundSources,nextDue,nextBackgroundSource,financialTurn} from "../integrations/netsuite-browser/ev-scheduler.mjs";
const at="2026-12-22T19:00:00Z",now=Date.parse(at);
test("pending does not hide the actual observed amount or substitute zero",()=>{
 assert.equal(observedBalance(null,null,at,null,now),null);
 assert.equal(observedBalance(null,"",at,null,now),null);
 assert.equal(observedBalance(0,15,at,"USD",now).value,0);
 assert.equal(observedBalance(3,null,at,"EUR",now),null);
 assert.deepEqual(observedBalance(null,1203.23,at,null,now),{value:1203.23,date:now,provisional:true});
 assert.equal(observedBalance(-13.04,null,at,"USD",now+1800001).provisional,true);
});
test("finance keeps its slot despite score backlog and avoids duration drift",()=>{
 assert.equal(nextDue("creditMemos",now+90000,true,0,now),now+300000);
 assert.equal(financialTurn({financialProgress:{drainUntil:now+1000}},"customerBalances",now,0),"customerBalances");
 assert.equal(nextBackgroundSource({due:{...Object.fromEntries(backgroundSources.map(k=>[k,now+1])),inventory:now-700000}},now),"inventory");
});
