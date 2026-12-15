import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { reports } from "../integrations/netsuite-browser/ev-csv.mjs";

const migration = name => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8");
const company = "00000000-0000-0000-0000-000000000001";
const holder = "00000000-0000-0000-0000-000000000002";

test("intraday SQL validates staging and updates the same compact and indexed document across edits and closure", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema private; create schema auth; create schema cron;
      create table companies(id uuid primary key);
      insert into companies values('${company}');
      create function private.company_access(uuid) returns text language sql as
        'select case when $1=''${company}'' then coalesce(current_setting(''eva.test_access'',true),''owner'') end';
      create function private.field_workspace(uuid) returns text language sql as 'select ''seller''::text';
      create function private.followup_name_key(text) returns text language sql as 'select lower(btrim($1))';
      create function private.customer_quick_financial_access(uuid,text) returns boolean language sql as
        'select $1=''${company}'' and $2=''100''';
      create function auth.uid() returns uuid language sql as 'select ''${holder}''::uuid';
      create function public.ev_stage_authorize(uuid) returns boolean language sql as 'select true';
      create table company_members(company_id uuid,user_id uuid,active boolean,sales_rep text);
      insert into company_members values('${company}','${holder}',true,'Rep A');
      create table eva_transaction_archive(company_id uuid,transaction_date date,document jsonb,record_id text,kind text);
      create table eva_transaction_archive_state(company_id uuid);
      create function public.read_eva_sales_archive(uuid,date,date) returns table(invoices jsonb)
        language sql as 'select null::jsonb where false';
      create table cron.job(jobname text,active bool);
      insert into cron.job values('eva-200-kpi-rollups',true);
    `);
    const foundation = await migration("20261208010000_ev_sync_foundation");
    await db.exec(foundation.slice(0, foundation.indexOf("create table eva_sync.customers")) + "commit;");
    await db.exec(`
      alter table eva_sync.sync_runs add column stage_manifest text;
      drop index eva_sync.ev_one_active_run;
      create table eva_sync.scheduler_pilot(company_id uuid,lease_id uuid,expires_at timestamptz);
      create table eva_sync.document_exclusions(company_id uuid,document_type text,internal_id text);
      insert into eva_sync.scheduler_pilot values('${company}','${holder}',clock_timestamp()+interval '1 hour');
    `);
    const numbers = await migration("20261208022000_ev_provisional_publication");
    await db.exec(numbers.slice(0, numbers.indexOf("create function eva_sync.ev_initial_load")) + "commit;");
    const modified = await migration("20261208023000_ev_incremental_publication");
    await db.exec(modified.slice(0, modified.indexOf("create function eva_sync.ev_incremental_load")) + "commit;");
    const compact = await migration("20261208035000_ev_compact_schema");
    await db.exec(compact.slice(0,compact.indexOf("CREATE INDEX ON eva_compact.sales_details_line")) + "commit;");
    const loader = await migration("20261208036000_ev_compact_loader");
    await db.exec(loader.slice(0,loader.indexOf("CREATE FUNCTION eva_compact.load_sales_orders")) + "commit;");
    const reporting = await migration("20261210050000_eva_200_reporting");
    await db.exec(reporting.slice(reporting.indexOf("create or replace function eva_compact.read_eva_compact_invoices"),
      reporting.indexOf("create function eva_compact.step_eva_compact_month")));
    await db.exec(reporting.slice(reporting.indexOf("create table eva_compact.reporting_invoice_rows"),
      reporting.indexOf("create function eva_compact.index_eva_reporting_month")));
    await db.exec(`
      create table eva_compact.sales_reporting_months(company_id uuid,month_start date,block_count bigint,
        last_block_at timestamptz,invoices jsonb,built_at timestamptz,primary key(company_id,month_start));
      create table eva_compact.sales_reporting_chunks(company_id uuid,month_start date);
      create function eva_compact.kpi_archive_free(uuid) returns boolean language sql as 'select true';
    `);
    const performanceSql = await migration("20261210070000_eva_reporting_performance");
    await db.exec(performanceSql.slice(performanceSql.indexOf("create or replace function eva_compact.eva_report_filter"),
      performanceSql.indexOf("create or replace function eva_compact.eva_report_page_rows")));
    const kpi = await migration("20261210080000_eva_kpi_rollups");
    await db.exec(kpi.slice(kpi.indexOf("create table if not exists eva_compact.kpi_typed_month"),
      kpi.indexOf("alter table eva_compact.kpi_month_generation")));
    await db.exec(kpi.slice(kpi.indexOf("create or replace function eva_compact.kpi_project_month"),
      kpi.indexOf("create or replace function eva_compact.kpi_typed_ready")));
    await db.exec(await migration("20261213180000_eva_sales_intraday"));
    const q = async (sql, params = []) => (await db.query(sql,params)).rows;
    const [calendar] = await q(`select to_char(day,'YYYY-MM-DD') today,to_char(day-1,'YYYY-MM-DD') yesterday,
      to_char(day,'MM/DD/YYYY') source_today,to_char(day-1,'MM/DD/YYYY') source_yesterday
      from (select (now() at time zone 'America/New_York')::date as day) d`);
    const {today,yesterday,source_today,source_yesterday} = calendar;
    const plan = async () => (await q("select public.eva_sales_live_window($1) plan",[company]))[0].plan;
    async function stage({day,modifiedAt,invoiceDay,amount,seller="Rep A",location="North",mode="modified",lineCount=1,expected=lineCount}) {
      const [job] = await q(`insert into eva_sync.sync_jobs(company_id,source,mode,date_from,date_to)
        values($1,'salesDetails',$2,$3,$3) returning id`,[company,mode,day]);
      const [run] = await q(`insert into eva_sync.sync_runs(company_id,job_id,source,status,expected_rows,received_rows,stage_manifest)
        values($1,$2,'salesDetails','validated',$3,$4,repeat('a',64)) returning id`,[company,job.id,expected,lineCount]);
      await q("insert into eva_sync.sync_batches values($1,$2,0,$3,repeat('b',64))",[company,run.id,lineCount]);
      const row = Object.fromEntries(reports.salesDetails.headers.map(key => [key,""]));
      Object.assign(row,{internal_id:"123",line_unique_key:"5",transaction_date:invoiceDay,last_modified_at:modifiedAt,
        document_number:"INV123",customer_name:"Customer",customer_id:"100",sales_rep:seller,customer_location:location,
        territory:"Route 7",amount,currency:"USD",transaction_type:"Invoice"});
      for(let index=0;index<lineCount;index++){
        const key=String(index+5);
        await q(`insert into eva_sync.staging_rows values($1,$2,0,$3,$4)`,
          [company,run.id,JSON.stringify(["123",key]),{...row,line_unique_key:key,amount:index===0?amount:"0"}]);
      }
      return run.id;
    }
    const publish = (window,run,confirmations=[]) => q("select public.eva_sales_live_publish($1,$2,$3,$4,$5,$6) result",
      [company,holder,run,window.from,window.opened_at,confirmations]);
    const report = () => q(`select sale_day::text as day,invoice->>'amount' amount,invoice->>'seller' seller,
      invoice->>'location' location from eva_compact.reporting_invoice_rows order by sale_day`);
    const baseline = await plan();
    assert.equal(baseline.mode,"historical");
    const initial = await stage({day:today,invoiceDay:source_today,modifiedAt:source_today+" 1:00 am",amount:"12.34",lineCount:36});
    await publish(baseline,initial);
    assert.equal((await publish(baseline,initial))[0].result.reused,true);
    assert.deepEqual(await report(),[{day:today,amount:"1234",seller:"Rep A",location:"North"}]);
    const [detail]=await q("select public.eva_customer_sales_today($1,'100') allowed, public.eva_customer_sales_today($1,'200') denied",[company]);
    assert.equal(detail.allowed.cents,1234);
    assert.equal(detail.denied,null);
    await db.exec(await migration("20261215210000_eva_sales_publish_document_delta"));

    const catchup = await plan();
    assert.equal(catchup.from,yesterday);
    const [emptyJob] = await q(`insert into eva_sync.sync_jobs(company_id,source,mode,date_from,date_to)
      values($1,'salesDetails','modified',$2,$2) returning id`,[company,yesterday]);
    const [emptyRun] = await q(`insert into eva_sync.sync_runs(company_id,job_id,source,status,expected_rows,received_rows,stage_manifest)
      values($1,$2,'salesDetails','validated',0,0,repeat('c',64)) returning id`,[company,emptyJob.id]);
    await publish(catchup,emptyRun.id);
    const change = await plan();
    assert.equal(change.from,today);
    const invalid = await stage({day:today,invoiceDay:source_yesterday,modifiedAt:source_today+" 2:00 am",amount:"56.78",expected:2});
    await assert.rejects(publish(change,invalid),/Incomplete staging/);
    assert.equal((await report())[0].amount,"1234");
    const valid = await stage({day:today,invoiceDay:source_yesterday,modifiedAt:source_today+" 2:00 am",amount:"56.78",
      seller:"Rep B",location:"South"});
    const [need] = await publish(change,valid);
    assert.deepEqual(need.result,{confirmation_dates:[yesterday],confirmation_mode:"historical"});
    assert.equal((await q("select count(*)::int n from eva_compact.sales_details_line"))[0].n,36);
    const corroboration = await stage({day:yesterday,invoiceDay:source_yesterday,modifiedAt:source_today+" 2:00 am",
      amount:"56.78",seller:"Rep B",location:"South"});
    const [published] = await publish(change,valid,[corroboration]);
    assert.equal(published.result.documents,1);
    assert.equal(Object.hasOwn(published.result,"_changed_ids"),false);
    assert.deepEqual(await report(),[{day:yesterday,amount:"5678",seller:"Rep B",location:"South"}]);
    const exportRows = async location => (await q("select public.eva_sales_csv_rows($1,$2,$3,$4) payload",
      [company,yesterday,today,{location}]))[0].payload;
    await q("select set_config('eva.test_access','member',false)");
    assert.deepEqual(await exportRows("South"),[]);
    await q("update public.company_members set sales_rep='Rep B'");
    assert.deepEqual(await exportRows("North"),[]);
    assert.equal((await exportRows("South"))[0].amount,5678);

    const closed = await stage({day:yesterday,invoiceDay:source_yesterday,modifiedAt:source_today+" 2:00 am",amount:"56.78",
      seller:"Rep B",location:"South",mode:"historical"});
    await q("select eva_compact.load_sales_details($1,$2,$3,$3)",[company,closed,yesterday]);
    assert.equal((await q("select count(*)::int n from eva_compact.sales_details_header"))[0].n,1);
    assert.equal((await q("select count(*)::int n from eva_compact.import_blocks"))[0].n,1);
    assert.equal((await q("select has_function_privilege('anon','public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])','EXECUTE') allowed"))[0].allowed,false);
    const diagnostic = async name => db.exec((await readFile(new URL(`../diagnostics/${name}.sql`, import.meta.url),"utf8")).replace(/^\\set[^\n]*\n/,""));
    await diagnostic("eva-sales-publish-document-delta-verify");
    await q("update eva_sync.scheduler_pilot set expires_at=clock_timestamp()-interval '1 second'");
    await diagnostic("eva-sales-publish-document-delta-revert");
    assert.equal((await q("select to_regprocedure('eva_compact.refresh_sales_document_delta(uuid,date[],date[],bigint[])') proc"))[0].proc,null);
    await q("update eva_sync.scheduler_pilot set expires_at=clock_timestamp()+interval '1 hour'");
    await db.exec(await migration("20261213214500_eva_sales_priority_recovery"));
    await db.exec(await migration("20261215210000_eva_sales_publish_document_delta"));
    // A previously verified December window remains pending while today's edits are applied.
    await q(`update eva_compact.sales_live_checkpoint set modified_day=$2,observed_at=$2::date::timestamp at time zone 'America/New_York',
      baseline_day=null,baseline_run=null,baseline_at=null where company_id=$1`,[company,yesterday]);
    const [before] = await q("select run_id,modified_day::text from eva_compact.sales_live_checkpoint");
    const firstPriority = await plan();
    assert.equal(firstPriority.priority,true);
    assert.equal(firstPriority.from,today);
    const updated = await stage({day:today,invoiceDay:source_yesterday,modifiedAt:source_today+" 3:00 am",
      amount:"60.01",seller:"Rep B",location:"South"});
    await publish(firstPriority,updated);
    assert.deepEqual((await q("select run_id,modified_day::text from eva_compact.sales_live_checkpoint"))[0],before);
    assert.equal((await q("select amount from eva_compact.kpi_typed_invoice where document_id='123'"))[0].amount,"6001");
    const [liveStatus] = await q("select public.eva_sales_live_status($1) status",[company]);
    assert.equal(liveStatus.status.priority_day,today);
    assert.equal(liveStatus.status.current_covered,false);
    assert.equal((await plan()).mode,"historical");
    await db.exec(await migration("20261213220000_eva_sales_minute_checkpoint"));
    assert.equal((await plan()).minute,undefined);
    await q(`update eva_compact.sales_live_checkpoint set modified_day=$2,baseline_day=$2,
      observed_at=clock_timestamp()-interval '8 minutes' where company_id=$1`,[company,today]);
    await q(`insert into eva_compact.sales_minute_profile(company_id,http,certified_at,evidence_sha256,enabled)
      values($1,'{"fromKey":"Transaction_LASTMODIFIEDDATEfrom","toKey":"Transaction_LASTMODIFIEDDATEto","format":"date24h"}',
        clock_timestamp(),repeat('a',64),true)`,[company]);
    const minutePlan=await plan();
    assert.ok(minutePlan.minute);
    const [hh,mm]=minutePlan.minute.fromTime.split(":").map(Number);
    const stamp=`${source_today} ${hh%12||12}:${String(mm).padStart(2,"0")} ${hh<12?"am":"pm"}`;
    const minuteRun=await stage({day:today,invoiceDay:source_yesterday,modifiedAt:stamp,amount:"61.23",
      seller:"Rep B",location:"South"});
    const minutePublish=()=>q("select public.eva_sales_minute_publish($1,$2,$3,$4,$5) payload",
      [company,holder,minuteRun,today,minutePlan.opened_at]);
    const [result]=await minutePublish();
    assert.equal(result.payload.documents,1);
    assert.equal((await q("select amount from eva_compact.kpi_typed_invoice where document_id='123'"))[0].amount,"6123");
    assert.equal((await minutePublish())[0].payload.reused,true);
    assert.ok((await q("select covered_to from eva_compact.sales_minute_profile"))[0].covered_to);
    await q("select public.eva_sales_minute_defer($1,$2)",[company,holder]);
    assert.equal((await plan()).minute,undefined);
    await q("insert into eva_sync.document_exclusions values($1,'invoice','123')",[company]);
    assert.deepEqual(await exportRows("South"),[]);
    await diagnostic("eva-sales-publish-document-delta-verify");
    await q("update eva_sync.scheduler_pilot set expires_at=clock_timestamp()-interval '1 second'");
    await diagnostic("eva-sales-publish-document-delta-revert");
    await diagnostic("eva-sales-intraday-verify");
    await diagnostic("eva-sales-intraday-rollback");
    assert.equal((await q("select has_function_privilege('authenticated','public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])','EXECUTE') allowed"))[0].allowed,false);
    assert.equal((await q("select count(*)::int n from eva_compact.sales_details_header"))[0].n,1);
  } finally {
    await db.close();
  }
});
