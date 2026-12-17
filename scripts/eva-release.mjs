// Publicación EVA. La consulta no escribe en GitHub, Netlify ni Supabase.
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,renameSync,existsSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';

export function delay(value,now=Date.now()){
  if(!value)return 1000;
  const ms=/^\d+$/.test(value)?Number(value)*1000:Date.parse(value)-now;
  return Number.isFinite(ms)?Math.max(1000,ms):1000;
}
export async function get(url,key,request=fetch,wait=sleep){
  const end=Date.now()+45000;
  for(let i=0;i<4;i++){
    const left=end-Date.now();
    assert(left>0,'Tiempo agotado');
    const r=await request(url,{headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(Math.min(left,12000))});
    if(r.ok)return r.json();
    const retry=delay(r.headers.get('retry-after'));
    if(r.status!==429||i===3||retry>=end-Date.now())throw Error('HTTP '+r.status+' '+new URL(url).pathname+' espera mínima '+retry+' ms');
    await wait(retry);
  }
}
export function controls(statuses,runs){
  const required=['Header rules - cadimportinc','Redirect rules - cadimportinc','Pages changed - cadimportinc'];
  const pass=r=>r.conclusion==='success'||(r.name===required[2]&&r.conclusion==='neutral');
  return required.every(name=>runs.some(r=>r.name===name&&pass(r)))&&runs.every(pass)
    &&statuses.some(s=>s.context==='netlify/cadimportinc/deploy-preview')&&statuses.every(s=>s.state==='success');
}
export function save(dir,key,data){
  assert(/^[a-f0-9]{40}$/.test(key));
  mkdirSync(dir,{recursive:true});
  const f=join(dir,key+'.json'),body=JSON.stringify(data,null,2)+'\n';
  if(existsSync(f)&&readFileSync(f,'utf8')===body)return false;
  const tmp=f+'.'+process.pid+'.tmp';
  writeFileSync(tmp,body,{flag:'wx',mode:0o600});
  renameSync(tmp,f);
  return true;
}

