import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { reviewPaymentTotals } from "../app/route-review-totals.ts";

const sql = path => readFile(new URL("../" + path, import.meta.url), "utf8");
const id = value => "00000000-0000-4000-8000-" + String(value).padStart(12,"0");
const company=id(10),other=id(11),driver=id(1),collections=id(2),seller=id(3),elsewhere=id(4),billing=id(5),otherSeller=id(6);

test("cash and cheque totals exclude ambiguous repeated records and preserve unknown verification",()=>{
  const single={customer_id:"1",amount:12.35,checked_amount:null,payment:"cash",checked_method:null,reference:null,checked_reference:null,state:"pending"};
  const check={...single,customer_id:"2",amount:22,checked_amount:21,payment:"check",checked_method:"check",reference:" 222 ",state:"approved"};
  const result=reviewPaymentTotals([single,check,{...check,customer_id:"3",reference:"222"}]);
  assert.equal(result.excluded,2);
  assert.deepEqual(result.groups,[{method:"cash",reported:1235,checked:null,unknown:1,reportedCount:1,pending:1,approved:0}]);
});

test("route review is authorized, versioned and repeatable without duplicate writes", async () => {
  const db=new PGlite();
  try {
    await db.exec(`
      create schema private;create schema auth;
      create role authenticated;create role anon;create role service_role;
      create function auth.uid() returns uuid language sql stable as $$select current_setting('test.actor')::uuid$$;
      create table public.billing_route_folders(id uuid,company_id uuid,sheets jsonb,route_date date);
      create view private.delivery_sheets as select f.company_id,f.id,f.route_date route_day,s.sheet from public.billing_route_folders f cross join lateral jsonb_array_elements(f.sheets) s(sheet);
      create table private.eva_route_dispatch(company_id uuid,day date,sheet_id text,resource_id uuid,driver_label text);
      create table public.customers(company_id uuid,internal_id text,location_key text,sales_rep_key text,fields jsonb);
      create table public.route_catalog(company_id uuid,resource_id uuid,display_name text);
      create table public.driver_delivery_results(company_id uuid,driver_id uuid,delivery_day date,sheet_id text,row_key text,invoice text,
        outcome text,payment text,amount numeric,payment_reference text,notes text,receipt_name text,updated_at timestamptz);
      create table private.eva_route_activity(id bigint generated always as identity,company_id uuid,day date,sheet_id text,row_key text,
        actor_id uuid,driver_id uuid,followup_id uuid,kind text,details jsonb,recorded_at timestamptz default now());
      create table public.customer_followups(id uuid default gen_random_uuid(),company_id uuid,internal_id text,body text,shared_notification boolean,kind text);
      create table public.customer_notifications(followup_id uuid,company_id uuid,recipient_id uuid);
      create table private.events(c uuid,u uuid,k uuid,p jsonb,result integer,primary key(c,u,k));
      create function private.eva_claim_event(c uuid,event_id uuid,payload jsonb) returns integer language plpgsql as $$
      begin
        insert into private.events values(c,auth.uid(),event_id,payload,null) on conflict do nothing;
        if found then return null;end if;
        if (select e.p from private.events e where (e.c,e.u,e.k)=($1,auth.uid(),$2))<>payload then raise exception 'reused';end if;
        return (select e.result from private.events e where (e.c,e.u,e.k)=($1,auth.uid(),$2));
      end $$;
      create function private.eva_finish_event(c uuid,event_id uuid,result integer) returns integer language sql as $$
        update private.events e set result=$3 where (e.c,e.u,e.k)=($1,auth.uid(),$2) returning e.result
      $$;
      create function private.eva_employee_permissions(c uuid,u uuid) returns table(access_level text,workspace text,locations text[],sales_rep_key text,collections boolean,billing boolean)
      language sql stable as $$
        select 'employee',case when u='${driver}' then 'driver' when u in ('${seller}','${otherSeller}') then 'seller' else 'management' end,
          case when u='${elsewhere}' then array['other'] else array['nj'] end,
          case when u='${seller}' then 'rep' when u='${otherSeller}' then 'another' end,u in ('${collections}','${elsewhere}'),u='${billing}'
        where c='${company}' and u in ('${driver}','${collections}','${seller}','${elsewhere}','${billing}','${otherSeller}')
      $$;
      create function private.eva_sales_seller(c uuid) returns boolean language sql stable as $$ select c='${company}' and auth.uid() in ('${seller}','${otherSeller}') $$;
      create function private.eva_delivery_document_customer(c uuid,doc jsonb) returns text language sql as $$select doc->>'customerId'$$;
      create function public.driver_delivery_stops(c uuid,d date) returns table(sheet_id text,row_key text,invoice text)
      language sql as $$select f.sheet->>'id',doc->>'key',doc->>'document'
        from private.delivery_sheets f join private.eva_route_dispatch a on (a.company_id,a.day,a.sheet_id)=(f.company_id,f.route_day,f.sheet->>'id')
        cross join lateral jsonb_array_elements(f.sheet->'rows') doc
        where (f.company_id,f.route_day,a.resource_id)=($1,$2,auth.uid())$$;
      create function public.eva_record_driver_delivery_once(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text,uuid)
      returns integer language sql as $$
        insert into public.driver_delivery_results
        select $1,auth.uid(),$2,$3,$4,t.invoice,$5,$6,$7,null,$8,$13,clock_timestamp()
        from public.driver_delivery_stops($1,$2) t where (t.sheet_id,t.row_key)=($3,$4)
        returning 1
      $$;
      create function private.test_block_report_update() returns trigger language plpgsql as $$
      begin
        if current_setting('fixture.protect_report',true)='on' then
          raise exception 'La fila financiera no puede cambiar';
        end if;
        return new;
      end $$;
      create trigger test_block_report_update before update on public.driver_delivery_results
      for each row execute function private.test_block_report_update();
      create function public.eva_edit_driver_delivery(uuid,date,text,text,timestamptz,jsonb,uuid)
      returns integer language sql as $$
        update public.driver_delivery_results set outcome=$6->>'outcome',payment=$6->>'payment',
          amount=($6->>'amount')::numeric,payment_reference=$6->>'reference',updated_at=clock_timestamp()
          where (company_id,delivery_day,sheet_id,row_key,driver_id,updated_at)=($1,$2,$3,$4,auth.uid(),$5)
          returning 1
      $$;
      create function private.assigned_driver_stop_customer(c uuid,d date,s text,r text) returns table(customer_id text)
      language sql as $$select 'cust'::text where c='${company}' and auth.uid()='${driver}' and s='sheet' and r in ('r1','r2')$$;
      create function private.eva_driver_followup_recipients(c uuid,customer text) returns table(user_id uuid,receives_calendar boolean,receives_sales boolean)
      language sql as $$select '${seller}'::uuid,false,true where c='${company}' and customer='cust'$$;
      insert into public.customers values('${company}','cust','nj','rep','{"Company Name":"Cliente","Customer Location":"NJ","Sales Rep":"Rep"}');
      insert into public.billing_route_folders values('${id(12)}','${company}', '[{"id":"sheet","name":"Principal","header":{"route":"Ruta 1","mileage":"10"},"rows":[
        {"key":"r1","customerId":"cust","kind":"INVOICE","document":"INV1","amount":120},
        {"key":"r2","customerId":"cust","kind":"INVOICE","document":"INV2","amount":80}]}]',(now() at time zone 'America/New_York')::date);
      insert into private.eva_route_dispatch select company_id,route_date,'sheet','${driver}','Chofer' from public.billing_route_folders;
    `);
    await db.exec(await sql("diagnostics/eva-route-review-preflight.sql"));
    await db.exec(await sql("supabase/migrations/20261216130000_eva_route_review.sql"));
    await db.exec(await sql("diagnostics/eva-route-review-verify.sql"));
    const [{day}]=(await db.query("select route_date::text as day from public.billing_route_folders")).rows;
    const actor=async who=>db.query("select set_config('test.actor',$1,false)",[who]);
    const get=async(c=company)=>(await db.query("select public.eva_route_review_page($1,$2,$2,'{}',0) as data",[c,day])).rows[0].data;
    const change=(row,action,fields={})=>({day,sheet_id:row.sheet_id,row_key:row.row_key,source_version:row.source_version,
      version:row.version,driver_id:row.driver_id,invoice:row.invoice,operation:action,...fields});
    const apply=async(actions,key)=>(await db.query("select public.eva_save_route_reviews($1,$2,$3) as result",[company,JSON.stringify(actions),id(key)])).rows[0].result;
    const initialReport=(row,patch,key)=>db.query("select public.eva_save_route_driver_report($1,$2,'sheet',$3,null,$4,$5)",[company,day,row,JSON.stringify(patch),id(key)]);
    await actor(billing);
    assert.deepEqual((await get()).map(row=>row.state),[null,null]);
    assert.equal((await get())[0].can_review,false);
    await actor(driver);
    const checkReport={outcome:"delivered",payment:"check",payment_state:"paid",amount:"100.00",check_number:"CHK1",notes:"notas"};
    await db.exec("set fixture.protect_report='on'");
    await initialReport("r1",checkReport,90);
    await initialReport("r1",checkReport,90);
    await initialReport("r2",{outcome:"failed",payment_state:"unpaid",failure_reason:"Local cerrado"},91);
    await db.exec("set fixture.protect_report='off'");
    assert.equal((await db.query("select count(*)::int n from public.driver_delivery_results")).rows[0].n,2);
    await actor(collections);
    let rows=await get();
    assert.deepEqual(rows.map(row=>row.state),["pending","pending"]);
    assert.deepEqual(await get(other),[]);
    await actor(driver);
    await assert.rejects(apply([change(rows[0],"start")],92),/Cobranzas/);
    await actor(billing);
    await assert.rejects(apply([change(rows[0],"start")],93),/Cobranzas/);
    await actor(otherSeller);
    assert.deepEqual(await get(),[]);
    await actor(collections);
    assert.equal(await apply(rows.map(row=>change(row,"start")),100),2);
    assert.equal(await apply(rows.map(row=>change(row,"start")),100),2);
    await assert.rejects(apply([change(rows[0],"start")],101),/cambió/);
    rows=await get();
    await db.exec("update private.eva_route_driver_details set payment_state='pending' where row_key='r2'");
    await assert.rejects(apply([change(rows[1],"approve")],113),/pendiente de registrar/);
    await assert.rejects(apply([change(rows[0],"approve",{checked_amount:"100",checked_method:"check",checked_reference:"CHK1"}),
      change(rows[1],"approve")],114),/pendiente de registrar/);
    assert.deepEqual((await get()).map(row=>row.state),["reviewing","reviewing"]);
    assert.equal((await db.query("select count(*)::int n from public.customer_notifications")).rows[0].n,0);
    await db.exec("update private.eva_route_driver_details set payment_state='unpaid' where row_key='r2'");
    await assert.rejects(apply([change(rows[0],"approve",{checked_amount:"99.00",checked_method:"check",checked_reference:"CHK1"})],102),/diferencia/);
    assert.equal(await apply([change(rows[0],"approve",{checked_amount:"99.00",checked_method:"check",checked_reference:"CHK1",reason:"Diferencia física"}),
      change(rows[1],"approve")],103),2);
    rows=await get();
    assert.deepEqual(rows.map(row=>row.state),["approved","approved"]);
    assert.equal(rows[0].amount,100);
    assert.equal(rows[0].checked_amount,99);
    await actor(elsewhere);
    assert.deepEqual(await get(),[]);
    await assert.rejects(apply([change(rows[0],"reopen",{reason:"Revisar cheque"})],104),/autorizada/);
    await actor(seller);
    assert.equal((await get())[0].state,"approved");
    assert.deepEqual((await get())[0].header,{});
    await assert.rejects(apply([change(rows[0],"reopen",{reason:"Revisar cheque"})],105),/Cobranzas/);
    await actor(collections);
    assert.equal(await apply([change(rows[0],"reopen",{reason:"Revisar cheque"})],106),1);
    await db.exec("update public.driver_delivery_results set updated_at=clock_timestamp(),amount=110 where row_key='r1'");
    assert.equal((await get())[0].state,"pending");
    assert.equal((await get())[0].checked_amount,null);
    await actor(driver);
    const metadata=async()=>(await db.query("select public.eva_route_driver_metadata($1,$2,'sheet','r1') data",[company,day])).rows[0].data;
    const previous=await metadata();
    const payment={outcome:"delivered",payment:"check",payment_state:"part_paid",amount:"45.50",
      check_number:"CH50",promise_due:day,reason:"Corrección de cobro"};
    const report=(key,patch,version=previous.version)=>db.query(
      "select public.eva_save_route_driver_report($1,$2,'sheet','r1',$3,$4,$5)",[company,day,version,JSON.stringify(patch),id(key)]);
    await assert.rejects(report(107,{...payment,outcome:"partial"}),/estado/);
    await assert.rejects(report(108,{...payment,check_number:""}),/importe/);
    await report(109,payment);
    const modified=await metadata();
    assert.equal(modified.payment_state,"part_paid");
    assert.equal(modified.check_number,"CH50");
    assert.equal(modified.promise_due,day);
    await report(109,payment);
    assert.deepEqual(await metadata(),modified);
    await assert.rejects(report(110,payment),/cambió/);
    const financialRow=async()=>(await db.query("select amount,payment_reference,updated_at::text from public.driver_delivery_results where row_key='r1'")).rows[0];
    const originalFinancial=await financialRow();
    await db.exec("set fixture.protect_report='on'");
    await report(111,{...payment,check_number:"CH51",notes:"notas"},modified.version);
    const metadataOnly=await metadata();
    assert.notEqual(metadataOnly.version,modified.version);
    assert.equal(metadataOnly.check_number,"CH51");
    assert.deepEqual(await financialRow(),originalFinancial);
    await assert.rejects(report(112,{...payment,amount:"46",notes:"notas"},metadataOnly.version),/fila financiera/);
    assert.deepEqual(await metadata(),metadataOnly);
    await db.exec("set fixture.protect_report='off'");
    const attachments=[{name:"a.pdf",mime:"application/pdf",content:Buffer.from("%PDF-1.4").toString("base64")},
      {name:"a.png",mime:"image/png",content:"iVBORw0KGgo="}];
    const comment=async (key,files=attachments)=>db.query("select public.eva_add_route_comment($1,$2,'sheet','r1','Comentario',$3,$4)",[company,day,JSON.stringify(files),id(key)]);
    await comment(201);await comment(201);await comment(202,[]);
    await assert.rejects(comment(203,[{...attachments[0],content:"YWJjZA=="}]),/formato declarado/);
    const list=async()=>(await db.query("select public.eva_route_comment_list($1,$2,'sheet','r1') as data",[company,day])).rows[0].data;
    await actor(seller);
    assert.equal((await list()).length,2);
    assert.equal((await list()).find(item=>item.id===id(201)).files.length,2);
    await actor(elsewhere);
    assert.deepEqual(await list(),[]);
    assert.equal((await db.query("select public.eva_route_comment_file($1,$2,1) as data",[company,id(201)])).rows[0].data,null);
    await db.exec(await sql("diagnostics/eva-route-review-revert.sql"));
    assert.equal((await db.query("select count(*)::int n from private.eva_route_comments")).rows[0].n,2);
  } finally {await db.close();}
});
