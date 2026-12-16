import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupSellerStops } from '../app/seller-delivery-stops.ts';

const invoice = number => ({number,type:'INVOICE'});
const credit = number => ({number,type:'CREDIT'});

test('seller stops group invoices from the authorized sheet without merging clients by name', () => {
  const a={document:'INV101',customer:'Common name',related_documents:[invoice('INV101'),invoice('INV102'),credit('CM10')],outcome:'delivered'};
  const b={document:'INV102',customer:'Common name',related_documents:[invoice('INV102'),invoice('INV101')],outcome:null};
  const c={document:'INV103',customer:'Common name',related_documents:[invoice('INV103')],outcome:'delivered'};
  const d={document:'INV104',customer:'Another client',related_documents:[],outcome:null};
  const stops=groupSellerStops([a,c,b,d]);
  assert.deepEqual(stops,[[a,b],[c],[d]]);
  assert.equal(stops.filter(stop=>stop.every(row=>row.outcome==='delivered')).length,1);
  assert.deepEqual(groupSellerStops([a]),[[a]]);
  assert.deepEqual(groupSellerStops([b]),[[b]]);
});
