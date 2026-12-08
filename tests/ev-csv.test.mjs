import test from 'node:test';
import assert from 'node:assert/strict';
import {reports,buildEvUrl,parseCsv,validateEvCsv} from '../integrations/netsuite-browser/ev-csv.mjs';
test('CSV quotes, multiline and BOM',()=>assert.deepEqual(parseCsv('\ufeffa,b\r\n"x,y","a\n""b"""\r\n'),[['a','b'],['x,y','a\n"b"']]));
test('reject malformed CSV',()=>assert.throws(()=>parseCsv('a,"b')));
test('bounded URL and fixed source',()=>{const u=new URL(buildEvUrl('invoices','modified','2026-12-01','2026-12-07'));assert.equal(u.searchParams.get('searchid'),'2872');assert.equal(u.searchParams.get('Transaction_LASTMODIFIEDDATEfrom'),'12/01/2026');assert.throws(()=>buildEvUrl('invoices','all'));assert.throws(()=>buildEvUrl('invoices','modified','2026-02-30','2026-03-01'));assert.throws(()=>buildEvUrl('constructor','all'));});
test('reject wrong schema, duplicate keys and incomplete rows',()=>{const h=reports.invoices.headers;const r=h.map(()=> '1').join(',');const csv=h.join(',')+'\n'+r;assert.equal(validateEvCsv('invoices',csv).rows,1);assert.throws(()=>validateEvCsv('salesDetails',csv));assert.throws(()=>validateEvCsv('invoices',csv+'\n'+r));assert.throws(()=>validateEvCsv('invoices',csv+'\n1'));});
