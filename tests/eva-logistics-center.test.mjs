import { test } from "node:test";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";

const uuid = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const [company, admin, employee, other, dispatcher] = [1,2,3,4,5].map(uuid);
const sql = (path) => readFile(path,"utf8");

test("logistics keeps legacy references, validates linkage and scopes route details", async () => {
  const db = new PGlite();
  const run = async (query, args = []) => (await db.query(query,args)).rows;
  const actor = (user) => run("select set_config('request.jwt.claim.sub',$1,false)",[user]);
  const value = async (query,args) => Object.values((await run(query,args))[0])[0];
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema private; create schema auth; create schema eva_sync;
      create function auth.uid() returns uuid language sql stable as $$select current_setting('request.jwt.claim.sub',true)::uuid$$;
      create table auth.users(id uuid,raw_user_meta_data jsonb);
      create table company_roles(company_id uuid,id uuid,name text);
      create table company_members(company_id uuid,user_id uuid,role_id uuid,additional_role_ids uuid[] default '{}',
        active boolean default true,locations text[],access_level text,email text,customer_location text,sales_rep text,
        additional_locations text[] default '{}',primary key(company_id,user_id));
      create table company_invitations(company_id uuid,driver_label text,email text,expires_at timestamptz);
      create table route_catalog(company_id uuid,kind text,label text,territory text);
      create table driver_route_assignments(company_id uuid,user_id uuid,route_label text,primary key(company_id,user_id),unique(company_id,route_label));
      create table private.eva_route_dispatch(company_id uuid,day date,sheet_id text,driver_id uuid not null,primary key(company_id,day,sheet_id));
      create table private.eva_route_activity(id bigint generated always as identity,company_id uuid,day date,sheet_id text,row_key text,
        actor_id uuid,driver_id uuid,kind text,details jsonb,recorded_at timestamptz default now(),followup_id uuid);
      create table billing_route_folders(id uuid primary key,company_id uuid,route_date date,name text,sheets jsonb,updated_at timestamptz default now());
      grant select,insert,update,delete on driver_route_assignments to authenticated;
      create table driver_delivery_results(company_id uuid,delivery_day date,sheet_id text,row_key text,invoice text,customer text,
        outcome text,payment text,amount numeric,notes text,receipt_name text,receipt_type text,receipt bytea,driver_id uuid,
        updated_at timestamptz default now(),returned boolean,complaint boolean);
      create table customers(company_id uuid,internal_id text,location_key text,fields jsonb,
        sales_rep_key text generated always as (lower(fields->>'Sales Rep')) stored);
      create table eva_sync.invoices(company_id uuid,internal_id text,payload jsonb);
      create table eva_sync.credit_memos(like eva_sync.invoices);
      create table eva_sync.customer_balances(company_id uuid,customer_id text,payload jsonb,updated_at timestamptz default now());
      create table customer_eva_details(company_id uuid,customer_id text,discount_percent numeric,business_hours text,delivery_hours text);
      create table eva_transaction_archive(company_id uuid,kind text,record_id text,document jsonb);
      create table eva_sync.publication_pilot(company_id uuid,source text,published_at timestamptz,result jsonb);
      create table eva_sync.sync_runs(company_id uuid,id uuid,source text,started_at timestamptz,status text,finished_at timestamptz);
      create table eva_sync.recovery_pilot(company_id uuid,source text,last_closed_day date);
      create function public.driver_stop_seller(uuid,date,text,text) returns table(seller text,phone text)
        language sql as $$select null::text,null::text where false$$;
      create table customer_followups(id uuid default gen_random_uuid(),company_id uuid,internal_id text,author_id uuid,
        body text,shared_notification boolean,kind text,due_at timestamptz,assignee_id uuid);
      create table customer_notifications(company_id uuid,followup_id uuid,recipient_id uuid,read_at timestamptz,due_at timestamptz);
      create function private.eva_notification_visible(uuid,uuid) returns boolean language sql as $$select true$$;
      create function private.eva_employee_customer_access(uuid,text,uuid) returns boolean language sql as
        $$select exists(select from public.company_members where (company_id,user_id)=($1,$3) and active)$$;
      create function private.location_key(text) returns text language sql immutable as $$select nullif(lower(btrim($1)),'')$$;
      create function private.followup_name_key(text) returns text language sql immutable as $$select lower(btrim($1))$$;
      create function private.role_assignment(text) returns text language sql immutable as $$select lower($1)$$;
      create function private.legacy_route_date(text) returns date language sql immutable as $$select $1::date$$;
      create function private.eva_employee_permissions(c uuid,u uuid)
        returns table(access_level text,locations text[],billing boolean,collections boolean,sales_rep_key text) language sql stable as $$
        select m.access_level,m.locations||array_remove(array_prepend(private.location_key(m.customer_location),m.additional_locations),null),false,false,private.location_key(m.sales_rep)
        from public.company_members m where (m.company_id,m.user_id)=(c,u) and m.active
      $$;
      create function private.company_access(c uuid) returns text language sql stable as
        $$select access_level from private.eva_employee_permissions(c,auth.uid())$$;
      create function private.is_location_admin(c uuid) returns boolean language sql stable as
        $$select private.company_access(c) in ('owner','admin')$$;
      create function private.lock_company_management(c uuid) returns void language plpgsql as
        $$begin if not private.is_location_admin(c) then raise insufficient_privilege; end if; end$$;
      create function private.resolve_customer_location(uuid,text,text) returns text language sql as $$select $2$$;
      create function public.update_employee_with_locations(uuid,uuid,uuid,text,text,boolean,text[],uuid[],text[])
        returns void language sql as $$update public.company_members set role_id=$3,active=$6,customer_location=null,
        additional_role_ids=$8,additional_locations=$9 where (company_id,user_id)=($1,$2)$$;
      create function private.driver_sheet_matches(uuid,text,text) returns boolean language sql stable as $$select $2=$3$$;
      create function private.eva_claim_event(uuid,uuid,jsonb) returns integer language sql as $$select null::integer$$;
      create function private.eva_finish_event(uuid,uuid,integer) returns integer language sql as $$select $3$$;
      create function public.list_route_catalog_by_territory(uuid) returns table(kind text,label text,territory text)
        language sql as $$select c.kind,c.label,c.territory from public.route_catalog c where c.company_id=$1$$;
      create view private.delivery_sheets as
        select f.company_id,f.id,f.name,f.route_date route_day,s.sheet,s.sheet_order
        from billing_route_folders f cross join lateral jsonb_array_elements(f.sheets) with ordinality s(sheet,sheet_order);
    `);
    const oldDriver = await sql("supabase/migrations/20261204014000_team_driver_assignment.sql");
    await db.exec(oldDriver.slice(oldDriver.indexOf("create function private.driver_catalog_label"),oldDriver.indexOf("create function public.list_team_driver_catalog")));
    const oldVehicle = await sql("supabase/migrations/20261204012000_seller_catalog_and_delivery_updates.sql");
    await db.exec(oldVehicle.slice(oldVehicle.indexOf("create function public.edit_catalog_vehicle"),oldVehicle.indexOf("revoke all on function public.record_driver_delivery")));
    const driver = await sql("supabase/migrations/20261214090000_eva_driver_operations.sql");
    await db.exec(driver.slice(driver.indexOf("create function private.eva_dispatch_member"),driver.indexOf("alter policy billing_route_folders_read")));
    await db.exec(driver.slice(driver.indexOf("create function private.eva_driver_route_matches"),driver.indexOf("-- Keep every existing driver reader")));
    await db.exec(driver.slice(driver.indexOf("create function public.eva_dispatch_candidates"),driver.indexOf("create function public.eva_driver_activity")));
    await run("insert into company_roles values($1,$2,'driver'),($1,$3,'dispatch')",[company,uuid(10),uuid(11)]);
    for (const [u,role,location,access] of [[admin,uuid(10),"north","owner"],[employee,uuid(10),"north","employee"],
      [other,uuid(10),"south","employee"],[dispatcher,uuid(11),"south","employee"]]) {
      await run("insert into company_members(company_id,user_id,role_id,locations,access_level,email) values($1,$2,$3,array[$4],$5,$6)",
        [company,u,role,location,access,u+"@example.test"]);
    }
    await run("insert into route_catalog values($1,'driver','Nombre legado','North'),($1,'vehicle','Van 1','North')",[company]);
    await run("insert into driver_route_assignments values($1,$2,'Nombre legado')",[company,employee]);
    const migration = await sql("supabase/migrations/20261214220000_eva_logistics_center.sql");
    const verify = (await sql("diagnostics/eva-logistics-center-verify.sql")).replace(/^\\set.*\r?\n/,"");
    const rollback = (await sql("diagnostics/eva-logistics-center-rollback.sql")).replace(/^\\set.*\r?\n/,"");
    await db.exec(migration);
    await db.exec(verify);
    await db.exec(rollback);
    await db.exec(migration);
    await actor(admin);
    const catalog = await run("select * from eva_logistics_catalog($1)",[company]);
    const driverId = catalog.find((row) => row.kind==="driver").id;
    const vehicleId = catalog.find((row) => row.kind==="vehicle").id;
    const save = "select eva_save_logistics_resource($1,$2,$3,$4,$5,$6,$7,$8,$9)";
    await run(save,[company,driverId,"driver","Nombre nuevo","North",true,null,null,employee]);
    await run(save,[company,vehicleId,"vehicle","Van Norte","North",true,"NJ-12",driverId,null]);
    await assert.rejects(run(save,[company,driverId,"driver","Nombre nuevo","North",true,null,null,other]),/esta locación/);
    await assert.rejects(run(save,[company,null,"driver","Nombre nuevo","North",true,null,null,null]),/Ya existe/);
    const independent = await value(save,[company,null,"driver","Sin cuenta","North",true,null,null,null]);
    assert.ok(independent);
    const day = "2026-12-11";
    const sheet = {id:"sheet",header:{route:"R1",driver:"Nombre legado",vehicle:"Van 1"},rows:[
      {key:"stop",kind:"INVOICE",invoiceId:"10",document:"INV10",customer:"Buyer"},
    ]};
    await run("insert into billing_route_folders values($1,$2,$3,'Route',$4)",[uuid(20),company,day,JSON.stringify([sheet])]);
    await run("insert into customers values($1,'30','north',$2)",[company,JSON.stringify({"Customer Location":"North"})]);
    await run("insert into eva_sync.invoices values($1,'10',$2)",[company,JSON.stringify({customer_id:"30",document_number:"INV10"})]);
    await run("select eva_dispatch_assign($1,$2,'sheet',$3,$4)",[company,day,employee,uuid(21)]);
    const [route] = await run("select * from eva_logistics_routes($1,$2)",[company,day]);
    assert.deepEqual([route.driver,route.vehicle,route.stops,route.status],["Nombre nuevo","Van Norte",1,"assigned"]);
    await run(save,[company,driverId,"driver","Nombre nuevo","North",false,null,null,employee]);
    const candidates = await value("select eva_dispatch_candidates($1,$2)",[company,day]);
    assert.deepEqual(candidates.drivers,[]);
    await run(save,[company,driverId,"driver","Nombre nuevo","North",false,null,null,null]);
    assert.equal(await value("select driver from eva_logistics_routes($1,$2)",[company,day]),"Nombre nuevo");
    assert.equal((await run("select * from eva_logistics_stops($1,$2,'sheet')",[company,day])).length,1);
    await actor(dispatcher);
    assert.deepEqual(await run("select * from eva_logistics_stops($1,$2,'sheet')",[company,day]),[]);
    assert.deepEqual(await run("select * from eva_logistics_routes($1,$2)",[company,day]),[]);
    await assert.rejects(run(save,[company,null,"vehicle","Van","South",true,null,null,null]),{code:"42501"});
    await assert.rejects(db.exec(rollback),/Hay datos logísticos nuevos/);
    await db.exec("rollback");

    const linkMigration = await sql("supabase/migrations/20261214230000_eva_driver_account_links.sql");
    const linkVerify = (await sql("diagnostics/eva-driver-account-links-verify.sql")).replace(/^\\set.*\r?\n/,"");
    const linkRollback = (await sql("diagnostics/eva-driver-account-links-rollback.sql")).replace(/^\\set.*\r?\n/,"");
    await db.exec(linkMigration);
    await db.exec(linkVerify);
    await db.exec(linkRollback);
    await db.exec(linkMigration);
    await actor(admin);
    const edit = "select eva_save_logistics_resource_edit($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)";
    const team = "select eva_update_employee_logistics($1,$2,$3,$4,null,true,'{}',$5,'{}',$6,$7)";
    await run("update company_members set locations='{}' where user_id=$1",[employee]);
    let directory = await value("select eva_driver_link_directory($1)",[company]);
    assert.deepEqual(directory.accounts.find(({id}) => id===employee).locations,[]);
    await assert.rejects(run(edit,[company,driverId,"driver","Nombre nuevo","North",true,null,null,employee,false]),/necesita la locación/);
    await run(edit,[company,driverId,"driver","Nombre nuevo","North",true,null,null,null,false]);
    await run(team,[company,employee,uuid(11),"North",[uuid(10)],driverId,false]);
    directory = await value("select eva_driver_link_directory($1)",[company]);
    assert.equal(directory.accounts.find(({id}) => id===employee).resource,driverId);
    await assert.rejects(run(edit,[company,independent,"driver","Sin cuenta","North",true,null,null,employee,false]),/Confirma la reasignación/);
    const today = await value("select ((now() at time zone 'America/New_York')::date)::text");
    await run("insert into billing_route_folders values($1,$2,$3,'Current',$4)",[uuid(22),company,today,JSON.stringify([sheet])]);
    await run("select eva_dispatch_assign($1,$2,'sheet',$3,$4)",[company,today,employee,uuid(23)]);
    const matches = "select private.eva_driver_route_matches($1,$2,'sheet',$3,'Nombre legado',$4)";
    assert.equal(await value(matches,[company,today,"Nombre legado",employee]),true);
    await run(edit,[company,independent,"driver","Sin cuenta","North",true,null,null,employee,true]);
    assert.equal(await value(matches,[company,today,"Sin cuenta",employee]),false);
    assert.equal(await value(matches,[company,day,"Sin cuenta",employee]),true);
    await assert.rejects(db.exec(linkRollback),/republica las rutas/);
    await db.exec("rollback");
    await assert.rejects(run(team,[company,employee,uuid(11),"North",[uuid(10)],driverId,false]),/Confirma la reasignación/);
    await run(team,[company,employee,uuid(11),"North",[uuid(10)],driverId,true]);
    assert.equal(await value(matches,[company,today,"Nombre legado",employee]),true);
    const unlocated = await value(edit,[company,null,"vehicle","Van libre",null,true,"FREE-1",null,null,false]);
    assert.ok(unlocated);
    await assert.rejects(run(edit,[company,null,"vehicle","Van libre",null,true,null,null,null,false]),/Ya existe/);
    await actor(dispatcher);
    assert.equal(await value("select eva_driver_link_directory($1)",[company]),null);
    assert.equal(await value("select count(*)::int from eva_logistics_picker($1) where label='Van libre'",[company]),1);
    await assert.rejects(run("select eva_dispatch_set_unlocated_vehicle($1,$2,'sheet','Van libre')",[company,today]),{code:"42501"});
    await actor(admin);
    await run("select eva_dispatch_set_unlocated_vehicle($1,$2,'sheet','Van libre')",[company,today]);
    assert.equal((await value("select eva_dispatch_candidates($1,$2)",[company,today])).routes[0].vehicle,"Van libre");
    await db.exec(linkVerify);

    const driverHistory = await sql("supabase/migrations/20261204015000_driver_route_history_ui.sql");
    const extract = (source, signature) => {
      const start = source.indexOf(signature);
      return source.slice(start, source.indexOf("$$;",start)+3);
    };
    await db.exec(extract(driverHistory,"create or replace function public.driver_delivery_stops")
      .replace("private.driver_sheet_matches(a.company_id,a.route_label,sheet#>>'{header,driver}')",
        "private.eva_driver_route_matches(a.company_id,f.route_day,sheet->>'id',a.route_label,sheet#>>'{header,driver}',a.user_id)"));
    await db.exec(extract(driverHistory,"create or replace function private.assigned_driver_customers"));
    await db.exec(extract(driverHistory,"create function public.driver_route_dates")
      .replace("private.field_workspace(target_company)='driver'","private.eva_has_driver_role(target_company,a.user_id)")
      .replace("private.driver_sheet_matches(f.company_id,a.route_label,f.sheet#>>'{header,driver}')",
        "private.eva_driver_route_matches(f.company_id,f.route_day,f.sheet->>'id',a.route_label,f.sheet#>>'{header,driver}',a.user_id)"));
    const workspace = await sql("supabase/migrations/20261204010000_seller_and_driver_workspaces.sql");
    await db.exec(extract(workspace,"create function public.driver_route_day"));
    await db.exec(`revoke all on function public.driver_route_day(uuid,date),public.driver_route_dates(uuid,date,date) from public;
      grant execute on function public.driver_route_day(uuid,date),public.driver_route_dates(uuid,date,date) to authenticated`);
    const calendar = await sql("supabase/migrations/20261215090000_eva_driver_calendar.sql");
    const calendarVerify = (await sql("diagnostics/eva-driver-calendar-verify.sql")).replace(/^\\set.*\r?\n/,"");
    const calendarRollback = (await sql("diagnostics/eva-driver-calendar-rollback.sql")).replace(/^\\set.*\r?\n/,"");
    await db.exec(calendar);
    await db.exec(calendarVerify);
    const tomorrow = await value("select ($1::date+1)::text",[today]);
    await run("insert into billing_route_folders values($1,$2,$3,'Tomorrow',$4)",[uuid(25),company,tomorrow,JSON.stringify([sheet])]);
    await actor(employee);
    assert.equal((await run("select * from driver_route_day($1,$2)",[company,day])).length,1);
    assert.deepEqual(await run("select * from driver_route_day($1,$2)",[company,tomorrow]),[]);
    await actor(admin);
    await run("select eva_dispatch_assign($1,$2,'sheet',$3,$4)",[company,tomorrow,employee,uuid(26)]);
    await actor(employee);
    assert.deepEqual(await run("select invoice,customer_id from driver_route_day($1,$2)",[company,tomorrow]),
      [{ invoice:"INV10",customer_id:null }]);
    assert.deepEqual(await run("select route_day::text from driver_route_dates($1,$2,$3)",[company,today,tomorrow]),
      [{route_day:tomorrow},{route_day:today}]);
    assert.deepEqual(await run("select * from driver_delivery_stops($1,$2)",[company,tomorrow]),[]);
    await actor(other);
    assert.deepEqual(await run("select * from driver_route_day($1,$2)",[company,tomorrow]),[]);
    assert.deepEqual(await run("select * from driver_route_dates($1,$2,$3)",[company,today,tomorrow]),[]);
    await db.exec(calendarRollback);
    await actor(employee);
    assert.deepEqual(await run("select * from driver_route_day($1,$2)",[company,tomorrow]),[]);
    await db.exec(calendar);
    const publicationSync = await sql("supabase/migrations/20261215100000_eva_route_publication_sync.sql");
    const publicationVerify = (await sql("diagnostics/eva-route-publication-sync-verify.sql")).replace(/^\\set.*\r?\n/,"");
    const publicationRollback = (await sql("diagnostics/eva-route-publication-sync-rollback.sql")).replace(/^\\set.*\r?\n/,"");
    await db.exec(publicationSync);
    await db.exec(publicationVerify);
    await actor(admin);
    await run("update company_members set locations=array['north'] where user_id=$1",[other]);
    await run(edit,[company,independent,"driver","Sin cuenta","North",true,null,null,other,false]);
    const updateHeader = "update billing_route_folders set sheets=jsonb_set(sheets,array['0','header',$2],to_jsonb($3::text)) where id=$1";
    const futureFolder = uuid(25);
    await run(updateHeader,[futureFolder,"vehicle","Van libre"]);
    await run(updateHeader,[futureFolder,"driver","Sin cuenta"]);
    await actor(employee);
    assert.deepEqual(await run("select * from driver_route_day($1,$2)",[company,tomorrow]),[]);
    await actor(other);
    assert.equal((await run("select * from driver_route_day($1,$2)",[company,tomorrow])).length,1);
    await actor(admin);
    const moved = await value("select ($1::date+1)::text",[tomorrow]);
    await run("update billing_route_folders set route_date=$2 where id=$1",[futureFolder,moved]);
    assert.equal(await value("select count(*)::int from private.eva_route_dispatch where (day,driver_id)=($1,$2)",[moved,other]),1);
    await run("insert into private.eva_route_activity(company_id,day,sheet_id,driver_id,kind,details) values($1,$2,'sheet',$3,'promise','{}')",[company,moved,other]);
    await assert.rejects(run(updateHeader,[futureFolder,"driver","Nombre legado"]),/historial o actividad/);
    await assert.rejects(run("delete from billing_route_folders where id=$1",[futureFolder]),/hoja publicada/);
    await assert.rejects(run("update billing_route_folders set sheets=jsonb_set(sheets,'{0,rows}','[]') where id=$1",[futureFolder]),/historial o actividad/);
    await run(updateHeader,[futureFolder,"vehicle","Van histórica"]);
    assert.equal(await value("select count(*)::int from private.eva_route_activity where kind='promise'"),1);
    const draftFolder = uuid(28);
    await run("insert into billing_route_folders values($1,$2,$3,'Draft',$4)",[draftFolder,company,tomorrow,JSON.stringify([{...sheet,id:"draft"}])]);
    await run(updateHeader,[draftFolder,"driver","Sin cuenta"]);
    assert.equal(await value("select count(*)::int from private.eva_route_dispatch where sheet_id='draft'"),0);
    await db.exec(publicationRollback);
    await db.exec(publicationSync);
    const automatic = await sql("supabase/migrations/20261215110000_eva_billing_route_assignment.sql");
    const autoVerify = (await sql("diagnostics/eva-billing-route-assignment-verify.sql")).replace(/^\\set.*\r?\n/,"");
    const autoRollback = (await sql("diagnostics/eva-billing-route-assignment-rollback.sql")).replace(/^\\set.*\r?\n/,"");
    await db.exec(automatic);
    await db.exec(autoVerify);
    const newDay = await value("select ($1::date+1)::text",[moved]);
    const activeFolder=uuid(29);
    const pendingResource=await value(edit,[company,null,"driver","Pendiente","North",true,null,null,null,false]);
    const draft = {...sheet,id:"auto",header:{...sheet.header,driver:""},rows:[]};
    await run("insert into billing_route_folders values($1,$2,$3,'Auto',$4)",[activeFolder,company,newDay,JSON.stringify([draft])]);
    assert.equal(await value("select count(*)::int from private.eva_route_dispatch where sheet_id='auto'"),0);
    const complete = {...sheet,id:"auto",header:{...sheet.header,driver:"Pendiente"}};
    await run("update billing_route_folders set sheets=$2 where id=$1",[activeFolder,JSON.stringify([complete])]);
    assert.deepEqual(await run("select driver_id,resource_id from private.eva_route_dispatch where sheet_id='auto'"),
      [{driver_id:null,resource_id:pendingResource}]);
    await run(edit,[company,pendingResource,"driver","Pendiente","North",true,null,null,employee,true]);
    await actor(employee);
    assert.equal((await run("select * from driver_route_day($1,$2)",[company,newDay])).length,1);
    const notices = await run("select * from eva_route_notices($1)",[company]);
    assert.equal(notices[0].event,"assigned");
    await actor(other);
    assert.deepEqual(await run("select * from eva_route_notices($1)",[company]),[]);
    await run("select eva_read_route_notice($1,$2)",[company,notices[0].id]);
    await actor(employee);
    assert.equal((await run("select * from eva_route_notices($1)",[company]))[0].read_at,null);
    await actor(admin);
    await run(updateHeader,[activeFolder,"driver","Sin cuenta"]);
    await actor(employee);
    assert.deepEqual(await run("select * from driver_route_day($1,$2)",[company,newDay]),[]);
    assert.equal((await run("select * from eva_route_notices($1)",[company]))[0].event,"reassigned");
    await actor(other);
    assert.equal((await run("select * from driver_route_day($1,$2)",[company,newDay])).length,1);
    await assert.rejects(run("select eva_save_rep_contact($1,'9','1',null,null)",[company]),{code:"42501"});
    await actor(admin);
    await run("update eva_sync.invoices set payload=payload||'{\"sales_rep_id\":\"9\",\"sales_rep\":\"Seller\"}'::jsonb");
    await run("select eva_save_rep_contact($1,'9','555',null,'rep@example.test')",[company]);
    assert.equal((await run("select * from eva_commercial_rep_directory($1)",[company]))[0].delivery_routes.length>0,true);
    const beforeReplay=await value("select count(*)::int from private.eva_route_notices");
    await run(updateHeader,[activeFolder,"driver","Sin cuenta"]);
    assert.equal(await value("select count(*)::int from private.eva_route_notices"),beforeReplay);
    await run(updateHeader,[activeFolder,"driver",""]);
    await actor(other);
    assert.deepEqual(await run("select * from driver_route_day($1,$2)",[company,newDay]),[]);
    assert.equal((await run("select * from eva_route_notices($1)",[company]))[0].event,"cancelled");
    await actor(admin);
    const pushMigration=await sql("supabase/migrations/20261215120000_eva_web_push.sql");
    const pushVerify=(await sql("diagnostics/eva-web-push-verify.sql")).replace(/^\\set.*\r?\n/,"");
    const pushRollback=(await sql("diagnostics/eva-web-push-rollback.sql")).replace(/^\\set.*\r?\n/,"");
    await db.exec(pushMigration);
    await db.exec(pushVerify);
    const token="t".repeat(64);
    await run("insert into private.eva_push_worker_config values(true,sha256(convert_to($1,'UTF8')))",[token]);
    const register="select eva_push_register($1,$2,$3)";
    const endpoint="https://web.push.apple.com/synthetic-subscription";
    await actor(other);
    await run(register,[endpoint,"A".repeat(87),"B".repeat(22)]);
    assert.equal(await value("select eva_push_test($1)",[endpoint]),true);
    assert.equal(await value("select eva_push_test($1)",[endpoint]),false);
    await assert.rejects(run(register,["https://fcm.googleapis.com.invalid/unenrolled","A".repeat(87),"B".repeat(22)]),{code:"22023"});
    await assert.rejects(run("select * from eva_push_claim($1)",["invalid"]),{code:"42501"});
    await actor(admin);
    await run("insert into private.eva_route_notices(company_id,recipient,day,sheet_id,route,stops,event) values($1,$2,$3,'sheet','R1',1,'assigned')",[company,other,moved]);
    const batch=await run("select * from eva_push_claim($1)",[token]);
    assert.deepEqual(batch.map(({kind})=>kind).sort(),["route","test"]);
    assert.deepEqual(await run("select * from eva_push_claim($1)",[token]),[]);
    const testJob=batch.find(({kind})=>kind==="test");
    const routeJob=batch.find(({kind})=>kind==="route");
    await run("select eva_push_finish($1,$2,$3,'retry')",[token,testJob.id,testJob.lease]);
    assert.equal(await value("select count(*)::int from private.eva_push_jobs where completed_at is null and due_at>now()"),1);
    await run("select eva_push_finish($1,$2,$3,'gone')",[token,routeJob.id,routeJob.lease]);
    await actor(other);
    assert.equal(await value("select eva_push_status($1)",[endpoint]),false);
    await run(register,[endpoint,"A".repeat(87),"B".repeat(22)]);
    await run("update company_members set active=false where user_id=$1",[other]);
    await run("insert into private.eva_route_notices(company_id,recipient,day,sheet_id,route,stops,event) values($1,$2,$3,'sheet','R1',1,'assigned')",[company,other,moved]);
    assert.deepEqual(await run("select * from eva_push_claim($1)",[token]),[]);
    await db.exec(extract(driver,"create function public.eva_driver_event"));
    await db.exec(extract(driver,"create function private.eva_audit_delivery"));
    await db.exec(extract(driver,"create function private.eva_driver_followup_recipients"));
    await db.exec(`
      create trigger eva_audit_delivery after insert or update on public.driver_delivery_results for each row execute function private.eva_audit_delivery();
      create function private.assigned_driver_stop_customer(c uuid,d date,s text,r text) returns table(customer_id text)
        language sql as $$select '30'::text from public.driver_delivery_stops(c,d) x where (x.sheet_id,x.row_key)=(s,r)$$;
    `);
    const protection=await sql("supabase/migrations/20261215130000_eva_route_access_and_corrections.sql");
    const protectionVerify=(await sql("diagnostics/eva-route-access-and-corrections-verify.sql")).replace(/^\\set.*\r?\n/,"");
    const protectionRollback=(await sql("diagnostics/eva-route-access-and-corrections-rollback.sql")).replace(/^\\set.*\r?\n/,"");
    await db.exec(protection);
    await db.exec(protectionVerify);
    await actor(admin);
    await run("update company_members set active=true where user_id=$1",[other]);
    assert.equal(await value(matches,[company,newDay,"Sin cuenta",other]),false);
    await run(updateHeader,[activeFolder,"driver","Sin cuenta"]);
    await actor(other);
    assert.equal((await run("select * from driver_route_day($1,$2)",[company,newDay])).length,1);
    await actor(admin);
    const deliveryFolder=uuid(40);
    const rows=[...sheet.rows,{key:"credit",kind:"CREDIT",invoiceId:"15",document:"CM15",customer:"Buyer"}];
    await run("insert into eva_sync.credit_memos values($1,'15','{\"customer_id\":\"30\",\"document_number\":\"CM15\"}')",[company]);
    await run("insert into billing_route_folders values($1,$2,$3,'Correction',$4)",[deliveryFolder,company,today,
      JSON.stringify([{...sheet,id:"corr",header:{...sheet.header,driver:"Pendiente"},rows}])]);
    await run("insert into company_roles values($1,$2,'sales')",[company,uuid(41)]);
    await run("update company_members set role_id=$2,locations=array['north'],sales_rep='Seller' where user_id=$1",[dispatcher,uuid(41)]);
    await run("update customers set fields=fields||'{\"Sales Rep\":\"Seller\"}'::jsonb where company_id=$1",[company]);
    await actor(dispatcher);
    await run(register,["https://web.push.apple.com/synthetic-seller","A".repeat(87),"B".repeat(22)]);
    await actor(employee);
    const card=await value("select eva_driver_stop_card($1,$2,'corr','stop')",[company,today]);
    assert.deepEqual(card.documents.map(({number})=>number),["INV10","CM15"]);
    await actor(other);
    assert.equal(await value("select eva_driver_stop_card($1,$2,'corr','stop')",[company,today]),null);
    await actor(employee);
    await run("insert into driver_delivery_results(company_id,delivery_day,sheet_id,row_key,invoice,outcome,payment,receipt_name,receipt,driver_id) values($1,$2,'corr','stop','INV10','delivered','unpaid','evidence.png',decode('AA','hex'),$3)",[company,today,employee]);
    await run("select eva_correct_delivery($1,$2,'corr','stop','failed','New details','Customer unavailable',$3)",[company,today,uuid(45)]);
    assert.deepEqual(await run("select outcome,receipt_name from driver_delivery_results where sheet_id='corr'"),
      [{outcome:"failed",receipt_name:"evidence.png"}]);
    assert.equal(await value("select details->>'previous_outcome' from private.eva_route_activity where sheet_id='corr' and kind='delivery_corrected'"),"delivered");
    await run("select eva_driver_event($1,$2,'corr','stop','message','Mensaje de prueba',null,$3)",[company,today,uuid(46)]);
    assert.ok((await run("select * from eva_push_claim($1)",[token])).some(job=>job.kind==="followup"));
    await assert.rejects(run("update driver_delivery_results set amount=99 where sheet_id='corr'"),{code:"42501"});
    await actor(dispatcher);
    assert.ok((await run("select * from eva_seller_delivery_day($1,$2)",[company,today])).some(row=>row.document==="INV10" && row.outcome==="failed"));
    await actor(other);
    assert.deepEqual(await run("select * from eva_seller_delivery_day($1,$2)",[company,today]),[]);
    const publicationBase=await sql("supabase/migrations/20261208022000_ev_provisional_publication.sql");
    await db.exec(extract(publicationBase,"create function eva_sync.ev_numeric"));
    const operatingCard=await sql("supabase/migrations/20261215140000_eva_delivery_operating_card.sql");
    const cardVerify=(await sql("diagnostics/eva-delivery-operating-card-verify.sql")).replace(/^\\set.*\r?\n/,"");
    const cardRollback=(await sql("diagnostics/eva-delivery-operating-card-rollback.sql")).replace(/^\\set.*\r?\n/,"");
    await db.exec(operatingCard);
    await db.exec(cardVerify);
    await actor(admin);
    await run("update customers set fields=fields||'{\"Terms\":\"COD HOT\"}'::jsonb where company_id=$1",[company]);
    await run("insert into eva_sync.customer_balances(company_id,customer_id,payload) values($1,'30','{\"balance\":\"375.50\"}')",[company]);
    await run("insert into customer_eva_details values($1,'30',2.25,'09:00–17:00','10:00–12:00')",[company]);
    await run("update eva_sync.invoices set payload=payload||'{\"amount\":\"190.00\",\"amount_remaining\":\"110.00\",\"status\":\"Open\"}'::jsonb where company_id=$1",[company]);
    await run("update eva_sync.credit_memos set payload=payload||'{\"amount\":\"-30.00\",\"amount_remaining\":\"15.00\",\"status\":\"Open\"}'::jsonb where company_id=$1",[company]);
    const readyFolder=uuid(48);
    const extraInvoice={...sheet.rows[0],key:"extra",invoiceId:"11",document:"INV11",amount:20};
    await run("insert into eva_sync.invoices values($1,'11','{\"customer_id\":\"30\",\"document_number\":\"INV11\",\"amount\":\"20\",\"amount_remaining\":\"20\"}')",[company]);
    const operatingSheet={...sheet,id:"ready",header:{...sheet.header,driver:"Pendiente"},rows:[{...rows[0],amount:110},{...rows[1],amount:-15},extraInvoice]};
    await run("insert into billing_route_folders values($1,$2,$3,'Ready',$4)",[readyFolder,company,today,JSON.stringify([operatingSheet])]);
    await actor(employee);
    const extended=await value("select eva_driver_stop_card($1,$2,'ready','stop')",[company,today]);
    assert.equal(extended.terms,"COD HOT");
    assert.equal(extended.account_balance,375.5);
    assert.equal(extended.route_net,115);
    assert.equal(extended.discount,2.25);
    assert.deepEqual(extended.documents.map(doc=>[doc.number,doc.original,doc.available]),
      [["INV10",190,110],["CM15",30,15],["INV11",20,20]]);
    await run("insert into driver_delivery_results(company_id,delivery_day,sheet_id,row_key,invoice,outcome,payment,driver_id) values($1,$2,'ready','extra','INV11','delivered','unpaid',$3)",[company,today,employee]);
    await actor(dispatcher);
    const sellerStops=await run("select * from eva_seller_delivery_progress($1,$2)",[company,today]);
    assert.ok(sellerStops.some(row=>row.document==="INV11"&&row.outcome==="delivered"&&!row.next_stop));
    assert.ok(sellerStops.some(row=>row.document==="INV10"&&row.next_stop&&row.portfolio_completed===1));
    await actor(other);
    assert.deepEqual(await run("select * from eva_seller_delivery_progress($1,$2)",[company,today]),[]);
    assert.equal(await value("select eva_driver_stop_card($1,$2,'ready','stop')",[company,today]),null);
    await db.exec(`
      create schema eva_compact;
      create table eva_compact.sales_live_checkpoint(company_id uuid, observed_at timestamptz, modified_day date);
      create table eva_sync.sync_sources(source text,interval_minutes integer);
      create table eva_sync.sync_checkpoints(company_id uuid,source text,covered_through date);
      create table eva_sync.customers(company_id uuid,payload jsonb);
      create table private.eva_netsuite_sync_schedule(company_id uuid,completed_at timestamptz);
      create function public.last_eva_netsuite_sync(uuid) returns timestamptz language sql as $$select now()$$;
      grant execute on function public.last_eva_netsuite_sync(uuid) to authenticated;
      insert into eva_sync.sync_sources values('payments',5);
    `);
    const adminMigration = "supabase/migrations/20261215150000_eva_admin_sync_diagnostics.sql";
    await db.exec(await sql(adminMigration));
    await db.exec(await sql("diagnostics/eva-admin-sync-diagnostics-verify.sql"));
    await actor(employee);
    assert.deepEqual(await run("select * from eva_admin_capture_status($1)",[company]),[]);
    assert.deepEqual(await run("select * from eva_admin_rep_catalog($1)",[company]),[]);
    assert.deepEqual(await value("select eva_admin_rep_details($1,'91','sheets',0)",[company]),[]);
    await actor(admin);
    assert.equal((await run("select * from eva_admin_capture_status($1)",[company]))[0].source,"payments");
    assert.deepEqual(await run("select * from eva_admin_capture_status($1)",[uuid(100)]),[]);
    await run(`insert into eva_sync.customers values($1,'{"sales_rep_id":"91","sales_rep":"Sin Ventas","internal_id":"30","customer_location":"North","territory":"West"}')`,[company]);
    assert.equal((await run("select * from eva_admin_rep_catalog($1) where rep_id='91'",[company]))[0].linked,0);
    const sheets = await value("select eva_admin_rep_details($1,'91','sheets',0)",[company]);
    assert.ok(sheets.some(row => row.document==="INV11"));
    await run(`update eva_sync.customer_balances set payload=payload||'{"overdue_balance":"90.00"}' where company_id=$1`,[company]);
    await actor(employee);
    assert.equal((await value("select eva_driver_stop_card($1,$2,'ready','stop')",[company,today])).overdue_balance,90);

    await db.exec(`
      create function private.can_read_customer(uuid,text,text) returns boolean language sql stable as $$
        select private.is_location_admin($1)
      $$;
      create function private.customer_quick_financial_access(uuid,text) returns boolean language sql stable as $$
        select private.is_location_admin($1)
      $$;
      create function public.load_customer_financial_summary_legacy_20261208(uuid,text)
        returns table(kind text,documents jsonb,queried_at timestamptz) language sql as $$select null::text,null::jsonb,null::timestamptz where false$$;
      create function public.load_driver_stop_finances(uuid,text,date,text,text)
        returns table(kind text,documents jsonb,queried_at timestamptz) language sql as $$select null::text,null::jsonb,null::timestamptz where false$$;
      create function eva_sync.filter_document_array(uuid,text,jsonb) returns jsonb language sql as $$select $3$$;
      alter table customers add unique(company_id,internal_id);
      alter table customer_eva_details add unique(company_id,customer_id);
      alter table eva_sync.invoices add column updated_at timestamptz default now();
      alter table eva_sync.credit_memos add column updated_at timestamptz default now();
      alter table eva_sync.customers add column internal_id text generated always as (payload->>'internal_id') stored;
    `);
    await db.exec(await sql("supabase/migrations/20261215160000_eva_customer_operating_notes.sql"));
    await db.exec(await sql("diagnostics/eva-customer-operating-notes-verify.sql"));
    await actor(admin);
    const importNote = "select private.eva_import_customer_note($1,'30','Fixture Shop',2,'Store instruction',$2,$3)";
    const workbookBatch = "a".repeat(64);
    await run(`update public.customers set fields=fields||'{"Company Name":"Fixture Shop","Comments":"Original note"}' where company_id=$1 and internal_id='30'`,[company]);
    await run(`update eva_sync.customers set payload=payload||'{"company_name":"Fixture Shop"}' where company_id=$1`,[company]);
    assert.equal(await value(importNote,[company,4,workbookBatch]),"review_discount");
    assert.equal(await value(importNote,[company,2.25,workbookBatch]),"note");
    assert.equal(await value(importNote,[company,2.25,workbookBatch]),"already_processed");
    assert.equal(await value("select count(*) from public.eva_customer_comment_history($1,'30')",[company]),1);
    assert.equal(await value("select fields->>'Comments' from public.customers where company_id=$1 and internal_id='30'",[company]),"Original note");
    await run(`update eva_sync.invoices set payload=payload||'{"currency":"USD","memo":"Document memo"}' where company_id=$1`,[company]);
    await run(`update eva_sync.credit_memos set payload=payload||'{"currency":"USD","customer_id":"30"}' where company_id=$1`,[company]);
    await run(`insert into eva_sync.invoices(company_id,internal_id,payload) values($1,'31','{"customer_id":"30","currency":"USD","document_number":"INV31","amount_remaining":"10.00"}')`,[company]);
    await actor(employee);
    const finalCard=await value("select eva_driver_stop_card($1,$2,'ready','stop')",[company,today]);
    assert.equal(finalCard.account_balance,375.5);
    assert.equal(finalCard.customer_comment,"Original note");
    assert.equal(finalCard.notes[0].body,"Store instruction");
    assert.equal(finalCard.documents.find(doc=>doc.number==="INV10").memo,"Document memo");
    assert.ok(finalCard.financial.find(row=>row.kind==="invoices").documents.some(doc=>doc.number==="INV31"));
    await actor(other);
    assert.equal(await value("select eva_driver_stop_card($1,$2,'ready','stop')",[company,today]),null);
    assert.equal(await value("select count(*) from public.eva_customer_comment_history($1,'30')",[company]),0);
    await assert.rejects(run("select public.eva_append_customer_comment($1,'30','Denied',$2)",[company,uuid(97)]),/insufficient_privilege/);
    await actor(admin);
    const appendNote = "select public.eva_append_customer_comment($1,'30','Follow-up instruction',$2)";
    assert.equal(await value(appendNote,[company,uuid(98)]),uuid(98));
    assert.equal(await value(appendNote,[company,uuid(98)]),uuid(98));
    assert.equal(await value("select count(*) from public.eva_customer_comment_history($1,'30')",[company]),2);
    const revertImport = (await sql("diagnostics/eva-customer-workbook-rollback.sql"))
      .replace(/^\\set.*\r?\n/,"").replace(":'workbook_batch'", `'${workbookBatch}'`);
    await db.exec(revertImport);
    assert.equal(await value("select count(*) from public.eva_customer_comment_history($1,'30')",[company]),1);
    assert.equal(await value("select discount_percent::double precision from customer_eva_details where company_id=$1 and customer_id='30'",[company]),2.25);
    await db.exec(await sql("diagnostics/eva-customer-operating-notes-rollback.sql"));
    await actor(employee);
    await db.exec(await sql("diagnostics/eva-admin-sync-diagnostics-rollback.sql"));
    assert.equal((await value("select eva_driver_stop_card($1,$2,'ready','stop')",[company,today])).overdue_balance,undefined);
    await db.exec(cardRollback);
    await db.exec(protectionRollback);
    assert.equal(await value(matches,[company,newDay,"Sin cuenta",employee]),false);
    await db.exec(pushRollback);
    await actor(admin);
    await db.exec(await sql("supabase/migrations/20261216211000_eva_billing_operational_crew.sql"));
    await db.exec(await sql("diagnostics/eva-billing-operational-crew-verify.sql"));
    await run("update company_members set role_id=$2,locations=array['south'] where user_id=$1",[dispatcher,uuid(11)]);
    await run("update company_members set role_id=$2, additional_role_ids='{}', access_level='employee' where user_id=$1",[employee,uuid(10)]);
    const employeeLocations=await run("select locations from company_members where user_id=$1",[employee]);
    await run("update company_members set active=false where user_id=$1",[employee]);
    assert.ok(!(await run("select label from eva_billing_driver_options($1)",[company])).some(row=>row.label==="Pendiente"));
    await run("update company_members set active=true where user_id=$1",[employee]);
    const roster = () => run("select label,territory from eva_billing_driver_options($1) order by label",[company]);
    const unlinked = await value(edit,[company,null,"driver","Sin cuenta Sur","South",true,null,null,null,false]);
    await run("insert into route_catalog(company_id,kind,label,territory) values($1,'driver','Sin locacion',null)",[company]);
    assert.ok((await roster()).some(row=>row.label==="Sin cuenta Sur" && row.territory==="South"));
    await actor(dispatcher);
    assert.ok((await roster()).some(row=>row.label==="Pendiente" && row.territory==="North"));
    assert.ok((await roster()).some(row=>row.label==="Sin locacion" && row.territory===null));
    assert.deepEqual(await run("select * from eva_billing_driver_options($1)",[uuid(999)]),[]);
    await actor(employee);
    assert.deepEqual(await roster(),[]);
    await actor(admin);
    await run("update customers set location_key='south' where company_id=$1 and internal_id='30'",[company]);
    const crossDay=await value("select ($1::date+2)::text",[newDay]);
    const cross={...sheet,id:"cross-loc",header:{...sheet.header,territory:"South",driver:"Pendiente"}};
    await actor(dispatcher);
    await run("insert into billing_route_folders values($1,$2,$3,'Cross',$4)",[uuid(96),company,crossDay,JSON.stringify([cross])]);
    assert.deepEqual(await run("select driver_id from private.eva_route_dispatch where sheet_id='cross-loc'"),[{driver_id:employee}]);
    assert.deepEqual(await run("select locations from company_members where user_id=$1",[employee]),employeeLocations);
    await actor(employee);
    assert.equal((await run("select invoice from driver_route_day($1,$2)",[company,crossDay]))[0].invoice,"INV10");
    await actor(other);
    assert.deepEqual(await run("select invoice from driver_route_day($1,$2)",[company,crossDay]),[]);
    await actor(admin);
    const unknown={...cross,id:"unknown",rows:cross.rows.map(row=>({...row,document:"INV-invalid"}))};
    await assert.rejects(run("insert into billing_route_folders values($1,$2,$3,'Unknown',$4)",
      [uuid(95),company,crossDay,JSON.stringify([unknown])]),/identificadores/);
    const manual={...cross,id:"manual",header:{...cross.header,driver:"Sin cuenta Sur"}};
    await run("insert into billing_route_folders values($1,$2,$3,'Manual',$4)",[uuid(94),company,crossDay,JSON.stringify([manual])]);
    assert.deepEqual(await run("select driver_id,resource_id from private.eva_route_dispatch where sheet_id='manual'"),
      [{driver_id:null,resource_id:unlinked}]);
    await db.exec(await sql("diagnostics/eva-billing-operational-crew-revert.sql"));
    assert.equal(await value("select count(*)::int from private.eva_route_dispatch where sheet_id in ('cross-loc','manual')"),2);
    await db.exec(autoRollback);
  } finally { await db.close(); }
});
