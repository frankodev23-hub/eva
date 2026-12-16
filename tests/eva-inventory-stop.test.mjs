import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {test} from 'node:test';
test('inventory stops before download and staging while other sources and reversal still work',async()=>{
const db=new PGlite();
  try {
    await db.exec(`
    create schema eva_compact;
    create function eva_compact.capacity() returns jsonb language sql as $$ select jsonb_build_object('state',current_setting('eva.state',true)) $$;
    create function public.ev_stage_authorize(uuid) returns void language sql as $$ select null::void $$;
    create function public.ev_recovery_window(target_company uuid,target_source text) returns jsonb language plpgsql as $$
    begin
     perform public.ev_stage_authorize(target_company);
     return jsonb_build_object('mode','all');
    end $$;
    create function public.ev_stage_begin(target_company uuid,target_source text,target_mode text,total_rows integer,manifest text) returns jsonb language plpgsql as $$
    begin
     perform public.ev_stage_authorize(target_company);
     return jsonb_build_object('mode',target_mode);
    end $$;
    `);
    const read=f=>readFile(new URL('../'+f,import.meta.url),'utf8');
    await db.exec(await read('supabase/migrations/20261216187000_eva_inventory_capacity_stop.sql'));
    await db.exec("set eva.state='stop'");
    const c='00000000-0000-0000-0000-000000000001';
    for(const [command,params] of [
     ['select public.ev_recovery_window($1,$2) mode',[c]],
     ['select public.ev_stage_begin($1,$2,\'all\',1,\'manifest\') mode',[c]]
    ]){
     await assert.rejects(db.query(command,[...params,'inventory']),/Capacity stop/);
     assert.deepEqual((await db.query(command,[...params,'invoices'])).rows,[{mode:{mode:'all'}}]);
    }
    await db.exec("set eva.state='warning'");
    assert.deepEqual((await db.query('select ev_recovery_window($1,$2) mode',[c,'inventory'])).rows,[{mode:{mode:'all'}}]);
    await db.exec(await read('diagnostics/eva-inventory-capacity-stop-revert.sql'));
    await db.exec("set eva.state='stop'");
    assert.deepEqual((await db.query('select ev_recovery_window($1,$2) mode',[c,'inventory'])).rows,[{mode:{mode:'all'}}]);
  } finally {
    await db.close();
  }
});
