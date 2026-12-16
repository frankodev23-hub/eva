import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('converting an employee provisions one driver and role removal hides it without deleting its link', async () => {
  const db=new PGlite();
  const c='43210000-0000-4000-8000-000000000001',u='43210000-0000-4000-8000-000000000002';
  const driver='43210000-0000-4000-8000-000000000003',employee='43210000-0000-4000-8000-000000000004';
  try {
    await db.exec(`
      create schema private; create role anon; create role authenticated; create role service_role;
      create table public.company_members(company_id uuid,user_id uuid,active boolean,email text,role_id uuid,
        customer_location text,additional_locations text[],primary key(company_id,user_id));
      create table public.company_invitations(company_id uuid,email text,expires_at timestamptz);
      create table public.driver_route_assignments(company_id uuid,user_id uuid,route_label text,resource_id uuid,
        primary key(company_id,user_id),unique(company_id,resource_id));
      create table public.route_catalog(company_id uuid,kind text,label text,territory text,display_name text,resource_active boolean,
        resource_id uuid not null default gen_random_uuid() primary key,unique(company_id,kind,label,territory));
      create function private.eva_has_driver_role(c uuid,u uuid) returns boolean language sql as $b$
        select exists(select from public.company_members where (company_id,user_id,role_id)=(c,u,'${driver}'::uuid))
      $b$;
      create function private.location_key(text) returns text language sql immutable as 'select lower($1)';
      create function private.eva_employee_permissions(c uuid,u uuid) returns table(locations text[]) language sql as $b$
        select array_remove(array_prepend(lower(customer_location),additional_locations),null)
        from public.company_members where (company_id,user_id)=(c,u)
      $b$;
      create function private.eva_change_driver_account(uuid,uuid,uuid,bool) returns void language sql as 'select null::void';
      create function public.eva_logistics_picker(c uuid) returns setof public.route_catalog language sql as $b$
        select r.* from public.route_catalog r where r.company_id=c and r.resource_active and r.territory='NJ'
      $b$;
      create function public.eva_update_employee_logistics(target_company uuid,employee uuid,target_role uuid,
        target_location text,target_sales_rep text,employee_active boolean,extra_roles text[],additional_role_ids uuid[],
        additional_locations text[],driver_resource uuid,reassign boolean) returns void language plpgsql as $b$
      declare old_resource uuid; previous text;
      begin
        select m.customer_location into previous from public.company_members m where (m.company_id,m.user_id)=(target_company,employee);
        select resource_id into old_resource from public.driver_route_assignments where (company_id,user_id)=(target_company,employee);
        update public.company_members set role_id=target_role,active=employee_active where (company_id,user_id)=(target_company,employee);
  if driver_resource is not null then
    perform private.eva_change_driver_account(target_company,driver_resource,employee,reassign);
  elsif old_resource is not null then
    perform private.eva_change_driver_account(target_company,old_resource,null,false);
  end if;
      end
      $b$;
      insert into public.company_members values('${c}','${u}',true,'driver@example.test','${employee}','NJ','{}');
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261216206000_eva_driver_auto_link.sql',import.meta.url),'utf8'));
    const update=role=>db.query('select public.eva_update_employee_logistics($1,$2,$3,\'NJ\',null,true,\'{}\',\'{}\',\'{}\',null,false)',[c,u,role]);
    const picker=async ()=>(await db.query('select resource_id from public.eva_logistics_picker($1)',[c])).rows;
    assert.deepEqual(await picker(),[]);
    await update(driver);
    const linked=await picker();
    assert.equal(linked.length,1);
    await update(driver);
    assert.deepEqual(await picker(),linked);
    await update(employee);
    assert.deepEqual(await picker(),[]);
    await update(driver);
    assert.deepEqual(await picker(),linked);
    const newDriver='43210000-0000-4000-8000-000000000009';
    await db.query("insert into public.company_members values($1,$2,true,'new@example.test',$3,'NJ','{}')",[c,newDriver,driver]);
    assert.equal((await picker()).length,2);
    assert.equal((await db.query("select has_function_privilege('authenticated','private.eva_provision_employee_driver(uuid,uuid,text)','execute') allowed")).rows[0].allowed,false);
    await db.exec(await readFile(new URL('../diagnostics/eva-driver-auto-link-revert.sql',import.meta.url),'utf8'));
    assert.equal((await db.query('select count(*)::int count from public.driver_route_assignments')).rows[0].count,2);
  } finally { await db.close(); }
});
