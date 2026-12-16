import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {PGlite} from "@electric-sql/pglite";

const read=async path=>(await readFile(path,"utf8")).replace(/\r\n/g,"\n");
const company="00000000-0000-4000-8000-000000000110";
const other="00000000-0000-4000-8000-000000000120";

test("financial read preserves its contract and commercial matrix reads persisted results independently",async()=>{
  const db=new PGlite();
  const value=async(sql,params=[])=>Object.values((await db.query(sql,params)).rows[0])[0];
  const login=role=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[`00000000-0000-4000-8000-00000000000${role}`]);
  const score=(customer=null,search="")=>value("select eva_score_read($1,$2,'all',0,$3)",[company,customer,search]);
  const matrix=(page=0,search="",risk=null)=>value("select eva_commercial_matrix($1,'all',$2,$3,$4)",[company,search,page,risk]);
  try{
    await db.exec("create role anon;create role authenticated;create role service_role;");
    await db.exec(await read("diagnostics/eva-intelligence-read-lab-bootstrap.sql"));
    await db.exec(`
      drop function private.eva_employee_customer_keys(uuid,uuid,text,text);
      drop function private.eva_employee_permissions(uuid,uuid);
      create function private.eva_employee_permissions(c uuid,u uuid)
      returns table(workspace text,access_level text,locations text[],sales_rep_key text)
      language sql stable as $$
        select case right(u::text,1) when '1' then 'driver' when '2' then 'seller'
          when '5' then 'management' when '3' then 'management' else 'other' end,
          case right(u::text,1) when '3' then 'owner' else 'employee' end,array['NJ'],'rep'
        where c='${company}' and u is not null
      $$;
      create function private.eva_employee_customer_keys(c uuid,u uuid,loc text,rep text)
      returns boolean language sql stable as $$
        select exists(select from private.eva_employee_permissions(c,u) p
          where p.workspace<>'driver' and (p.access_level='owner' or
            loc=any(p.locations) and (p.workspace<>'seller' or p.sales_rep_key=rep)))
      $$;`);
    const legacy=await read("supabase/migrations/20261216140000_eva_financial_score.sql");
    await db.exec(legacy.slice(legacy.indexOf("create table private.eva_score_policy"),legacy.indexOf("create function private.eva_score_current_metrics")));
    await db.exec(legacy.slice(legacy.indexOf("create function public.eva_score_read"),legacy.indexOf("revoke all on function public.eva_score_read")));
    await db.exec("revoke all on function public.eva_score_read(uuid,text,text,integer,text) from public; grant execute on function public.eva_score_read(uuid,text,text,integer,text) to authenticated;");
    await db.exec(await read("supabase/migrations/20261216160000_eva_intelligence_persistence.sql"));
    await db.exec(`
      insert into companies(id) values ('${company}'),('${other}');
      insert into customers select '${company}',g::text,case when g<=110 then 'NJ' else 'NY' end,
        case when g<=107 then 'rep' else 'otro' end,
        jsonb_build_object('Company Name','Cliente '||lpad(g::text,3,'0'),'Sales Rep',case when g<=107 then 'Asignado' else 'Otro' end,
          'Customer Location',case when g<=110 then 'Nueva Jersey' else 'Nueva York' end,
          'CAD Territory',case when g=106 then 'Inactiva' else 'Paterson' end)
        from generate_series(1,120) g;
      insert into customers values('${other}','1','NJ','rep','{}');
      insert into private.eva_intelligence_policies(company_id,model,version,approved_at,rules)
        values('${company}','commercial',1,now(),'{}'),('${other}','commercial',1,now(),'{}');
      insert into private.eva_intelligence_snapshots(company_id,model,policy_version,customer_id,source_run_id,
        period_start,period_end,score,coverage,factors,reliability,provisional,basis)
        select company_id,'commercial',1,internal_id,'00000000-0000-4000-8000-000000000111',
          '2025-12-01','2026-12-01',80,100,'{"volume":57,"private_hint":123}','commercial_projection',false,'{}' from customers;
      insert into private.eva_score_current values
        ('${company}','1',1,now(),jsonb_build_object('verified',true,'fresh',true,'score',80,'open',10,'capture_at',now())),
        ('${company}','2',1,now(),jsonb_build_object('verified',true,'fresh',true,'score',85,'open',10,'capture_at',now()-interval '3 days'));
    `);
    await login(2);
    const before=await score();
    await db.exec(await read("diagnostics/eva-intelligence-read-performance-preflight.sql"));
    await db.exec(await read("supabase/migrations/20261216163000_eva_intelligence_read_performance.sql"));
    await db.exec(await read("diagnostics/eva-intelligence-read-performance-verify.sql"));
    await db.exec(await read("supabase/migrations/20261216165000_eva_commercial_factors_read.sql"));
    await db.exec(await read("diagnostics/eva-commercial-factors-read-verify.sql"));
    await db.exec("set role authenticated;");
    assert.deepEqual(await score(),before);
    await db.exec("reset role");
    await db.exec(await read("supabase/migrations/20261216177000_eva_score_v2_read.sql"));
    await db.exec(await read("supabase/migrations/20261216199000_eva_matrix_combined_filters.sql"));
    await db.exec("set role authenticated");
    assert.deepEqual(await score(),before);

    assert.equal((await score('1')).evaluated,1);
    assert.equal((await matrix()).matched,107);
    const filtered=(c,opts)=>value("select eva_commercial_matrix_filtered($1,'all','',0,'Todos',$2)",[c,opts]);
    assert.equal((await filtered(company,{seller:"asignado",route:"paterson",location:"jersey",commercialMin:75})).matched,106);
    assert.equal((await filtered(company,{scoreMin:75})).matched,1);
    assert.equal((await filtered(company,{scoreMin:75,location:"nueva york"})).matched,0);
    await assert.rejects(filtered(other,{}),{code:"42501"});
    assert.equal((await matrix()).rows.length,100);
    assert.equal((await matrix(1)).rows.length,7);
    assert.equal((await matrix(0,'nueva york')).matched,0);
    assert.equal((await matrix(0,'otro')).matched,0);
    assert.equal((await matrix(0,'cliente 002')).rows[0].score,null);
    assert.equal((await matrix(0,'cliente 001')).rows[0].score,80);
    const evaluation=await value("select evaluated_at::text from eva_commercial_read($1,array['1'])",[company]);
    const factors=(customer,c=company,version=1)=>value(
      "select eva_commercial_factors($1,$2,$3,$4)",[c,customer,evaluation,version]);
    assert.deepEqual((await factors("1")).factors,{volume:57});
    assert.equal(await factors("1",company,2),null);
    assert.equal(await factors("110"),null);
    assert.equal(await factors("120"),null);
    await assert.rejects(factors("1",other),{code:"42501"});
    assert.equal((await matrix(0,'','Pendiente de evaluación financiera')).matched,106);
    assert.equal((await value("select eva_commercial_matrix($1,'active','',0,'Todos')",[company])).matched,106);
    for(const [role,matched] of [[3,120],[4,110],[5,110]]){
      await login(role);
      assert.equal((await matrix()).matched,matched);
    }
    await assert.rejects(value("select eva_commercial_matrix($1,'all','',0,'Todos')",[other]),{code:"42501"});
    await login(1);
    await assert.rejects(matrix(),{code:"42501"});
    await assert.rejects(filtered(company,{}),{code:"42501"});
    await assert.rejects(score(),{code:"42501"});
    await assert.rejects(factors("1"),{code:"42501"});
    await db.exec("reset role;");
    await db.exec(await read("diagnostics/eva-matrix-combined-filters-revert.sql"));
    await db.exec(await read("diagnostics/eva-score-v2-read-revert.sql"));
    await db.exec(await read("diagnostics/eva-commercial-factors-read-revert.sql"));
    await db.exec(await read("diagnostics/eva-intelligence-read-performance-revert.sql"));
    await login(2);
    assert.deepEqual(await score(),before);
  }finally{await db.close();}
});
