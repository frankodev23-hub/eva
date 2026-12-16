"use client";

import { useEffect, useState } from "react";
import { message, supabase } from "./client";
import { catalogCells, catalogHeaders, reconcile, type MidwayProduct, type MidwayStatus } from "./midway";
import styles from "./credit-workspace.module.css";

export function MidwayMaster({companyId,month,location,category,products,ready,comparison,revision}:{
  companyId:string; month:string; location:string; category:"Mix"|"GNA"; products:MidwayProduct[];
  ready:boolean; comparison:boolean; revision:number;
}) {
  const [search,setSearch]=useState("");
  const [sort,setSort]=useState({column:2,direction:1});
  const [states,setStates]=useState<Map<string,MidwayStatus>>();
  const [error,setError]=useState("");
  const [exportError,setExportError]=useState("");
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    const ctrl=new AbortController();
    setError(""); setStates(undefined);
    void supabase!.rpc("eva_midway_status",{c:companyId,period_start:month+"-01",site:location||null})
      .abortSignal(ctrl.signal).then(({data,error})=>{
        if(ctrl.signal.aborted) return;
        if(error) setError(error.message);
        else setStates(new Map((data as MidwayStatus[]).map(s=>[s.upc,s])));
      });
    return ()=>ctrl.abort();
  },[companyId,month,location,revision,attempt]);
  const all=products.filter(p=>p.category===category);
  const headers=comparison
    ? ["UPC","Código","Producto","Artículo NetSuite","Código NetSuite","Registros EVA","Piezas EVA","Piezas NetSuite","Resultado"]
    : [...catalogHeaders,"Piezas del período","Registros"];
  const rows=all.filter(p=>[p.upc,p.code,p.description].some(v=>v.toLowerCase().includes(search.trim().toLowerCase())))
    .map(p=>{
      const s=states?.get(p.upc);
      const qty=s ? s.records ? s.qty : 0 : null;
      const count=s ? s.records??0 : null;
      return comparison ? [p.upc,p.code,p.description,s?.item_id,s?.item_id?s.ns_code:null,count,qty,
        s?.pending ? null : s?.pieces,reconcile(p,s)] : [...catalogCells(p,s),qty,count];
    }).sort((a,b)=>{
      const x=a[sort.column],y=b[sort.column];
      return sort.direction*(typeof x==="number" && typeof y==="number" ? x-y :
        String(x??"").localeCompare(String(y??""),"es",{numeric:true}));
    });

  async function download() {
    setExportError("");
    try {
      const {tableWorkbook}=await import("./sales-chart-export");
      const bytes=await tableWorkbook([{title:"Midway "+category,rows:[catalogHeaders,...all.map(p=>catalogCells(p,states?.get(p.upc)))]}]);
      const link=document.createElement("a");
      link.href=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
      link.download="MIDWAY-Catalogo-"+category+".xlsx";
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    }catch(reason){setExportError(message(reason));}
  }

  return <>
    <div className={styles.reportToolbar}>
      <label>Buscar por UPC, código o producto<input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <strong>{rows.length} de {all.length} productos · {category}</strong>
      {!comparison && <button type="button" className="secondary" disabled={!ready||!all.length} onClick={()=>void download()}>Exportar catálogo {category} a Excel</button>}
    </div>
    <p>{comparison ? "Solo se comparan piezas del mismo artículo, documento, cliente, fecha y locación. Las unidades sin equivalencia quedan pendientes." :
      "El mes y la locación solo afectan las piezas y los registros. La exportación incluye todo el catálogo de la clasificación."}</p>
    {exportError && <p role="alert">{exportError}</p>}
    {error ? <p role="alert">No se pudo verificar NetSuite. {error} <button type="button" onClick={()=>retry(attempt+1)}>Reintentar</button></p> :
      !states && <p role="status">Verificando productos y cantidades…</p>}
    {!ready ? <p role="status">Esperando el catálogo maestro…</p> : !all.length ? <p role="alert">No hay productos en el catálogo de {category}. Verifica la carga antes de registrar créditos.</p> :
      <div className="table-scroll"><table><thead><tr>{headers.map((h,i)=>
        <th key={h} scope="col" aria-sort={sort.column===i?sort.direction===1?"ascending":"descending":"none"}>
          <button type="button" className="secondary" onClick={()=>setSort({column:i,direction:sort.column===i?-sort.direction:1})}>{h}{sort.column===i?sort.direction===1?" ↑":" ↓":""}</button>
        </th>)}</tr></thead>
        <tbody>{rows.map(row=><tr key={String(row[0])}>{row.map((v,i)=><td key={headers[i]}>{!comparison && i===3 && typeof v==="number"?v.toFixed(2):v??"—"}</td>)}</tr>)}</tbody>
      </table></div>}
  </>;
}
