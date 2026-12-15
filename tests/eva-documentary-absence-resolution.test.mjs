import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
import {recoverDocumentaryInvoices} from "../integrations/netsuite-browser/ev-documentary-recovery.mjs";

const company="32a84624-e9e4-45da-af42-e9446f8f45a9";
const run="00000000-0000-4000-8000-000000000009";
const stamp="12/15/2026 11:05 am";
const input="internal_id,status,amount_remaining,currency,last_modified_at,created_at\n11,Paid In Full,.00,USD,"+stamp+","+stamp+"\n12,Paid In Full,5.00,USD,"+stamp+","+stamp;

test("selective recovery publishes only exact source corroboration",async()=>{
  const result=await recoverDocumentaryInvoices({ids:["11","12","13","14"],guard:async()=>{},
    lookup:async id=>({state:"observed",id,status:"Paid In Full",remaining:".00",modified:stamp,created:stamp}),
    download:async day=>{assert.equal(day,"2026-12-15");return input;},
    publish:async(csv)=>{assert.match(csv,/"11"/);assert.doesNotMatch(csv,/"12"/);return run;}
  });
  assert.deepEqual(result,{resolved:["11"],pending:["12","13"],deferred:[],runId:run});
});

test("a confirmed and applied exclusion resolves eligibility without erasing a retained record",async()=>{
  const db=new PGlite();
  try{
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema private;create schema eva_sync;
      create table eva_sync.document_exclusions(company_id uuid,document_type text,internal_id text,event_key text);
      create table eva_sync.document_events(company_id uuid,document_type text,internal_id text,event_key text,origin text,decision text,effective_at timestamptz,last_review_at timestamptz);
      create function public.eva_open_cert_publish_documentary(uuid,uuid,uuid,jsonb,jsonb) returns jsonb language plpgsql as $$
      declare c uuid; i record; receipt record; missing jsonb; publication jsonb; fingerprints jsonb;
      begin
        if jsonb_array_length(missing)>0 then select jsonb_build_object('confirmed_exclusion',eva_sync.document_excluded(c,'invoice',i.internal_id)) into missing;end if;
        return jsonb_build_object('fingerprints',fingerprints);
      end $$;
      create function public.eva_score_v2_step(c uuid,h uuid,take integer) returns integer language sql as $$
        select 0 from (select '{}'::jsonb result) p cross join
         (select null::uuid run_id,now() published_at,'[]'::jsonb protected_documents) a
        where p.result->>'missing_retained'='0';
      $$;
      create function public.eva_financial_observations(c uuid,customers text[]) returns jsonb language sql as $$
        select p.result from (select '{}'::jsonb result) p cross join
         (select null::uuid run_id,now() published_at,'[]'::jsonb protected_documents) a
        where p.result->>'missing_retained'='0';
      $$;
      insert into eva_sync.document_exclusions values('${company}','invoice','11','tracked');
      insert into eva_sync.document_events values('${company}','invoice','11','tracked','netsuite_saved_search_2890','confirmed',now()-interval '2 days',now()-interval '1 day');
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261216181000_eva_documentary_absence_resolution.sql",import.meta.url),"utf8"));
    const verify=async(rows,count)=>(await db.query("select private.eva_documentary_absences_resolved($1,$2,now(),$3,$4) ok",
      [company,run,JSON.stringify({missing_retained:count}),JSON.stringify(rows)])).rows[0].ok;
    assert.equal(await verify([{internal_id:"11",balance:"464.11"}],1),true);
    assert.equal(await verify([{internal_id:"12",confirmed_exclusion:true}],1),false);
    assert.equal(await verify([{internal_id:"11"},{internal_id:"11"}],2),false);
    assert.equal(await verify([],1),false);
    await db.exec("update eva_sync.document_events set decision='pending'");
    assert.equal(await verify([{internal_id:"11"}],1),false);
    assert.equal((await db.query("select count(*)::int n from eva_sync.document_exclusions")).rows[0].n,1);
    await db.exec(await readFile(new URL("../diagnostics/eva-documentary-absence-resolution-revert.sql",import.meta.url),"utf8"));
    assert.equal((await db.query("select to_regprocedure('private.eva_confirmed_invoice_exclusion(uuid,text,timestamptz)') is null absent")).rows[0].absent,true);
  }finally{await db.close();}
});