// Render only. Execution belongs to the database operator with ON_ERROR_STOP.
export function database204(action) {
  assert(['install','revert'].includes(action),'Operación SQL no válida');
  const files=['20261216214000_eva_score_payment_behavior','20261216215000_eva_score_settled_behavior',
    '20261216216000_eva_score_queue_resume','20261217000400_eva_customer_read_scope'];
  const batch=files.map(name=>{
    const source=readFileSync(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8').replaceAll('\r','');
    assert.equal(source.match(/^begin;$/gmi)?.length,1);
    assert.equal(source.match(/^commit;$/gmi)?.length,1);
    assert(!source.includes('$batch204$')&&!source.includes('$control204$'));
    return source.replace(/^begin;$/mi,'').replace(/^commit;\s*$/im,'');
  }).join('\n');
  const names=[...new Set([...batch.matchAll(/\(\d+,'(?:public|private|eva_compact)','(\w+)',\$old\$/g)].map(x=>x[1]))];
  names.push('invite_employee_with_locations','update_employee_with_locations','eva_intelligence_customers',
    'eva_score_read','eva_seed_financial','eva_score_activity_step','eva_exact_document_rows');
  assert(names.length>=35,'Faltan lectores de clientes');
  const monitor=names.map(x=>"'"+x+"'").join(',');
  return `begin;
set local lock_timeout='2s';
set local statement_timeout='75s';
set local search_path=pg_catalog,public;
do $$begin if not pg_try_advisory_xact_lock(204170004) then raise exception 'Release already running';end if;end$$;
create table if not exists private.eva_release_204 (
 id bigint generated always as identity primary key, installed timestamptz default now(),
 reverted timestamptz, digest text not null, prior jsonb not null, applied jsonb not null);
alter table private.eva_release_204 enable row level security;
revoke all on private.eva_release_204 from public,anon,authenticated,service_role;
create temp view eva_contract204 as
select jsonb_build_object(
 'functions',(select jsonb_object_agg(p.oid::regprocedure::text,pg_get_functiondef(p.oid))
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname in ('private','public','eva_compact') and
 (p.proname in (${monitor},'eva_subseller_role','eva_payment_inputs','eva_payment_policy','eva_customer_payments','eva_score_preview_refresh')
 or p.proname ~ '^eva_(client_|behavior_)') and p.prokind='f'),
 'policies',(select jsonb_object_agg(policyname,to_jsonb(v)) from pg_policies v
 where schemaname='public' and tablename in ('customers','customer_eva_details','billing_invoices','customer_financial_snapshots'))
) as state;
do $control204$
declare
 script text:=$batch204$${batch}$batch204$;
 rec private.eva_release_204%rowtype; before_state jsonb; after_state jsonb;
 item record; t text; policy_old jsonb;
begin
 select * into rec from private.eva_release_204 where reverted is null order by id desc limit 1;
 select state into before_state from pg_temp.eva_contract204;
 if rec.id is not null and (rec.digest<>md5(script) or rec.applied<>before_state)
 then raise exception 'EVA 204 drift, review required';end if;
 if '${action}'='install' then
   if rec.id is not null then return;end if;
   execute script;
   select state into after_state from pg_temp.eva_contract204;
   insert into private.eva_release_204(digest,prior,applied) values(md5(script),before_state,after_state);
 else
   if rec.id is null then return;end if;
   if exists(select from private.eva_intelligence_snapshots where model='financial' and basis->>'payment_behavior_version'='4')
   then raise exception 'Method 4 in use. Preserve history and coordinate a policy rollback.';end if;
   for item in select * from jsonb_each_text(rec.prior->'functions') loop
     if rec.applied->'functions'->>item.key is distinct from item.value then execute item.value;end if;
   end loop;
   drop policy eva_details_read_scope on public.customer_eva_details;
   drop policy eva_details_add_scope on public.customer_eva_details;
   drop policy eva_details_edit_scope on public.customer_eva_details;
   drop policy eva_details_delete_scope on public.customer_eva_details;
   drop policy eva_billing_portfolio on public.billing_invoices;
   drop policy eva_snapshot_portfolio on public.customer_financial_snapshots;
   execute format('alter policy customers_read on public.customers using (%s)',rec.prior#>>'{policies,customers_read,qual}');
   policy_old:=rec.prior#>'{policies,customer_eva_details_field_scope}';
   execute format('create policy customer_eva_details_field_scope on public.customer_eva_details as restrictive for all to authenticated using (%s)%s',
     policy_old->>'qual',case when policy_old->>'with_check' is null then '' else ' with check ('||(policy_old->>'with_check')||')' end);
   for item in select key from jsonb_each(rec.applied->'functions') where not (rec.prior->'functions' ? key) loop
     execute format('drop function %s',item.key::regprocedure);
   end loop;
   foreach t in array array['eva_behavior_cache','eva_behavior_checkpoint','eva_behavior_reader_backup','eva_behavior_worker_backup','eva_queue_resume_backup'] loop
     execute format('alter table private.%I rename to %I',t,t||'_saved_'||rec.id);
   end loop;
   select state into after_state from pg_temp.eva_contract204;
   if rec.prior<>after_state then raise exception 'Restore mismatch';end if;
   update private.eva_release_204 set reverted=clock_timestamp() where id=rec.id;
   notify pgrst,'reload schema';
 end if;
end $control204$;
drop view pg_temp.eva_contract204;
commit;`;
}

async function main(){
  if(process.argv[2]==='database-204'){console.log(database204(process.argv[3]));return;}
  const [, ,pr,sha,dir]=process.argv;
  assert(/^[1-9]\d*$/.test(pr)&&/^[a-f0-9]{40}$/.test(sha)&&dir,'Uso: node scripts/eva-release.mjs PR SHA directorio');
  const token=execFileSync('gh',['auth','token','--hostname','github.com'],{encoding:'utf8',timeout:10000,stdio:['ignore','pipe','ignore']}).trim();
  const cfg=process.env.NETLIFY_AUTH_TOKEN?null:JSON.parse(readFileSync(join(process.env.APPDATA,'netlify','Config','config.json'),'utf8'));
  const net=process.env.NETLIFY_AUTH_TOKEN||cfg.users[cfg.userId].auth.token;
  assert(token&&net,'Falta sesión');
  const github=p=>get('https://api.github.com/repos/frankodev23-hub/eva/'+p,token);
  const site='9774b89f-3f96-4f58-8632-9f3817cda9b6';
  const api=p=>get('https://api.netlify.com/api/v1/'+p,net);
  const target='release/eva-fase-1';
  const [p,ref,s,st,runs,ds]=await Promise.all([github('pulls/'+pr),github('git/ref/heads/'+target),api('sites/'+site),github('commits/'+sha+'/status?per_page=100'),github('commits/'+sha+'/check-runs?per_page=100'),api('sites/'+site+'/deploys?per_page=100')]);
  assert(p.head.sha===sha&&p.base.ref===target&&p.head.repo.full_name.toLowerCase()==='frankodev23-hub/eva','PR o SHA distinto');
  assert(s.name==='cadimportinc'&&s.build_settings.repo_branch===target&&s.id===site,'Sitio distinto');
  const ci=st.total_count<=100&&runs.total_count<=100&&controls(st.statuses,runs.check_runs);
  const preview=ds.find(d=>d.commit_ref===sha&&d.context==='deploy-preview'&&d.branch===p.head.ref);
  const live=s.published_deploy;
  const merge=p.merged?p.merge_commit_sha:null;
  const prod=merge&&ds.find(d=>d.commit_ref===merge&&d.context==='production'&&d.branch===target);
  const commit=await github('git/commits/'+sha);
  const merged=merge&&await github('git/commits/'+merge);
  const built=async d=>{
    if(!d?.build_id||d.state!=='ready')return false;
    const b=await api('builds/'+d.build_id);
    return b.done&&!b.error&&b.deploy_id===d.id;
  };
  const production=!!(merged&&merged.tree.sha===commit.tree.sha&&merged.parents[1]?.sha===sha&&ref.object.sha===merge&&prod&&live.id===prod.id&&live.state==='ready'&&live.commit_ref===merge&&live.locked&&await built(prod));
  const state={pr,sha,tree:commit.tree.sha,ci,preview:preview?.id??null,previewReady:await built(preview),merge,deploy:prod?.id??null,live:live.id,locked:live.locked,production};
  save(resolve(dir),sha,state);
  console.log(JSON.stringify(state));
  if(!production||!ci||!state.previewReady)process.exitCode=2;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  main().catch(e=>{console.error(e.name==='AssertionError'||e.message.startsWith('HTTP ')?e.message:'Error de verificación. Comprueba sesiones, rutas y conexión.');process.exitCode=1});
