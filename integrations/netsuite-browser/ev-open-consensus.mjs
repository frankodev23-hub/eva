// Only publish documents independently observed with identical normalized payloads.
export function openConsensus(first,second){
 const a=new Map(first.map(x=>[x.internal_id,x])), b=new Map(second.map(x=>[x.internal_id,x]));
 if(a.size!==first.length||b.size!==second.length)throw Error('Documentos duplicados');
 const rows=[];let different=0,firstOnly=0,secondOnly=0;
 for(const [id,x] of a){const y=b.get(id);if(!y){firstOnly++;continue;}const keys=[...new Set([...Object.keys(x),...Object.keys(y)])];if(keys.every(k=>x[k]===y[k]))rows.push(y);else different++;}
 for(const id of b.keys())if(!a.has(id))secondOnly++;
 return {rows,different,firstOnly,secondOnly};
}
export async function retryNavigation(capture,paused=()=>false){
 for(let attempt=0;;attempt++){if(paused())throw Error('Captura pausada');try{return await capture();}catch(e){if(attempt>=1||paused()||!/frame.*removed|frame.*detached|no frame with id|tab was closed/i.test(e.message))throw e;await new Promise(r=>setTimeout(r,750));}}
}
