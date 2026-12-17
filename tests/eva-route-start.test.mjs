import test from "node:test";
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";

test("Route start enforces day and stop scope and records one event across retries",async t=>{
 const db=new PGlite();
 t.after(()=>db.close());
 await db.exec(`
 create role authenticated; create role anon; create schema private; create schema auth;
 create function auth.uid() returns uuid language sql as $$select '11111111-1111-1111-1111-111111111111'::uuid$$;
 create table private.eva_route_activity(company_id uuid,day date,sheet_id text,driver_id uuid,kind text);
 create function public.driver_delivery_stops(uuid,date) returns table(sheet_id text,row_key text,outcome text)
 language sql as $$select 'assigned','open',null::text union all select 'assigned','closed','delivered'$$;
 create function public.eva_driver_event(uuid,date,text,text,text,text,timestamptz,uuid) returns void
 language sql as $$insert into private.eva_route_activity values($1,$2,$3,auth.uid(),$5)$$;`);
 await db.exec(readFileSync('supabase/migrations/20261217083100_eva_route_start.sql','utf8'));
 const start=async (s,r,n=0)=>(await db.query("select eva_route_start(auth.uid(),(now() at time zone 'America/New_York')::date+$3::integer,$1,$2,gen_random_uuid()) ok",[s,r,n])).rows[0].ok;
 await assert.rejects(start("assigned","open",1),{code:"42501"});
 await assert.rejects(start("other","open"),{code:"42501"});
 await assert.rejects(start("assigned","closed"),{code:"42501"});
 assert.equal(await start("assigned","open"),true);
 assert.equal(await start("assigned","open"),false);
 assert.deepEqual((await db.query("select kind from private.eva_route_activity")).rows,[{kind:"en_route"}]);
 await db.exec("set role anon");
 await assert.rejects(db.query("select public.eva_route_start(null,null,null,null,null)"),{code:"42501"});
});
