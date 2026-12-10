export async function readJson(response, operation) {
 const body=await response.text();
 if(!response.ok) {
  let detail=''; try {const v=JSON.parse(body);detail=[['código',v.code],['mensaje',v.message],['detalle',v.details],['sugerencia',v.hint]].filter(([,x])=>typeof x==='string').map(([k,x])=>`${k}: ${x.replace(/Bearer\s+\S+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/gi,'[redactado]').slice(0,500)}`).join(' | ');}catch{}
  const e=Error(`${operation}: HTTP ${response.status}${detail?' — '+detail:''}`);e.status=response.status;e.retryAfter=response.headers.get('Retry-After');throw e;
 }
 if(response.status===204 && operation==='ev_compact_history_split' && !body.trim())return null;
 if(!body.trim()) throw Error(`${operation}: respuesta JSON vacía (HTTP ${response.status}); se recuperará el estado antes de reintentar`);
 try{return JSON.parse(body);}catch{throw Error(`${operation}: JSON incompleto o inválido (HTTP ${response.status})`);}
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
