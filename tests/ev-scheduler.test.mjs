import test from 'node:test';
import assert from 'node:assert/strict';
import { intervals,nextSource,nextDue } from '../app/business/ev-import/scheduler.mjs';
test('12 sources',()=>assert.equal(Object.keys(intervals).length,12));
test('oldest due first',()=>assert.equal(nextSource(Object.fromEntries(Object.keys(intervals).map(s=>[s,s==='invoices'?1:100])),50),'invoices'));
test('no due',()=>assert.equal(nextSource(Object.fromEntries(Object.keys(intervals).map(s=>[s,100])),50),undefined));
test('cadence and retry',()=>{assert.equal(nextDue('inventory',0,true),300000);assert.equal(nextDue('customers',0,true),300000);assert.equal(nextDue('customers',0,false),120000)});

import { nextDue as extensionDue } from '../integrations/netsuite-browser/ev-scheduler.mjs';
test('EV-2871 extension cadence',()=>assert.equal(extensionDue('customers',0,true),300000));
