import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const uid=(id)=>"00000000-0000-0000-0000-"+String(id).padStart(12,"0");
const c=uid(1), driver=uid(2), other=uid(3), role=uid(4), seller=uid(5), receiver=uid(6), single=uid(7);
const sql=path=>readFile(new URL("../"+path,import.meta.url),"utf8");

test("operational migration: idempotent owned edit, immutable audit, and exact invitation locations",async()=>{
 const db=new PGlite();
 try {
  await db.exec(`
   create role anon;create role authenticated;create role service_role;
   create schema auth;create schema private;
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create table auth.users(id uuid primary key,email text,encrypted_password text);
   insert into auth.users values ('${driver}','driver@example.test','fixture'),('${seller}','seller@example.test','fixture'),('${single}','single@example.test','fixture');
   create function private.verified_email() returns text language sql stable as $$select email from auth.users where id=auth.uid()$$;
   create function private.role_assignment(text) returns text language sql as $$select lower($1)$$;
   create table public.companies(id uuid primary key);
   insert into public.companies values ('${c}');
   create table public.company_roles(company_id uuid,id uuid,name text);
   insert into public.company_roles values ('${c}','${role}','driver'),('${c}','${uid(12)}','seller');
   create table public.company_invitations(company_id uuid,email text,role_id uuid,department_id uuid,expires_at timestamptz,
      customer_location text,sales_rep text,operational_roles text[],additional_role_ids uuid[],additional_locations text[]);
   insert into public.company_invitations values
      ('${c}','driver@example.test','${role}',null,now()+interval '1 day','North',null,'{}','{}','{West}'),
      ('${c}','seller@example.test','${uid(12)}',null,now()+interval '1 day','South','Rep','{collections}','{}','{East}'),
      ('${c}','single@example.test','${uid(12)}',null,now()+interval '1 day','East','Rep','{}','{}','{}');
   create table public.company_members(company_id uuid,user_id uuid,email text,role_id uuid,department_id uuid,customer_location text,
      sales_rep text,operational_roles text[],additional_role_ids uuid[],additional_locations text[],active boolean default true,primary key(company_id,user_id));
   create function public.accept_company_invitation(target_company uuid) returns void language plpgsql as $$begin return;end$$;
   create table public.billing_route_folders(company_id uuid,id integer);
   insert into public.billing_route_folders values ('${c}',1);
   create table private.delivery_sheets(company_id uuid,route_day date,id integer,sheet jsonb);
   insert into private.delivery_sheets values ('${c}',(now() at time zone 'America/New_York')::date,1,'{"id":"route"}');
   create table public.driver_delivery_results(company_id uuid,delivery_day date,sheet_id text,row_key text,driver_id uuid,invoice text,
     outcome text,payment text,amount numeric,notes text,updated_at timestamptz,receipt bytea,receipt_type text,receipt_name text,
     primary key(company_id,delivery_day,sheet_id,row_key,driver_id));
   insert into public.driver_delivery_results values ('${c}',(now() at time zone 'America/New_York')::date,'route','stop','${driver}',
    'INV100','delivered','cash',10,'old','2026-12-14T16:00Z',null,null,null);
   create function public.driver_delivery_stops(c uuid,d date) returns table(sheet_id text,row_key text,invoice text)
     language sql as $$select 'route','stop','INV100' where c='${c}' and d=(now() at time zone 'America/New_York')::date and auth.uid()='${driver}'$$;
   create function private.assigned_driver_stop_customer(c uuid,d date,s text,r text) returns table(customer_id text)
     language sql as $$select 'customer' where auth.uid()='${driver}' and c='${c}'$$;
   create table private.eva_route_activity(id bigint generated always as identity,company_id uuid,day date,sheet_id text,row_key text,
      driver_id uuid,kind text,followup_id uuid);
   create function private.eva_audit_delivery() returns trigger language plpgsql as
    $$begin insert into private.eva_route_activity(company_id,day,sheet_id,row_key,driver_id,kind)
      values(new.company_id,new.delivery_day,new.sheet_id,new.row_key,new.driver_id,'delivery_corrected');return new;end$$;
   create trigger delivery_audit after update on public.driver_delivery_results for each row execute function private.eva_audit_delivery();
   create table public.customer_followups(id uuid default gen_random_uuid(),company_id uuid,internal_id text,body text,shared_notification boolean,kind text);
   create table public.customer_notifications(followup_id uuid,company_id uuid,recipient_id uuid);
   create function private.eva_driver_followup_recipients(c uuid,customer text) returns table(user_id uuid)
    language sql as $$select '${receiver}'::uuid where c='${c}'$$;
   create table private.requests(id uuid primary key,payload jsonb,result integer);
   create function private.eva_claim_event(c uuid,r uuid,p jsonb) returns integer language plpgsql as
    $$declare prior private.requests%rowtype;begin select * into prior from private.requests where id=r;
      if found then if prior.payload<>p then raise exception 'Conflicting retry';end if;return prior.result;end if;
      insert into private.requests values(r,p,null);return null;end$$;
   create function private.eva_finish_event(c uuid,r uuid,n integer) returns integer language sql as
    $$update private.requests set result=n where id=r returning result$$;
  `);
  await db.exec(await sql("diagnostics/eva-delivery-edit-and-invitation-preflight.sql"));
  await db.exec(await sql("supabase/migrations/20261216110000_eva_delivery_edit_and_invitation_locations.sql"));
  await db.exec(await sql("diagnostics/eva-delivery-edit-and-invitation-verify.sql"));
  await db.exec("set role authenticated");
  const as=id=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
  const accept=()=>db.query("select public.accept_company_invitation($1)",[c]);
  await as(driver);await accept();await accept();
  await as(seller);await accept();
  await as(single);await accept();
  const edit=(request=uid(8),expected="2026-12-14T16:00Z",attachment=false)=>db.query(
   "select public.eva_edit_driver_delivery($1,(now() at time zone 'America/New_York')::date,'route','stop',$2,$3,$4) sent",
   [c,expected,JSON.stringify({outcome:"partial",payment:"transfer",amount:12.5,notes:"new",reference:"REF1",reason:"Correction",
     ...(attachment?{attachment:"YWJj",attachment_type:"application/pdf",attachment_name:"receipt.pdf"}:{})}),request]);
  await as(other);await assert.rejects(edit(),{code:"42501"});
  await as(driver);await assert.rejects(edit(uid(9),"2026-12-14T15:00Z"),{code:"40001"});
  await assert.rejects(edit(uid(9),"2026-12-14T16:00Z",true),{code:"23514"});
  assert.equal((await edit()).rows[0].sent,1);
  assert.equal((await edit()).rows[0].sent,1);
  await db.exec("reset role");
  assert.deepEqual((await db.query("select customer_location,additional_locations from public.company_members order by user_id")).rows,
    [{customer_location:null,additional_locations:["West","North"]},{customer_location:"South",additional_locations:["East"]},{customer_location:"East",additional_locations:[]}]);
  assert.equal((await db.query("select count(*)::int n from public.company_invitations")).rows[0].n,0);
  assert.equal((await db.query("select count(*)::int n from private.eva_invitation_location_receipts")).rows[0].n,3);
  assert.deepEqual((await db.query("select before_values->>'payment' before,after_values->>'payment' after,after_values->>'payment_reference' reference from private.eva_delivery_edit_history")).rows,
    [{before:"cash",after:"transfer",reference:"REF1"}]);
  assert.equal((await db.query("select count(*)::int n from public.customer_notifications")).rows[0].n,1);
  assert.equal((await db.query("select count(*)::int n from public.driver_delivery_results")).rows[0].n,1);
  await db.exec(await sql("diagnostics/eva-delivery-edit-and-invitation-revert.sql"));
  assert.equal((await db.query("select to_regprocedure('public.eva_delivery_edit_state(uuid,date,text,text)') f")).rows[0].f,null);
 } finally {await db.close();}
});