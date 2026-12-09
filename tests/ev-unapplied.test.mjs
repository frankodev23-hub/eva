import test from 'node:test';
import assert from 'node:assert/strict';
import {parseUnapplied,buildEvUrl} from '../integrations/netsuite-browser/ev-csv.mjs';
const header='payment_id,payment_number,customer_name,customer_id,amount,applied_amount,unapplied_amount,payment_date,last_modified_at,line_unique_key,memo,transaction_type\n';
const row='1,PYMT1,Demo,2,-100.00,90.00,10.00,12/1/2026,12/2/2026,3,,Payment\n';
test('2889 direct amount and URL',()=>{const r=parseUnapplied(header+row)[0];assert.equal(r.payment_total,100);assert.equal(r.unapplied_amount,10);assert.equal(new URL(buildEvUrl('unappliedPayments','all')).searchParams.get('searchid'),'2889');});
test('reject duplicates, wrong type, signs, amounts, empty and truncated',()=>{for(const csv of [header+row+row,header+row.replace(',Payment',',Invoice'),header+row.replace('-100','100'),header+row.replace('10.00','11.00'),header,header+row.slice(0,-5)])assert.throws(()=>parseUnapplied(csv));});
test('fully unapplied and decimal without leading zero',()=>{assert.equal(parseUnapplied(header+row.replace('90.00,10.00','0,100.00'))[0].unapplied_amount,100);assert.equal(parseUnapplied(header+row.replace('-100.00,90.00,10.00','-1.00,.50,.50'))[0].unapplied_amount,.5);});
