import test from 'node:test';
import assert from 'node:assert/strict';
import {openConsensus,retryNavigation} from '../integrations/netsuite-browser/ev-open-consensus.mjs';
const row=(id,amount='10')=>({internal_id:id,amount_remaining:amount});
test('partial consensus retains differences and one-sided documents',()=>{const x=openConsensus([row('1'),row('2'),row('3')],[row('2','5'),row('1'),row('4')]);assert.deepEqual(x,{rows:[row('1')],different:1,firstOnly:1,secondOnly:1});});
test('no consensus and duplicates',()=>{assert.equal(openConsensus([row('1')],[row('2')]).rows.length,0);assert.throws(()=>openConsensus([row('1'),row('1')],[]));});
test('retry removed frame once',async()=>{let n=0;assert.equal(await retryNavigation(async()=>{if(++n===1)throw Error('Frame with ID 0 was removed.');return 42;}),42);assert.equal(n,2);});
test('no retry for invalid CSV or pause',async()=>{let n=0;await assert.rejects(retryNavigation(async()=>{n++;throw Error('CSV inválido');}));assert.equal(n,1);await assert.rejects(retryNavigation(async()=>{n++;},()=>true));assert.equal(n,1);});
