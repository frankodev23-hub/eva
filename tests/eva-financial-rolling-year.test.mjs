import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {PGlite} from "@electric-sql/pglite";

test("financial periods roll by calendar months, clamp leap days and follow company time zones",async()=>{
  const db=new PGlite();
  const cad="00000000-0000-4000-8000-000000000002",other="00000000-0000-4000-8000-000000000001";
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema private;create table public.companies(id uuid primary key,name text,netsuite_account text);
      insert into public.companies values ('${cad}','CAD Import Inc','5616726'),('${other}','Fixture','0000000');
      create function public.ev_stage_authorize(uuid) returns void language sql as $$select null::void$$;
      create function public.eva_score_v2_step(c uuid,h uuid,take integer) returns integer language plpgsql as $$
      declare reference_day date;from_day date;evidence record;settings jsonb;
      begin
 perform public.ev_stage_authorize(c);
        reference_day:=(evidence.published_at at time zone 'America/New_York')::date;
        from_day:=(reference_day-make_interval(months=>(settings->>'months')::int))::date;
        return 1;
      end $$;
      create function public.eva_commercial_matrix_filtered(c uuid,state text,search text,page integer,risk_filter text,opts jsonb)
      returns jsonb language sql as $$
        with score_input as (
          select f.evaluated_at financial_date,f.metrics->>'reliability' reliability,(f.metrics->>'score')::int score
          from (values(null::timestamptz,null::jsonb)) f(evaluated_at,metrics)
        ), visible as (select case when score is not null then financial_date end as evaluated_at,
          reliability from score_input)
        select to_jsonb(visible) from visible
      $$;
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261216200000_eva_financial_rolling_year.sql",import.meta.url),"utf8"));
    assert.deepEqual((await db.query("select rolling_year,verified_history,extra_receipts from private.eva_201_release_gates")).rows,[{rolling_year:false,verified_history:false,extra_receipts:false}]);
    const read=async(c,date)=>(await db.query("select first_day::text,last_day::text,zone from private.eva_financial_period_at($1,$2)",[c,date])).rows[0];
    assert.deepEqual(await read(cad,"2026-12-16T18:00:00Z"),{first_day:"2025-12-16",last_day:"2026-12-16",zone:"America/New_York"});
    assert.equal((await read(cad,"2027-01-20T18:00:00Z")).first_day,"2026-01-20");
    assert.equal((await read(cad,"2028-02-29T17:00:00Z")).first_day,"2027-02-28");
    assert.equal((await read(cad,"2027-01-20T04:59:59Z")).last_day,"2027-01-19");
    assert.equal(await read(other,"2027-01-20T04:59:59Z"),undefined);
    await db.query("insert into private.eva_financial_company_timezone values($1,'Europe/Madrid')",[other]);
    assert.equal((await read(other,"2027-01-20T04:59:59Z")).last_day,"2027-01-20");
    await db.exec(await readFile(new URL("../diagnostics/eva-financial-rolling-year-revert.sql",import.meta.url),"utf8"));
  }finally{await db.close();}
});
