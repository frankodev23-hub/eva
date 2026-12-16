import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {PGlite} from "@electric-sql/pglite";

test("invoice evidence keeps exact applications, rejects duplicates and cross-customer rows, and preserves unknown balances",async()=>{
 const db=new PGlite();
 const company="11111111-1111-1111-1111-111111111111";
 try{
  await db.exec(`
    create role anon;create role authenticated;create role service_role;
    create schema private;create schema eva_sync;
    create function eva_sync.document_excluded(uuid,text,text) returns boolean language sql as $$select $3='p2'$$;
    create function private.eva_customer_history_date(s text) returns date language sql as 'select s::date';
    create function private.eva_exact_document_rows(uuid,text,text)
    returns table(id text,kind text,show_financial_detail boolean)
    language sql as $$select 'invoice-1','invoice',coalesce(current_setting('fixture.details',true),'yes')='yes' where $2='INV1'$$;
    create table eva_sync.payment_applications(company_id uuid,applied_transaction_id text,payment_id text,line_unique_key text,payload jsonb);
    create table eva_sync.payments(company_id uuid,internal_id text,payload jsonb);
    create function public.eva_customer_document_page(c uuid,k text,kind text,first_day date,last_day date,page integer,filter text)
    returns table(id text,document jsonb) language sql as $fixture$
      select s.id,s.doc from (values
        ('invoice-1','{"number":"INV1","currency":"USD","amount":10000,"balance":6000}'::jsonb,'2026-12-01'::date),
        ('invoice-2','{"number":"INV2","currency":"USD","status":"Paid In Full","source":"commercial"}'::jsonb,'2026-01-01'::date)
      ) s(id,doc,issued) where k='allowed' and c='${company}'::uuid
  order by s.issued desc nulls last,s.id
    $fixture$;
    insert into eva_sync.payments values ('${company}','p1',
      '{"customer_id":"allowed","currency":"USD","status":"Deposited","transaction_date":"2026-12-01"}'), ('${company}','p2',
      '{"customer_id":"allowed","currency":"USD","status":"Deposited","transaction_date":"2026-12-01"}');
    insert into eva_sync.payment_applications
    select '${company}','invoice-1',case when line='excluded' then 'p2' else 'p1' end,line,
      jsonb_build_object('customer_id',customer,'applied_document_number','INV1','applied_transaction_type','Invoice',
      'transaction_type','Payment','is_posting','Yes','exchange_rate','1.00','applied_amount',amount,'payment_date','2026-12-01')
    from (values ('verified','allowed','40.00'),('duplicate','allowed','10.00'),
      ('duplicate','allowed','10.00'),('wrong-customer','other','60.00'),('excluded','allowed','75.00')) v(line,customer,amount);
    alter table eva_sync.payment_applications add column applied_link_type text default 'Payment';
  `);
  await db.exec(await readFile(new URL("../supabase/migrations/20261216197000_eva_invoice_application_evidence.sql",import.meta.url),"utf8"));
  await db.exec(await readFile(new URL("../diagnostics/eva-invoice-application-evidence-verify.sql",import.meta.url),"utf8"));
  const page=async (c,k,opts={})=>(await db.query("select * from public.eva_customer_invoice_evidence_page($1,$2,null,null,0,'all',$3)",[c,k,opts])).rows;
  const [open,history]=await page(company,"allowed");
  assert.equal(open.document.observedAppliedPayments,4000);
  assert.equal(open.document.observedPaymentApplications,1);
  assert.equal(open.document.balance,6000);
  assert.equal(history.document.balance,undefined);
  assert.equal(history.document.observedAppliedPayments,null);
  await db.exec("set fixture.details='no'");
  assert.equal((await page(company,"allowed"))[0].document.observedAppliedPayments,null);
  await db.exec("set fixture.details='yes'");
  assert.deepEqual((await page(company,"allowed",{reference:"INV2",incomplete:true})).map(r=>r.id),["invoice-2"]);
  assert.deepEqual((await page(company,"allowed",{amountMin:5000,balanceMax:6000})).map(r=>r.id),["invoice-1"]);
  assert.deepEqual(await page(company,"other"),[]);
  assert.deepEqual(await page("22222222-2222-2222-2222-222222222222","allowed"),[]);
  await db.exec(await readFile(new URL("../diagnostics/eva-invoice-application-evidence-revert.sql",import.meta.url),"utf8"));
 }finally{await db.close();}
});
