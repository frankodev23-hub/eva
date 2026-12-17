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
async function main(){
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
