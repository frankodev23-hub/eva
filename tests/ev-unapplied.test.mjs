import test from 'node:test';
import assert from 'node:assert/strict';
import {parseUnapplied,buildEvUrl} from '../integrations/netsuite-browser/ev-csv.mjs';
const header='payment_id,payment_number,customer_name,customer_id,Maximum of payment_total,Sum of applied_amount,Maximum of unapplied_amount,Maximum of payment_date,Maximum of last_modified_at\n';
const row='1,PYMT1,Demo,2,100.00,90.00,10.00,12/1/2026,12/2/2026\n';
const footer='Overall Total,,,,,90.00,,,\n';
test('valid summary CSV and full URL',()=>{assert.equal(parseUnapplied(header+row+footer)[0].unapplied_amount,10);assert.equal(new URL(buildEvUrl('unappliedPayments','all')).searchParams.get('searchid'),'2886');});
test('reject wrong total, duplicate, inconsistent amounts',()=>{for(const csv of [header+row+footer.replace('90.00','89.00'),header+row+row+footer,header+row.replace('10.00','11.00')+footer])assert.throws(()=>parseUnapplied(csv));});

test('footer optional, last payment preserved, trailing blanks accepted',()=>{assert.equal(parseUnapplied(header+row+'\n')[0].payment_id,'1');assert.equal(parseUnapplied(header+row+footer+'\n').length,1);assert.throws(()=>parseUnapplied(header));});
test('formatted identifiers and alternative footer',()=>{const r=parseUnapplied(header+'"1,234.0",PYMT1,Demo,"2,345",100.00,90.00,10.00,12/1/2026,12/2/2026\n'+footer.replace('Overall Total','Total'))[0];assert.equal(r.payment_id,'1234');assert.equal(r.customer_id,'2345');assert.throws(()=>parseUnapplied(header+row.replace('1,PYMT','1.5,PYMT')),/payment_id/);});
