import test from 'node:test';
import assert from 'node:assert/strict';
import {financialSources,nextSource,nextDue} from '../integrations/netsuite-browser/ev-scheduler.mjs';
test('financial scope excludes all historical and inventory sources',()=>{
 assert.deepEqual(financialSources,['customerBalances','customers','invoices','creditMemos','payments','paymentApplications','unappliedPayments','openInvoices','openCreditMemos']);
 const due={salesDetails:0,salesOrders:0,fulfillments:0,inventory:0,items:0};
 for(const source of financialSources){assert.equal(nextSource(due,100,financialSources),source);due[source]=nextDue(source,100,true);}
 assert.equal(nextSource(due,100,financialSources),undefined);
});
