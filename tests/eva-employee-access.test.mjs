import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
test('employee activation, authorized notes, notification replay, export scope and rollback', async () => {

const db=new PGlite();
const u=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const A=u(1),B=u(2),owner=u(11),dual=u(12),secondary=u(13),primary=u(14),seller=u(15),driver=u(16),outside=u(17);
const O=u(31),E=u(32),S=u(33),D=u(34),F=u(35);
const q=async(s,p=[])=>(await db.query(s,p)).rows;
const as=async(id)=>q("select set_config('request.jwt.claim.sub',$1,false)",[id]);
const scalar=async(s,p)=>Object.values((await q(s,p))[0])[0];
const findings={};
try {
await db.exec(`
create schema private; create schema auth; create schema storage;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
create table storage.objects(bucket_id text,name text);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table companies(id uuid primary key,netsuite_account text);
create table company_roles(company_id uuid,id uuid,name text,access_level text,primary key(company_id,id));
create table company_members(company_id uuid,user_id uuid,email text,role_id uuid,department_id uuid,customer_location text,sales_rep text,active boolean default true,operational_roles text[] default '{}',additional_role_ids uuid[] default '{}',additional_locations text[] default '{}',primary key(company_id,user_id));
create table company_invitations(company_id uuid,email text,role_id uuid,department_id uuid,customer_location text,sales_rep text,operational_roles text[],additional_role_ids uuid[],additional_locations text[],expires_at timestamptz);
create table customers(company_id uuid,internal_id text,location_key text,sales_rep_key text,fields jsonb default '{}');
create table customer_followups(id uuid primary key default gen_random_uuid(),company_id uuid,internal_id text,body text,kind text,due_at timestamptz,assignee_id uuid,attachment_path text,attachment_name text,shared_notification boolean default false,created_at timestamptz default now());
create table customer_notifications(followup_id uuid,company_id uuid,recipient_id uuid,due_at timestamptz,completed_at timestamptz,primary key(followup_id,recipient_id));
`);
await db.exec(await readFile('tests/fixtures/employee-access-baseline.sql','utf8'));
await q("insert into companies values ($1,'5616726'),($2,'5616726')",[A,B]);
for (const [id,name,access] of [[O,'Propietario','owner'],[E,'Secretaría','employee'],[S,'Vendedor','employee'],[D,'Conductor','employee'],[F,'Facturación','employee']])
 await q("insert into company_roles values ($1,$2,$3,$4)",[A,id,name,access]);
for(const id of [owner,dual,secondary,primary,seller,driver,outside]) await q("insert into auth.users values($1,$2,now())",[id,id+'@example.test']);
for(const [id,role,location,rep,extra] of [[owner,O,null,null,[]],[secondary,E,'north',null,['south']],[primary,E,'south',null,[]],[seller,S,null,'Rep A',[]],[driver,D,null,null,[]]])
 await q("insert into company_members(company_id,user_id,role_id,customer_location,sales_rep) values($1,$2,$3,$4,$5)",[A,id,role,location,rep]);
// Applying secondary locations after fixture insertion imitates existing membership state.
await q("update company_members set additional_locations=array['south'] where user_id=$1",[secondary]);
await q("insert into customers(company_id,internal_id,location_key,sales_rep_key) values($1,'c1','south','rep a'),($1,'c2','restricted','rep b'),($2,'other','south','rep a')",[A,B]);
await q("insert into company_invitations values($1,$2,$3,null,'north','Rep A',array['billing','collections'],array[$4]::uuid[],array['south'],now()+interval '1 day')",[A,dual+'@example.test',E,S]);
await as(dual);
await q("select accept_company_invitation($1)",[A]);
const [member]=await q("select customer_location,sales_rep,operational_roles,additional_role_ids,additional_locations from company_members where user_id=$1",[dual]);
assert.deepEqual(member,{customer_location:'north',sales_rep:'Rep A',operational_roles:['billing','collections'],additional_role_ids:[S],additional_locations:['south']});
assert.equal(await scalar("select count(*)::int from company_invitations where company_id=$1",[A]),0);
assert.equal(await scalar("select private.field_workspace($1)",[A]),'seller');
assert.equal(await scalar("select private.can_read_customer($1,'south','rep a')",[A]),true);
assert.equal(await scalar("select private.can_read_customer($1,'north','rep b')",[A]),false);
assert.equal(await scalar("select private.can_read_customer($1,'south','rep a')",[B]),false);
findings.invitation='multirole y multilocación heredados por RPC y trigger; vendedor conserva alcance por cartera';
findings.billingOperationalFlag=await scalar("select private.billing_access($1)",[A]);
findings.collectionsScope=await scalar("select private.receivables_snapshot_scope($1)",[A]);
await q('update company_members set active=false where user_id=$1',[dual]);
assert.equal(await scalar("select private.can_read_customer($1,'south','rep a')",[A]),false);
findings.revocation='membresía inactiva bloquea acceso al cliente';
await as(secondary);
assert.equal(await scalar("select private.can_read_customer($1,'south','rep a')",[A]),true);
await as(owner);
const share="select share_customer_notification($1,'c1','Synthetic notice',now()+interval '1 day',null,null)";
const first=await scalar(share,[A]);
const second=await scalar(share,[A]);
assert.ok(first>0&&second===first);
await as(secondary);
const missed=await q("select id from customer_notifications_inbox($1,false)",[A]);
assert.equal(missed.length,0);
findings.secondaryDelivery='permiso de lectura confirmado; el aviso no llegó a la locación secundaria';
await as(primary);
const repeats=await q("select id from customer_notifications_inbox($1,false)",[A]);
assert.equal(repeats.length,2);
assert.notEqual(repeats[0].id,repeats[1].id);
findings.replay='dos llamadas idénticas producen dos avisos visibles';
assert.equal(await scalar("select complete_customer_notification($1,$2)",[A,repeats[0].id]),true);
assert.equal(await scalar("select complete_customer_notification($1,$2)",[A,repeats[0].id]),false);
findings.completion='completar dos veces es idempotente; cierre persistido';
await as(outside);
assert.deepEqual(await q("select id from customer_notifications_inbox($1,false)",[A]),[]);
assert.equal(await scalar("select complete_customer_notification($1,$2)",[A,repeats[1].id]),false);
findings.foreign='lectura y cierre de avisos ajenos denegados';
await as(secondary);
assert.equal(await scalar("select private.can_read_customer($1,'restricted','rep b')",[A]),false);
const note=await scalar("select save_customer_followup($1,'c2','Out of location fixture',null,null,null,null)",[A]);
assert.ok(note);
findings.outOfLocationWrite='cliente fuera de alcance de lectura; RPC permitió crear seguimiento';

await db.exec(`
alter table auth.users add column encrypted_password text;
update auth.users set encrypted_password='test-only';
create role anon; create role authenticated;
create schema eva_sync; create table departments(company_id uuid,id uuid,name text);
alter table customer_notifications enable row level security;
create table eva_sync.document_exclusions(company_id uuid,document_type text,internal_id text);
create function eva_sync.document_excluded(uuid,text,text) returns boolean language sql stable as $$select exists(select from eva_sync.document_exclusions where (company_id,document_type,internal_id)=($1,$2,$3))$$;
create table eva_transaction_archive(company_id uuid,kind text,record_id text,document jsonb,primary key(company_id,kind,record_id));
create function private.eva_archive_document_access(uuid,jsonb,text) returns boolean language sql stable as $$select private.billing_access($1)$$;
create table fixture_event_calls(kind text);
create function public.save_sales_visit_result(uuid,text,date,text,text,numeric,text,boolean,jsonb,timestamptz)
returns integer language sql as $$insert into public.fixture_event_calls values ('visit') returning 1$$;
create function public.record_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text)
returns integer language sql as $$insert into public.fixture_event_calls values ('delivery') returning 1$$;
`);
await db.exec("CREATE OR REPLACE FUNCTION private.can_manage_route_catalog(target_company uuid)\n RETURNS boolean\n LANGUAGE sql\n STABLE\n SET search_path TO ''\nAS $function$\r\n  select exists (\r\n    select 1 from public.company_members m\r\n    join public.company_roles r on r.company_id = m.company_id and r.id = m.role_id\r\n    left join public.departments d on d.company_id = m.company_id and d.id = m.department_id\r\n    where m.company_id = target_company and m.user_id = auth.uid() and m.active\r\n      and (r.access_level in ('owner','admin') or 'billing' = any(m.operational_roles)\r\n        or lower(btrim(r.name)) in ('billing','facturación','facturacion','facturaciã³n')\r\n        or lower(btrim(d.name)) in ('billing','facturación','facturacion','facturaciã³n'))\r\n  )\r\n$function$;");
await db.exec(await readFile('supabase/migrations/20261210090000_eva_employee_access.sql','utf8'));
await db.exec(await readFile('diagnostics/eva-employee-access-verify.sql','utf8'));
await as(dual);
assert.equal(await scalar("select private.billing_access($1)",[A]),false); // revoked before installation
await q('update company_members set active=true where user_id=$1',[dual]);
assert.equal(await scalar("select private.billing_access($1)",[A]),true);
assert.equal(await scalar("select private.billing_access($1)",[B]),false);
await as(secondary);
const save="select save_customer_followup($1,'c2','outside',null,null,null,null)";
await assert.rejects(scalar(save,[A]),/No tienes acceso/);
await as(owner);
const once="select share_customer_notification_once($1,'c1','Notice',timestamptz '2099-01-01',null,null,$2)";
const rid=u(80);
const count=await scalar(once,[A,rid]);
assert.ok(count>=3);
assert.equal(await scalar(once,[A,rid]),count);
await assert.rejects(scalar("select share_customer_notification_once($1,'c1','Changed',timestamptz '2099-01-01',null,null,$2)",[A,rid]),/otra solicitud/);
await scalar(once,[A,u(81)]);
const visit = "select eva_save_sales_visit_once($1,'c1',date '2026-12-10','planned','',null,'',false,'{}',null,$2)";
const delivery = "select eva_record_driver_delivery_once($1,date '2026-12-10','sheet','stop','delivered','cash',4,'',true,true,null,null,null,$2)";
for (const [event, key] of [[visit,u(82)],[delivery,u(83)]]) {
  assert.equal(await scalar(event,[A,key]),1);
  assert.equal(await scalar(event,[A,key]),1);
}
assert.equal(await scalar("select count(*)::int from fixture_event_calls"),2);
await as(secondary);
const visibleNotices = await q("select id from customer_notifications_inbox($1,false) where body='Notice'",[A]);
assert.equal(visibleNotices.length,2);
assert.equal(await scalar("select eva_mark_notification_read($1,$2)",[A,visibleNotices[0].id]),true);
assert.equal(await scalar("select eva_mark_notification_read($1,$2)",[A,visibleNotices[0].id]),false);
await db.exec("set role authenticated");
assert.deepEqual(await q("select recipient_id from customer_notifications where read_at is not null"),[{recipient_id:secondary}]);
await db.exec("reset role");
await as(outside);
assert.equal((await q("select id from customer_notifications_inbox($1,false)",[A])).length,0);
assert.equal(await scalar("select eva_mark_notification_read($1,$2)",[A,visibleNotices[0].id]),false);
await q("insert into company_invitations values($1,$2,$3,null,'north','Rep A',array['billing','collections'],array[$4]::uuid[],array['south'],now()+interval '1 day')",[A,outside+'@example.test',E,S]);
await q('update auth.users set encrypted_password=null where id=$1',[outside]);
await assert.rejects(q("select accept_company_invitation($1)",[A]),/contraseña/);
await q("update auth.users set encrypted_password='test-only' where id=$1",[outside]);
await q("select accept_company_invitation($1)",[A]);
await q("select accept_company_invitation($1)",[A]);
assert.equal(await scalar("select count(*)::int from company_members where user_id=$1",[outside]),1);
assert.equal(await scalar("select private.billing_access($1)",[A]),true);
await q("update company_members set active=false where user_id=$1",[outside]);
await assert.rejects(q("select accept_company_invitation($1)",[A]),/ya no está disponible/);
await as(owner);
await q("insert into eva_transaction_archive values($1,'invoice','5001',jsonb_build_object('customer','Demo','number','INV5001','balance',321,'status','Open','location','south'))",[A]);
const rows=[{invoice_id:'5001',kind:'INVOICE',customer:'Demo',document:'5001',amount_cents:321}];
const exportCheck=(company,rows)=>scalar("select eva_validate_route_export($1,$2)",[company,JSON.stringify(rows)]);
assert.equal(await exportCheck(A,rows),true);
assert.equal(await exportCheck(B,rows),false);
assert.equal(await exportCheck(A,[...rows,...rows]),false);
assert.equal(await exportCheck(A,[{...rows[0],amount_cents:320}]),false);
await q("insert into eva_sync.document_exclusions values($1,'invoice','5001')",[A]);
assert.equal(await exportCheck(A,rows),false);
await db.exec(await readFile('diagnostics/eva-employee-access-rollback.sql','utf8'));
assert.equal(await scalar("select to_regprocedure('public.eva_validate_route_export(uuid,jsonb)') is null"),true);
console.log('CANDIDATE SQL: ACL, revocation, inherited flags, activation, replay, secondary location, export and rollback verified');

}finally{await db.close();}
});
