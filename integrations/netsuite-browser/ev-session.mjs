export function withAbort(signal, operation) {
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
  const abort=()=>reject(signal.reason);
  signal.addEventListener('abort',abort,{once:true});
  Promise.resolve().then(()=>{signal.throwIfAborted();return operation();})
   .then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
 });
}

const invalidRefreshCodes = new Set([
 'refresh_token_not_found','refresh_token_already_used','refresh_token_expired',
 'invalid_grant','invalid_refresh_token','session_not_found','session_expired','bad_jwt',
]);

export async function refreshHttpError(response) {
 let code;
 try {
  const body=await response.json();
  const declared=body?.error_code??body?.code??body?.error;
  if(invalidRefreshCodes.has(declared))code=declared;
 }catch{}
 const error=Error(`Supabase /auth/v1/token: HTTP ${response.status}${code?` (${code})`:''}`);
 error.status=response.status;
 error.retryAfter=response.headers.get('Retry-After');
 error.invalidRefresh=Boolean(code)||[401,403].includes(response.status);
 return error;
}

export function refreshRetryDelay(error,attempt,now=Date.now()) {
 const status=error.status;
 if(error.invalidRefresh||attempt>=5||status&&status!==408&&status!==429&&status<500)return null;
 const retryAfter=error.retryAfter;
 const minimum=retryAfter&&/^\d+$/.test(retryAfter)
  ?Number(retryAfter)*1000:Date.parse(retryAfter)-now;
 return Math.max([15000,30000,60000,120000][attempt-1],Number.isFinite(minimum)?minimum:0);
}

export async function readJson(response, operation) {
 const body=await response.text();
 if(!response.ok) {
  let detail='', code; try {const v=JSON.parse(body);code=typeof v.code==='string'?v.code:undefined;detail=[['código',v.code],['mensaje',v.message],['detalle',v.details],['sugerencia',v.hint]].filter(([,x])=>typeof x==='string').map(([k,x])=>`${k}: ${x.replace(/Bearer\s+\S+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/gi,'[redactado]').slice(0,500)}`).join(' | ');}catch{}
  const e=Error(`${operation}: HTTP ${response.status}${detail?' — '+detail:''}`);e.status=response.status;e.code=code;e.retryAfter=response.headers.get('Retry-After');throw e;
 }
 if(response.status===204 && operation==='ev_compact_history_split' && !body.trim())return null;
 if(!body.trim()) throw Error(`${operation}: respuesta JSON vacía (HTTP ${response.status}); se recuperará el estado antes de reintentar`);
 try{return JSON.parse(body);}catch{throw Error(`${operation}: JSON incompleto o inválido (HTTP ${response.status})`);}
}
export async function publishWithFreshCommercialLease({suspend, renew, publish, resume}) {
 suspend();
 try {
  await renew();
  return await publish();
 } finally {
  resume();
 }
}
export function canRetryCommercialPublish(error) {
 return ["55P03", "40001", "40P01"].includes(error?.code);
}
export function canResumeCommercialCapture(saved, company, window, now=Date.now()) {
 const opened=Date.parse(saved?.window?.opened_at);
 return saved?.company===company && typeof saved.runId==='string'
  && Number.isFinite(opened) && opened<=now && now-opened<8*60000
  && ["from","to","mode","priority"].every(key=>saved.window[key]===window[key]);
}
export function selectModeSource(state, financial, now=Date.now()) {
 if(state.mode==='intensive') return (state.historyDue??0)<=now?'history':null;
 if(state.mode==='financial') return financial;
 return state.historyEnabled && (state.historyDue??0)<=now && (!financial || ((state.financialTurns??0)>=9 && now-(state.due[financial]??0)<60000))?'history':financial;
}

export function historyRetryDelay(error, failures=1, now=Date.now()) {
 const n=Math.max(0,failures-1), status=error?.status, message=String(error?.message??error);
 if(status===429){const raw=error.retryAfter;const seconds=raw&&/^\d+$/.test(raw)?Number(raw)*1000:Date.parse(raw)-now;return Math.max(30000,Number.isFinite(seconds)?seconds:60000);}
 if([401,403].includes(status)||/turno perdido|permiso|autorizaci[oó]n/i.test(message))return 120000;
 if(status>=500||/JSON|timeout|timed out|fetch|network|conexi[oó]n|abort/i.test(message))return [2000,5000,15000,30000,60000,300000][Math.min(n,5)];
 return [30000,60000,300000][Math.min(n,2)];
}
