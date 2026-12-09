export async function readJson(response, operation) {
 const body=await response.text();
 if(!response.ok) throw Error(`${operation}: HTTP ${response.status}`);
 if(!body.trim()) throw Error(`${operation}: respuesta JSON vacía (HTTP ${response.status}); se recuperará el estado antes de reintentar`);
 try{return JSON.parse(body);}catch{throw Error(`${operation}: JSON incompleto o inválido (HTTP ${response.status})`);}
}
export function selectModeSource(state, financial, now=Date.now()) {
 if(state.mode==='intensive') return (state.historyDue??0)<=now?'history':null;
 if(state.mode==='financial') return financial;
 return state.historyEnabled && (state.historyDue??0)<=now && (!financial || ((state.financialTurns??0)>=9 && now-(state.due[financial]??0)<60000))?'history':financial;
}
