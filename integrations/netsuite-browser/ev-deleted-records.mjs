import {parseCsv} from './ev-csv.mjs';

const aliases = {
 'date deleted':'deleted_at', 'record type':'type', 'name':'name', 'record name':'name',
 'deleted by':'actor', 'context':'context', 'external id':'external_id',
 'internal id':'internal_id', 'record id':'internal_id',
};

export function parseDeletedRecords(csv) {
 const rows=parseCsv(csv);
 const headers=(rows.shift()??[]).map(header=>aliases[header.trim().toLowerCase()]);
 if(headers.some(header=>!header)||new Set(headers).size!==headers.length||
    !['deleted_at','type','name','context','actor'].every(header=>headers.includes(header))) {
  throw Error('Encabezados inesperados del Saved Search 2890');
 }
 if(rows.length>=30000)throw Error('Exportación 2890 alcanza el límite de filas');
 return rows.map(values=>{
  if(values.length!==headers.length)throw Error('Fila incompleta en 2890');
  const {deleted_at,type,name,context,actor,external_id,internal_id}=Object.fromEntries(headers.map((k,i)=>[k,values[i].trim()]));
  const m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)$/i.exec(deleted_at);
  if(!m||!type||!name||!context)throw Error('Fecha o evidencia inválida en 2890');
  const [,month,day,year,hour,minute,second='00',meridiem]=m;
  const isoDate=`${year}-${month.padStart(2,'0')}-${day.padStart(2,'0')}`;
  const calendar=new Date(isoDate+'T00:00:00Z');
  if(!Number.isFinite(+calendar)||calendar.toISOString().slice(0,10)!==isoDate||
     +hour<1||+hour>12||+minute>59||+second>59)throw Error('Fecha inválida en 2890');
  const hh=String(+hour%12+(meridiem.toLowerCase()==='pm'?12:0)).padStart(2,'0');
  return {deleted_local:`${isoDate}T${hh}:${minute}:${second}`,precision:m[6]?'second':'minute',
   type,name,context,actor,external_id:external_id||null,internal_id:internal_id||null};
 });
}

export async function syncDeletedRecords({download,rpc,guard,step,resume,onProgress=async()=>{}}) {
 const plan=await rpc('ev_document_sync_plan',{});
 if(!plan||typeof plan!=='object'||Array.isArray(plan)||typeof plan.enabled!=='boolean'){
  throw Error('ev_document_sync_plan: respuesta inválida; se esperaba enabled booleano');
 }
 if(plan.enabled===false)return {message:'integración documental desactivada'};
 step('descarga de eliminaciones');
 const snapshot=await download({type:'eva-stage-ev-csv',report:'deletedRecords',mode:'all'},AbortSignal.timeout(30000));
 const rows=parseDeletedRecords(snapshot.csv);
 const totals={confirmed:0,review:0};
 // This bookmark resumes a transfer, not an authoritative completeness watermark.
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(snapshot.csv))),
  byte=>byte.toString(16).padStart(2,'0')).join('');
 const start=resume?.digest===digest&&Number.isSafeInteger(resume.next)&&resume.next>0&&resume.next<rows.length
  ?Math.max(0,resume.next-10):0;
 const end=Math.min(start+300,rows.length);
 for(let offset=start;offset<end;offset+=100){
  await guard();
  step('registro de eventos documentales');
  const result=await rpc('ev_ingest_document_deletions',{capture:rows.slice(offset,Math.min(offset+100,end))});
  totals.confirmed+=result.confirmed;
  totals.review+=result.review;
  const next=Math.min(offset+100,end);
  await onProgress(next<rows.length?{digest,next}:null);
 }
 return {message:`${totals.confirmed} eliminaciones confirmadas nuevas; ${totals.review} evidencias en revisión; ${rows.length-end} filas pendientes de enviar`};
}
