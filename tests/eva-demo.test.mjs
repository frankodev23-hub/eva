import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';

test('Demo sessions have no production identity or operational grants',async t=>{
 const db=new PGlite({extensions:{pgcrypto}});
 const exec=q=>db.exec(q),one=async(q,p=[])=> (await db.query(q,p)).rows[0]?.v;
 const c='11111111-1111-1111-1111-111111111111',other='22222222-2222-2222-2222-222222222222';
 const password=randomBytes(20).toString('hex');
 try{
 await exec(`create schema extensions;create extension pgcrypto with schema extensions;
 create schema private;create schema auth;create schema storage;create role anon;create role authenticated;create role service_role;
 create table public.companies(id uuid primary key);insert into public.companies values('${c}'),('${other}');
 create table auth.users(email text);create table public.company_members(company_id uuid,user_id uuid,active boolean);
 insert into public.company_members values('${c}','${c}',true);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function private.company_access(uuid) returns text language sql as $$select case when auth.uid()=$1 then 'admin' end$$;
 create table public.invoices(id int);create table storage.objects(id int);
 create function public.operational_write() returns void language sql as $$insert into public.invoices values(1)$$;
 revoke execute on function public.operational_write() from public;
 grant execute on function public.operational_write() to authenticated;`);
 const migration=readFileSync('supabase/migrations/20261217063000_eva_demo.sql','utf8');
 await exec(migration);await exec(migration);
 await exec(readFileSync('supabase/migrations/20261217090200_eva_demo_session_log.sql','utf8'));
 const minimum=readFileSync('supabase/migrations/20261217073000_eva_demo_password_minimum.sql','utf8');
 await exec(minimum);await exec(minimum);
 const admin=()=>exec(`reset role;set role authenticated;set request.jwt.claim.sub='${c}'`);
 const anonymous=()=>exec("reset role;set role anon;set request.jwt.claim.sub=''");
 const manage=(op,k=null,email=null,role=null,secret=null,expiry=null,company=c)=>one('select public.eva_demo_manage($1,$2,$3,$4,$5,$6,$7) v',[company,op,k,email,role,secret,expiry]);
 const enter=(email,pass=password)=>one('select public.eva_demo_enter($1,$2) v',[email,pass]);
 const check=(ticket,out=false)=>one('select public.eva_demo_session($1,$2) v',[ticket,out]);
 await t.test('Demo creation and reset accept eight lowercase letters and reject seven',async()=>{
  const email='minimum@example.test';
  const letters=()=>Array.from(randomBytes(8),n=>String.fromCharCode(97+n%26)).join('');
  const first=letters(),second=letters();
  await admin();
  await assert.rejects(manage('create',null,email,'Vendedor',first.slice(1)),/al menos 8 caracteres/);
  const [{id}]=await manage('create',null,email,'Vendedor',first);
  await anonymous();
  const {ticket}=await enter(email,first);
  await admin();
  await assert.rejects(manage('password',id,null,null,second.slice(1)),/al menos 8 caracteres/);
  await assert.rejects(manage('password',id,null,null,'á'.repeat(37)),/72 bytes/);
  await manage('password',id,null,null,second);
  await anonymous();
  assert.equal(await check(ticket),null);
  assert.equal((await enter(email,second)).role,'Vendedor');
 });
 let previous;
 for(const [i,role] of ['Administrador','Vendedor','Subvendedor','Facturación','Cuentas por cobrar','Créditos y Retornos','Conductor','Despachos','Secretaría','Ventas General'].entries()){
  await t.test(role,async()=>{
   const email='fixture'+i+'@example.test';
   await admin();
   const list=await manage('create',null,email,role,password);
   assert.equal(JSON.stringify(list).includes(password),false);
   const id=list.find(x=>x.email===email).id;
   await anonymous();
   const login=await enter(email);
   assert.equal(await check(login.ticket),role);
   assert.equal(await check(login.ticket+'a'),null);
   await assert.rejects(manage('enable',id));
   await assert.rejects(exec("select * from private.eva_demo_guest"));
   await assert.rejects(exec("select * from public.invoices"));
   await assert.rejects(exec("select * from storage.objects"));
   await assert.rejects(exec("insert into public.invoices values(1)"));
   await assert.rejects(exec("select public.operational_write()"));
   if(previous)assert.equal(await check(previous.ticket),previous.role);
   previous=login;
   if(i!==0)return;
   await admin();
   await assert.rejects(manage('edit',id,email,role,null,null,other));
   await manage('disable',id);await anonymous();
   assert.equal(await check(login.ticket),null);assert.equal(await enter(email),null);
   await admin();await manage('enable',id);await manage('edit',id,email,role,null,'2001-01-01');
   await anonymous();assert.equal(await enter(email),null);
   await admin();await manage('edit',id,email,role);await manage('password',id,null,null,password);
   await anonymous();const s=await enter(email);await check(s.ticket,true);assert.equal(await check(s.ticket),null);
   await admin();await manage('revoke',id);await assert.rejects(manage('enable',id));await anonymous();
   assert.equal(await enter(email),null);previous=null;
  });
 }
 await exec('reset role');
 assert.equal(await one('select count(*)::int v from public.invoices'),0);
 assert.equal(await one('select count(*)::int v from public.company_members'),1);
 await exec("reset role");
 await t.test('Guest audit stores access events without session secrets and denies direct reads',async()=>{
   assert.equal(await one("select count(distinct kind)::int v from private.eva_demo_access_log where kind in ('login','closed')"),2);
   assert.equal(await one("select count(*)::int v from information_schema.columns where table_name='eva_demo_access_log' and column_name ~ 'hash|password|secret|ticket'"),0);
   await anonymous();
   await assert.rejects(exec('select * from private.eva_demo_access_log'));
   await exec("reset role");
 });
 await exec(readFileSync('diagnostics/eva-demo-revert.sql','utf8'));
 }finally{await db.close()}
});
