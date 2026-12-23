import {parseCsv,validateEvCsv,reports} from './ev-csv.mjs';
export async function stageDirect({source,window,csv,rpc,guard,onStaging=()=>{}}) {
 if(!['customers','customerBalances','invoices','creditMemos','payments','paymentApplications','items','inventory','salesDetails'].includes(source))throw Error('Fuente no autorizada para staging directo');
 if(typeof csv!=='string'||new TextEncoder().encode(csv).length>16*1024*1024)throw Error('CSV demasiado grande o inválido');
 const validation=validateEvCsv(source,csv);
 const mode=window.mode;
 if(mode!==(reports[source].snapshot?'all':'modified'))throw Error('Ventana inválida');
 if(validation.rows>30000||(!validation.rows&&mode!=='modified'))throw Error('Cantidad de filas inválida');
 const parsed=parseCsv(csv),headers=parsed.shift().map(h=>h.trim());
 const ordered=headers.map((key,index)=>({key,index})).filter(({key})=>source!=='payments'||!['amount_remaining','amount_paid'].includes(key)).sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
 // Match parseOpenDocuments for territory before hashing the same transaction.
 // Preserve identifiers, monetary strings and every other CSV field as received.
 const normalizeTerritory=source==='invoices'||source==='creditMemos';
 const rows=parsed.map(row=>Object.fromEntries(ordered.map(({key,index})=>
  [key,normalizeTerritory&&key==='territory'?row[index].trim():row[index]])));
 const manifest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(rows)))),x=>x.toString(16).padStart(2,'0')).join('');
 const args={target_source:source,target_mode:mode,total_rows:rows.length,manifest};
 if(mode==='modified')Object.assign(args,{window_from:window.from,window_to:window.to});
 onStaging();await guard();const begin=await rpc(mode==='modified'?'ev_stage_begin_window':'ev_stage_begin',args);
 if(!begin?.run_id)throw Error('Staging sin identificador');
 const scope={target_run:begin.run_id};
 for(let i=0;i<rows.length;i+=500){await guard();await rpc('ev_stage_batch',{...scope,batch_index:i/500,input_rows:rows.slice(i,i+500)});}
 await guard();const result=await rpc('ev_stage_finish',scope);
 if(result?.run_id!==begin.run_id)throw Error('Confirmación de staging inválida');
 return result;
}
