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
  // Keep the minute-publication fixture away from midnight while preserving
  // the ordering of operations. The production migration files stay intact.
  const testClock = sql => sql
    .replace(/(?<![.\w])(?:clock_timestamp|now)\(\)/gi, "eva_test_clock.fixed_now()")
    .replace(/\bcurrent_date\b/gi, "(eva_test_clock.fixed_now() at time zone 'America/New_York')::date");
  const exec = sql => db.exec(testClock(sql));
  try {
    await db.exec(`
      create schema eva_test_clock;
      create table eva_test_clock.origin(booted_at timestamptz);
      insert into eva_test_clock.origin values(clock_timestamp());
      create function eva_test_clock.fixed_now() returns timestamptz language sql as $clock$
        select '2026-12-16 12:30:00-05'::timestamptz + (clock_timestamp()-booted_at) from eva_test_clock.origin
      $clock$;
    `);
    await exec(`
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
    await exec(foundation.slice(0, foundation.indexOf("create table eva_sync.customers")) + "commit;");
    await exec(`
      alter table eva_sync.sync_runs add column stage_manifest text;
      drop index eva_sync.ev_one_active_run;
      create table eva_sync.scheduler_pilot(company_id uuid,lease_id uuid,expires_at timestamptz);
      create table eva_sync.document_exclusions(company_id uuid,document_type text,internal_id text);
      insert into eva_sync.scheduler_pilot values('${company}','${holder}',clock_timestamp()+interval '1 hour');
    `);
    const numbers = await migration("20261208022000_ev_provisional_publication");
    await exec(numbers.slice(0, numbers.indexOf("create function eva_sync.ev_initial_load")) + "commit;");
    const modified = await migration("20261208023000_ev_incremental_publication");
    await exec(modified.slice(0, modified.indexOf("create function eva_sync.ev_incremental_load")) + "commit;");
    const compact = await migration("20261208035000_ev_compact_schema");
    await exec(compact.slice(0,compact.indexOf("CREATE INDEX ON eva_compact.sales_details_line")) + "commit;");
    const loader = await migration("20261208036000_ev_compact_loader");
    await exec(loader.slice(0,loader.indexOf("CREATE FUNCTION eva_compact.load_sales_orders")) + "commit;");
    const reporting = await migration("20261210050000_eva_200_reporting");
    await exec(reporting.slice(reporting.indexOf("create or replace function eva_compact.read_eva_compact_invoices"),
      reporting.indexOf("create function eva_compact.step_eva_compact_month")));
    await exec(reporting.slice(reporting.indexOf("create table eva_compact.reporting_invoice_rows"),
      reporting.indexOf("create function eva_compact.index_eva_reporting_month")));
    await exec(`
      create table eva_compact.sales_reporting_months(company_id uuid,month_start date,block_count bigint,
        last_block_at timestamptz,invoices jsonb,built_at timestamptz,primary key(company_id,month_start));
      create table eva_compact.sales_reporting_chunks(company_id uuid,month_start date);
      create function eva_compact.kpi_archive_free(uuid) returns boolean language sql as 'select true';
    `);
    const performanceSql = await migration("20261210070000_eva_reporting_performance");
    await exec(performanceSql.slice(performanceSql.indexOf("create or replace function eva_compact.eva_report_filter"),
      performanceSql.indexOf("create or replace function eva_compact.eva_report_page_rows")));
    const kpi = await migration("20261210080000_eva_kpi_rollups");
    await exec(kpi.slice(kpi.indexOf("create table if not exists eva_compact.kpi_typed_month"),
      kpi.indexOf("alter table eva_compact.kpi_month_generation")));
    await exec(kpi.slice(kpi.indexOf("create or replace function eva_compact.kpi_project_month"),
      kpi.indexOf("create or replace function eva_compact.kpi_typed_ready")));
    await exec(await migration("20261213180000_eva_sales_intraday"));
    const q = async (sql, params = []) => (await db.query(testClock(sql),params)).rows;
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
    await exec(await migration("20261215210000_eva_sales_publish_document_delta"));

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
    const diagnostic = async name => exec((await readFile(new URL(`../diagnostics/${name}.sql`, import.meta.url),"utf8")).replace(/^\\set[^\n]*\n/,""));
    await diagnostic("eva-sales-publish-document-delta-verify");
    await q("update eva_sync.scheduler_pilot set expires_at=clock_timestamp()-interval '1 second'");
    await diagnostic("eva-sales-publish-document-delta-revert");
    assert.equal((await q("select to_regprocedure('eva_compact.refresh_sales_document_delta(uuid,date[],date[],bigint[])') proc"))[0].proc,null);
    await q("update eva_sync.scheduler_pilot set expires_at=clock_timestamp()+interval '1 hour'");
    await exec(await migration("20261213214500_eva_sales_priority_recovery"));
    await exec(await migration("20261215210000_eva_sales_publish_document_delta"));
    const publisherDefinition = async () => (await db.query(
      "select pg_get_functiondef('public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])'::regprocedure) as definition",
    )).rows[0].definition;
    const originalPublisher = await publisherDefinition();
    await exec(await migration("20261216188000_eva_sales_confirmation_setwise"));
    assert.match(await publisherDefinition(), /corroborated as materialized/);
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
    await exec(await migration("20261213220000_eva_sales_minute_checkpoint"));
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
    if (process.env.EVA_SALES_VOLUME_TEST === "1") {
      if (process.env.EVA_SALES_REFERENCE !== "1") await exec(await migration("20261216189000_eva_sales_decode_headers_once"));
      await exec("create temp table sales_trace(stage text, at timestamptz default clock_timestamp())");
      async function profile(signature, markers) {
        const [row] = await q("select pg_get_functiondef($1::regprocedure) definition",[signature]);
        let sql=row.definition;
        for (const [marker,label] of markers) {
          assert.ok(sql.includes(marker),label);
          sql=sql.replace(marker,`insert into pg_temp.sales_trace(stage) values('${label}');\n${marker}`);
        }
        await exec(sql);
        return row.definition;
      }
      if(process.env.EVA_PERSISTENT_BATCH_TEST==="1") await exec(await migration("20261216190000_eva_sales_persistent_document_batches"));
      if(process.env.EVA_IDENTICAL_BATCH_TEST==="1") await exec(await migration("20261216194000_eva_sales_verified_noop"));
      const originals=[];
      originals.push(await profile("public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])",[
        ["perform public.ev_stage_authorize","validation"],
        ["with corroborated as materialized","confirmation"],
        ["output := eva_compact.apply_staged_sales","staging_apply"],
        ["perform eva_compact.refresh_sales_document_delta","projections"],
        ["if priority then","checkpoint"],
        ["delete from eva_sync.staging_rows","staging_cleanup"],
        ["return output","complete"],
      ]));
      originals.push(await profile("eva_compact.encode_staged_sales(uuid,bigint)",[
        ["INSERT INTO eva_compact.dictionary","dictionary"],
        ["INSERT INTO eva_compact.sales_details_header","headers"],
        ["INSERT INTO eva_compact.sales_details_line","lines"],
        ["CREATE TEMP TABLE ev_load_decoded","reconstruction"],
        ["INSERT INTO eva_compact.sales_details_override","overrides"],
        ["SELECT count(*) INTO matched","verify_roundtrip"],
      ]));
      originals.push(await profile("eva_compact.refresh_sales_document_delta(uuid,date[],date[],bigint[])",[
        ["update eva_compact.sales_reporting_months","monthly_aggregation"],
        ["if exists(select from eva_compact.kpi_typed_month","typed_kpi"],
      ]));
      for (const documents of [357, 1000, 5000]) {
        let persisted;
        await exec("begin");
        try {
          const window = await plan();
          const lines = documents === 357 ? 11379 : documents * 5;
          const [job] = await q("insert into eva_sync.sync_jobs(company_id,source,mode,date_from,date_to) values($1,'salesDetails','modified',$2,$2) returning id",[company,window.from]);
          const [run] = await q("insert into eva_sync.sync_runs(company_id,job_id,source,status,expected_rows,received_rows,stage_manifest,started_at) values($1,$2,'salesDetails','validated',$3,$3,repeat('a',64),clock_timestamp()) returning id",[company,job.id,lines]);
          await q("insert into eva_sync.sync_batches values($1,$2,0,$3,repeat('b',64))",[company,run.id,lines]);
          const base = Object.fromEntries(reports.salesDetails.headers.map(key => [key,""]));
          Object.assign(base,{transaction_date:source_today,last_modified_at:source_today+" 4:00 am",customer_name:"Customer",customer_id:"100",sales_rep:"Rep A",customer_location:"North",territory:"Route 7",amount:"1.00",currency:"USD",transaction_type:"Invoice"});
          await q(`insert into eva_sync.staging_rows
            select $1,$2,0,jsonb_build_array(d::text,l::text),
              $3::jsonb||jsonb_build_object('internal_id',d::text,'line_unique_key',l::text,'document_number','INV'||d)
            from generate_series(10000,$4::int+9999) d
            cross join lateral generate_series(1,case when $4::int<>357 then 5 when d<10045 then 31 else 32 end) l`,
            [company,run.id,base,documents]);
          if(process.env.EVA_PERSISTENT_BATCH_TEST==="1"){
            if(documents===5000){ await exec("commit"); persisted={run:run.id,job:job.id}; }
            let cursor=0, ready=false;
            const cp=await q("select * from eva_compact.sales_live_checkpoint");
            for(let attempt=0;attempt<300&&!ready;attempt++){
              const params=[company,holder,run.id,cursor];
              const [step]=await q("select public.eva_sales_prepare_batch($1,$2,$3,$4) step",params);
              const [retry]=await q("select public.eva_sales_prepare_batch($1,$2,$3,$4) step",params);
              assert.equal(retry.step.prepared,step.step.prepared);
              assert.deepEqual(await q("select * from eva_compact.sales_live_checkpoint"),cp);
              assert.equal((await q("select count(*)::int n from eva_compact.sales_details_header where doc>=10000"))[0].n,0);
              if(persisted&&attempt===0){
                await q("update eva_sync.scheduler_pilot set lease_id=gen_random_uuid()");
                await assert.rejects(q("select public.eva_sales_prepare_batch($1,$2,$3,$4) step",params), {code:"42501"});
                await q("update eva_sync.scheduler_pilot set lease_id=$1",[holder]);
              }
              cursor=step.step.cursor;
              ready=step.step.ready;
            }
            assert.ok(ready);
            if(persisted){
              await exec("begin; savepoint corrupted_input");
              await q("update eva_sync.staging_rows set payload=jsonb_set(payload,'{amount}',to_jsonb('42.00'::text)) where run_id=$1 and row_key='[\"10000\",\"1\"]'::jsonb",[run.id]);
              await assert.rejects(publish(window,run.id),/Incomplete or changed sales batch coverage/);
              await exec("rollback to savepoint corrupted_input");
              assert.deepEqual(await q("select * from eva_compact.sales_live_checkpoint"),cp);
            }
          }
          const started=performance.now();
          const [published]=await publish(window,run.id);
          console.log(JSON.stringify({documents,lines,publicationMs:Math.round(performance.now()-started), phases:await q("select stage,round(extract(epoch from lead(at) over(order by at)-at)*1000,1) ms from sales_trace order by at")}));
          assert.equal(published.result.documents,documents);
          const [verified]=await q(`select
            (select count(*)::int from eva_compact.sales_details_header where doc>=10000) documents,
            (select count(*)::int from eva_compact.sales_details_line where doc>=10000) lines,
            (select count(*)::int from eva_compact.reporting_invoice_rows where document_id::bigint>=10000) projected,
            (select count(*)::int from eva_sync.staging_rows where run_id=$1) staged`,[run.id]);
          assert.deepEqual(verified,{documents,lines,projected:documents,staged:0});

          assert.equal((await publish(window,run.id))[0].result.reused,true);
          if(process.env.EVA_IDENTICAL_BATCH_TEST==="1"&&documents===357){
            const nextWindow=await plan();
            const [retryJob]=await q("insert into eva_sync.sync_jobs(company_id,source,mode,date_from,date_to) values($1,'salesDetails','modified',$2,$2) returning id",[company,nextWindow.from]);
            const [retryRun]=await q("insert into eva_sync.sync_runs(company_id,job_id,source,status,expected_rows,received_rows,stage_manifest,started_at) values($1,$2,'salesDetails','validated',$3,$3,repeat('a',64),clock_timestamp()) returning id",[company,retryJob.id,lines]);
            await q("insert into eva_sync.sync_batches values($1,$2,0,$3,repeat('b',64))",[company,retryRun.id,lines]);
            await q(`insert into eva_sync.staging_rows
              select $1,$2,0,jsonb_build_array(d::text,l::text),
              $3::jsonb||jsonb_build_object('internal_id',d::text,'line_unique_key',l::text,'document_number','INV'||d)
              from generate_series(10000,$4::int+9999) d
              cross join lateral generate_series(1,case when d<10045 then 31 else 32 end) l`,
              [company,retryRun.id,base,documents]);
            const proof=async()=> (await q("select private.eva_sales_same_published_capture($1,$2,$3) ok",[company,retryRun.id,run.id]))[0].ok;
            assert.equal(await proof(),true);
            await q("update eva_sync.sync_batches set payload_sha256=repeat('c',64) where run_id=$1",[retryRun.id]);
            assert.equal(await proof(),false);
            await q("update eva_sync.sync_batches set payload_sha256=repeat('b',64) where run_id=$1",[retryRun.id]);
            let cursor=0,ready=false;
            for(let attempt=0;attempt<100&&!ready;attempt++){
              const [result]=await q("select public.eva_sales_prepare_batch($1,$2,$3,$4) step",[company,holder,retryRun.id,cursor]);
              cursor=result.step.cursor;
              ready=result.step.ready;
            }
            assert.ok(ready);
            const [result]=await publish(nextWindow,retryRun.id);
            console.log(JSON.stringify({identicalSnapshotDocuments:result.result.documents,inputs:result.result.rows}));
            assert.equal(result.result.documents,0);
            assert.equal(result.result.identical_capture,true);
            assert.equal((await q("select count(*)::int n from eva_sync.staging_rows where run_id=$1",[retryRun.id]))[0].n,0);
          }
        } finally {
          await exec("rollback");
          if(persisted){
            await q("delete from private.eva_sales_batch_jobs where run_id=$1",[persisted.run]);
            await q("delete from eva_sync.staging_rows where run_id=$1",[persisted.run]);
            await q("delete from eva_sync.sync_batches where run_id=$1",[persisted.run]);
            await q("delete from eva_sync.sync_runs where id=$1",[persisted.run]);
            await q("delete from eva_sync.sync_jobs where id=$1",[persisted.job]);
          }
        }
      }
      for (const original of originals) await exec(original);
      if(process.env.EVA_IDENTICAL_BATCH_TEST==="1") await diagnostic("eva-sales-verified-noop-revert");
      if (process.env.EVA_PERSISTENT_BATCH_TEST==="1") await diagnostic("eva-sales-persistent-document-batches-revert");
      if (process.env.EVA_SALES_REFERENCE !== "1") await diagnostic("eva-sales-decode-headers-once-revert");
    }
    await diagnostic("eva-sales-confirmation-setwise-revert");
    assert.equal(await publisherDefinition(), originalPublisher);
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
