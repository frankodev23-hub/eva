import test from 'node:test';
import assert from 'node:assert/strict';
import {buildEvUrl,reports,validateEvCsv} from '../integrations/netsuite-browser/ev-csv.mjs';
for(const [name,id,base] of [['openInvoices',2883,'invoices'],['openCreditMemos',2884,'creditMemos']])test(name,()=>{const u=new URL(buildEvUrl(name,'all'));assert.equal(u.searchParams.get('searchid'),String(id));assert.equal(u.searchParams.get('Transaction_TRANDATErange'),'ALL');assert.equal(u.searchParams.get('Transaction_LASTMODIFIEDDATErange'),'ALL');assert.deepEqual(reports[name].headers,reports[base].headers);assert.equal(validateEvCsv(name,reports[name].headers.join(',')).rows,0);assert.throws(()=>buildEvUrl(name,'modified'));});
