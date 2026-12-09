import test from 'node:test';
import assert from 'node:assert/strict';
import {nextDue} from '../integrations/netsuite-browser/ev-scheduler.mjs';
test('bounded retries and recovery cadence',()=>{assert.deepEqual([1,2,3,4,9].map(n=>nextDue('customers',0,false,n)/60000),[2,4,8,15,15]);assert.equal(nextDue('customers',0,true,9),1800000);});
