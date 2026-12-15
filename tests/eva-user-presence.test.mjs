import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
import {presenceState} from "../app/presence-state.mjs";

test("deduplicates employees across tabs and separates active, away and expired leases",()=>{
  const now=Date.parse("2026-12-15T17:00:00Z");
  const at=minutes=>new Date(now-minutes*60_000).toISOString();
  assert.deepEqual(presenceState([{lastSeen:at(1),lastActive:at(1)},{lastSeen:at(2),lastActive:at(6)}],now),{state:"online",sessions:2});
  assert.deepEqual(presenceState([{lastSeen:at(2),lastActive:at(5)}],now),{state:"away",sessions:1});
  assert.deepEqual(presenceState([{lastSeen:at(5),lastActive:at(5)}],now),{state:"offline",sessions:0});
});

test("presence SQL isolates companies, accepts Driver leases and rejects directory access for Driver",async()=>{
  const db=new PGlite();
  const company="00000000-0000-0000-0000-000000000001";
  const other="00000000-0000-0000-0000-000000000002";
  const admin="00000000-0000-0000-0000-000000000003";
  const driver="00000000-0000-0000-0000-000000000004";
  const tab="00000000-0000-0000-0000-000000000005";
  try{
    await db.exec(`
      create role authenticated;create role anon;create role service_role;
      create schema private;create schema auth;create schema realtime;create schema cron;
      create function auth.uid() returns uuid language sql as $$ select current_setting('test.actor',true)::uuid $$;
      create function realtime.topic() returns text language sql as $$ select current_setting('test.topic',true) $$;
      create function realtime.send(jsonb,text,text,boolean) returns void language plpgsql as $$ begin return; end $$;
      create function cron.schedule(text,text,text) returns bigint language sql as $$ select 1::bigint $$;
      create table realtime.messages(extension text,topic text);
      alter table realtime.messages enable row level security;
      create table auth.users(id uuid primary key,raw_user_meta_data jsonb,last_sign_in_at timestamptz);
      create table public.company_roles(company_id uuid,id uuid,name text,access_level text);
      create table public.company_members(company_id uuid,user_id uuid,role_id uuid,active bool,customer_location text,primary key(company_id,user_id));
      insert into auth.users values('${admin}','{"full_name":"Admin"}',now()),('${driver}','{"full_name":"Driver"}',now());
      insert into public.company_roles values ('${company}','${admin}','Admin','admin'),('${company}','${driver}','Driver','employee');
      insert into public.company_members values ('${company}','${admin}','${admin}',true,null),('${company}','${driver}','${driver}',true,'NJ');
      create function private.company_access(uuid) returns text language sql stable security definer as $$
        select r.access_level from public.company_members m join public.company_roles r on (r.company_id,r.id)=(m.company_id,m.role_id)
        where m.company_id=$1 and m.user_id=auth.uid() and m.active
      $$;
      grant usage on schema private,realtime to authenticated;
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261216175000_eva_user_presence.sql",import.meta.url),"utf8"));
    await db.exec(`grant select,insert on realtime.messages to authenticated;
      create policy unrelated_read on realtime.messages for select to authenticated using (true);
      create policy unrelated_write on realtime.messages for insert to authenticated with check (true);
      insert into realtime.messages values ('broadcast','eva-presence:${company}'),('broadcast','eva-presence:${other}');
      set role authenticated`);
    const readChannel=c=>db.query("select set_config('test.topic','eva-presence:'||$1,false)",[c])
      .then(()=>db.query("select topic from realtime.messages"))
      .then(result=>result.rows);
    const identity=id=>db.query("select set_config('test.actor',$1,false)",[id]);
    const tablet="00000000-0000-0000-0000-000000000006";
    const touch=(c,closing=false,id=tab,device="desktop",browser="Chrome")=>
      db.query("select public.eva_presence_touch($1,$2,true,$3,$4,$5)",[c,id,device,browser,closing]);
    const directory=c=>db.query("select public.eva_presence_directory($1) answer",[c]).then(r=>r.rows[0].answer);
    const subscribe=c=>db.query("select private.eva_presence_can_list('eva-presence:'||$1) allowed",[c]).then(r=>r.rows[0].allowed);
    await identity(driver);
    await touch(company);
    await touch(company);
    await touch(company,false,tablet,"tablet","Safari");
    await assert.rejects(touch(other),{code:"42501"});
    await assert.rejects(directory(company),{code:"42501"});
    assert.equal(await subscribe(company),false);
    assert.deepEqual(await readChannel(company),[]);
    await assert.rejects(db.query("insert into realtime.messages values('broadcast','eva-presence:'||$1)",[company]),{code:"42501"});
    await identity(admin);
    assert.equal(await subscribe(company),true);
    assert.equal(await subscribe(other),false);
    assert.deepEqual(await readChannel(other),[]);
    assert.deepEqual(await readChannel(company),[{topic:"eva-presence:"+company}]);
    const result=await directory(company);
    assert.equal(result.users.filter(user=>user.id===driver).length,1);
    assert.equal(result.users.find(user=>user.id===driver).sessions.length,2);
    assert.equal(result.users.find(user=>user.id===driver).connectedToday,true);
    await assert.rejects(directory(other),{code:"42501"});
    await identity(driver);
    await touch(company,true);
    await touch(company,true,tablet);
    await identity(admin);
    assert.equal((await directory(company)).users.find(user=>user.id===driver).sessions.length,0);
    await identity(driver);
    await touch(company);
    await identity(admin);
    assert.equal((await directory(company)).users.find(user=>user.id===driver).sessions.length,1);
  } finally {await db.close();}
});
