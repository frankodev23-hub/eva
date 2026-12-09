"use client";
import {useRef,useState} from 'react';
import {supabase} from '../../client';
import {requestNetSuite} from '../../netsuite-bridge';
import {parseCsv} from '../../../integrations/netsuite-browser/ev-csv.mjs';
export function OpenFinancial({disabled,onBusy}:{disabled:boolean;onBusy:(v:boolean)=>void}) {
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const stop=useRef(false);
 async function load(source:'invoices'|'creditMemos') {
  if (!supabase||busy||disabled) return;
  const db=supabase; stop.current=false;setBusy(true);onBusy(true);
  let company='',leased=false;const holder=crypto.randomUUID();
  const rpc=async(name:string,args:Record<string,unknown>)=>{const {data,error}=await db.rpc(name,{target_company:company,...args});if(error)throw Error(error.message);return data;};
  const check=()=>{if(stop.current)throw Error('Pausado. Los lotes ya enviados se conservan.');};
  try {
   const {data,error}=await db.from('companies').select('id').eq('netsuite_account','5616726').ilike('name','cad import inc');
   if(error||data?.length!==1)throw Error('Empresa CAD no disponible');company=data[0].id;
   await rpc('ev_stage_authorize',{});leased=await rpc('ev_scheduler_lease',{holder});if(!leased)throw Error('Otro proceso tiene el turno.');
   setMessage('Descargando cartera abierta de NetSuite…');
   const capture=await requestNetSuite<{csv:string;rows:number}>({type:'eva-stage-ev-csv',report:source==='invoices'?'openInvoices':'openCreditMemos',mode:'all'});
   check();const parsed:string[][]=parseCsv(capture.csv);const headers=parsed.shift()?.map(h=>h.trim())??[];
   if(parsed.length!==capture.rows||!headers.length||new Set(headers).size!==headers.length||parsed.some(r=>r.length!==headers.length))throw Error('CSV inconsistente');
   if(!parsed.length){setMessage('NetSuite devolvió cero filas. Verifica el Saved Search; no se modificaron documentos.');return;}
   if(parsed.length>30000)throw Error('Más de 30,000 filas: requiere captura por rangos. No se publicaron datos.');
   const rows=parsed.map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]]))).sort((a,b)=>a.internal_id.localeCompare(b.internal_id));
   const manifest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(rows)))),b=>b.toString(16).padStart(2,'0')).join('');
   const run=await rpc('ev_open_financial_begin',{target_source:source,total_rows:rows.length,manifest,holder});
   for(let i=0;i<rows.length;i+=500){check();if(!await rpc('ev_scheduler_lease',{holder}))throw Error('Turno vencido');await rpc('ev_stage_batch',{target_run:run.run_id,batch_index:i/500,input_rows:rows.slice(i,i+500)});setMessage(`${source}: ${Math.min(i+500,rows.length)}/${rows.length} filas en staging`);}
   check();await rpc('ev_stage_finish',{target_run:run.run_id});check();setMessage('Publicando y verificando transferencia…');
   const result=await rpc('ev_open_financial_publish',{target_source:source,target_run:run.run_id,holder});
   setMessage(`${source}: ${result.rows} filas; nuevos ${result.new_rows}, modificados ${result.modified_rows}, idénticos ${result.unchanged_rows}. Cobertura pendiente de conciliación.`);
  }catch(e){setMessage(e instanceof Error?e.message:String(e));}finally{if(leased)await rpc('ev_scheduler_lease',{holder,release_lease:true}).catch(()=>{});setBusy(false);onBusy(false);}
 }
 return <section style={{border:'1px solid #8795a5',borderRadius:12,padding:16,margin:'20px 0'}}><h2>Carga inicial financiera</h2><p>Documentos abiertos de cualquier fecha. Pausa primero el histórico y el programador financiero. Ejecuta una fuente a la vez.</p><div style={{display:'flex',gap:12,flexWrap:'wrap'}}><button disabled={disabled||busy} onClick={()=>void load('invoices')}>Importar facturas abiertas</button><button disabled={disabled||busy} onClick={()=>void load('creditMemos')}>Importar créditos abiertos</button><button disabled={!busy} onClick={()=>{stop.current=true;setMessage('Pausa solicitada; espera el lote actual.');}}>Pausar carga</button></div><p role="status">{message}</p></section>;
}
