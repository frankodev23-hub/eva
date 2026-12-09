import test from 'node:test';
import assert from 'node:assert/strict';
import {readJson,selectModeSource} from '../integrations/netsuite-browser/ev-session.mjs';
test('empty and malformed responses identify RPC',async()=>{await assert.rejects(readJson(new Response(''),'stage'),/stage: respuesta JSON vacía/);await assert.rejects(readJson(new Response('{'),'stage'),/JSON incompleto/);await assert.rejects(readJson(new Response('',{status:503}),'stage'),/503/);assert.equal(await readJson(new Response('true'),'stage'),true);});
test('intensive never selects finance even during history cooldown',()=>{assert.equal(selectModeSource({mode:'intensive',historyDue:0},'invoices',100),'history');assert.equal(selectModeSource({mode:'intensive',historyDue:200},'invoices',100),null);assert.equal(selectModeSource({mode:'financial',historyEnabled:true},'invoices',100),'invoices');});
