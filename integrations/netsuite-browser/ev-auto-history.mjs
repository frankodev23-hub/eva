export const HISTORY_START='2025-01-01';
import {parseCsv} from './ev-csv.mjs';
export function closedYears(now=Date.now()) {
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const part=k=>Number(today.find(p=>p.type===k).value);
 const end=new Date(Date.UTC(part('year'),part('month')-1,part('day')-1)).toISOString().slice(0,10);
 return Array.from({length:Math.max(0,Number(end.slice(0,4))-2024)},(_,i)=>{const year=Number(end.slice(0,4))-i;return {window_from:`${year}-01-01`,window_to:year===Number(end.slice(0,4))?end:`${year}-12-31`};});
}
export async function historyStep({rpc,download,guard,step,enabled,now=Date.now(),limits={}}) {
 for(const range of closedYears(now)) {
  await guard(); if(!await enabled()) return {message:'pausado'};
  const plans=await rpc('ev_compact_history_queue_range',range);
  for(const plan of plans) {
   const control={...range,target_plan:plan.plan_id};
   await guard(); if(!await enabled()) return {message:'pausado'};
   const state=await rpc('ev_compact_history_control_range',{...control,should_pause:false});
   if(state.capacity.state==='stop') return {message:'capacidad detenida',delay:900000,progress:state.progress,range};
   const b=state.next;if(!b)continue;
   if(b.date_from<HISTORY_START||b.date_to<b.date_from)throw Error('Bloque fuera de retención histórica');
   const target_block=b.block_id; const label=`${b.source} ${b.date_from} a ${b.date_to}`;
   let run=b.staged_run??b.finish_run; let rowCount=null; const started=Date.now();
   const days=1+Math.round((Date.parse(b.date_to)-Date.parse(b.date_from))/86400000);
   if(!b.staged_run&&b.finish_run){step(`histórico · recuperar staging ${label}`);await guard();if(!await enabled())return {message:'pausado; staging conservado'};await rpc('ev_stage_finish',{target_run:run});}
   if(!run&&days>(limits[b.source]??7)){await guard();if(!await enabled())return {message:'pausado'};await rpc('ev_compact_history_split',{target_block});return {message:`dividido preventivamente ${label}`,range,limits};}
   if(!run){
    step(`histórico · descarga ${label}`);
    let capture;
    try {capture=await download({type:'eva-stage-ev-csv',report:b.source,mode:'historical',from:b.date_from,to:b.date_to},AbortSignal.timeout(110000));if(capture.rows>=30000)throw Error('límite de filas');}
    catch(e){if(b.date_from!==b.date_to&&/MiB|límite de filas|CSV demasiado grande|30,000 filas/i.test(e.message)){await guard();if(!await enabled())return {message:'pausado'};await rpc('ev_compact_history_split',{target_block});return {message:`dividido ${label}`,range,limits:{...limits,[b.source]:Math.max(1,Math.ceil(days/2))}};}throw e;}
    if(!capture.csv)throw Error('CSV histórico ausente');
    const parsed=parseCsv(capture.csv),headers=parsed.shift()?.map(x=>x.trim())??[];
    if(!headers.length||headers.some(x=>!x)||new Set(headers).size!==headers.length||parsed.some(r=>r.length!==headers.length)||parsed.length!==capture.rows)throw Error('CSV histórico inválido');
    await guard();if(!await enabled())return {message:'pausado'};
    if(!parsed.length){await rpc('ev_compact_history_empty',{target_block,csv_headers:headers});return {message:`confirmado vacío ${label}`,range,progress:state.progress};}
    rowCount=parsed.length;
    const ordered=headers.map((key,index)=>({key,index})).sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
    const rows=parsed.map(r=>Object.fromEntries(ordered.map(({key,index})=>[key,r[index]])));
    const manifest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(rows)))),x=>x.toString(16).padStart(2,'0')).join('');
    step(`histórico · staging ${label}`);
    const begin=await rpc('ev_stage_begin_history',{target_source:b.source,target_block,window_from:b.date_from,window_to:b.date_to,total_rows:rows.length,manifest});
    run=begin.run_id;if(!run)throw Error('Captura sin identificador');
    if(!begin.confirmed){for(let i=0;i<rows.length;i+=500){await guard();if(!await enabled())return {message:'pausado; staging conservado'};await rpc('ev_stage_batch',{target_run:run,batch_index:i/500,input_rows:rows.slice(i,i+500)});}await guard();await rpc('ev_stage_finish',{target_run:run});}
   }
   await guard();if(!await enabled())return {message:'pausado; staging conservado'};
   step(`histórico · confirmación ${label}`);const result=await rpc('ev_compact_history_confirm',{target_block,target_run:run});
   rowCount=Number(result?.rows??rowCount??0);const seconds=Math.max(1,(Date.now()-started)/1000);
   const after=await rpc('ev_compact_history_control_range',control);
   return {message:`confirmado ${label} · ${rowCount} filas · ${Math.round(rowCount/seconds)} filas/s${(b.staged_run||b.finish_run)?" · staging recuperado":""}`,range,progress:after.progress,limits};
  }
 }
 return {message:'Sin bloques pendientes de días cerrados',delay:900000,complete:true};
}
