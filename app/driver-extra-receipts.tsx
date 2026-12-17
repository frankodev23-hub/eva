"use client";

import { OpsLoader } from "./ops-loader";
import {useEffect,useState,type FormEvent} from "react";
import {SharedModal} from "./shared-modal";
import {Banknote,Camera,Paperclip,ReceiptText} from "lucide-react";
import {supabase,message} from "./client";
import {submitEvent} from "./retry-event";
import {DatePicker} from "./ui/date-picker";
import {Button} from "./ui/shadcn/button";
import {Card} from "./ui/shadcn/card";
import {Input} from "./ui/shadcn/input";
import {Textarea} from "./ui/shadcn/textarea";
import {showOperationNotice} from "./operation-feedback";

type Invoice={id:string;number:string;issued:string;due:string|null;original_cents:number;balance_cents:number;days_late:number|null};
type Allocation={invoice_id:string;number:string;official:number;reported:number;checked:number|null};
type Receipt={id:string;customer:string;driver:string|null;reported_at:string;total_cents:number;method:string;check_number:string|null;reference:string|null;
  notes:string;state:"pending"|"approved"|"rejected";version:number;allocations:Allocation[];has_evidence:boolean};
const formatter=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const money=(cents:number)=>formatter.format(cents/100);
function cents(value:string){
  if(!/^\d{1,10}(?:\.\d{1,2})?$/.test(value))return null;
  const [whole,fraction=""]=value.split(".");
  return Number(whole)*100+Number(fraction.padEnd(2,"0"));
}
function encoded(bytes:Uint8Array){
  let text="";
  for(let index=0;index<bytes.length;index+=8192)text+=String.fromCharCode(...bytes.subarray(index,index+8192));
  return btoa(text);
}

export function ExtraReceiptForm({companyId,day,sheet,row,methods,prepareEvidence,onSaved,onDirty}:{
  companyId:string;day:string;sheet:string;row:string;methods:Record<string,string>;
  prepareEvidence:(file:File)=>Promise<{blob:Blob;name:string}>;
  onSaved:()=>void;onDirty:(dirty:boolean)=>void;
}){
  const [open,setOpen]=useState(false);
  const [invoices,setInvoices]=useState<Invoice[]>();
  const [amounts,setAmounts]=useState<Record<string,string>>({});
  const [total,setTotal]=useState("");
  const [method,setMethod]=useState("");
  const [check,setCheck]=useState("");
  const [reference,setReference]=useState("");
  const [notes,setNotes]=useState("");
  const [file,setFile]=useState<File>();
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [reload,refresh]=useState(0);
  const dirty=Boolean(Object.keys(amounts).length||total||method||check||reference||notes||file);
  useEffect(()=>{onDirty(dirty);},[dirty,onDirty]);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    void supabase!.rpc("eva_driver_extra_invoices",{c:companyId,d:day,s:sheet,r:row}).abortSignal(controller.signal)
      .then(({data,error})=>{
        if(controller.signal.aborted)return;
        if(error)setError(error.message);
        else setInvoices(data??[]);
      });
    return ()=>controller.abort();
  },[open,companyId,day,sheet,row,reload]);
  const chosen=(invoices??[]).filter(i=>Object.hasOwn(amounts,i.id));
  const allocated=chosen.reduce((sum,i)=>sum+(cents(amounts[i.id])??0),0);
  const received=cents(total);
  const ready=chosen.length>0&&chosen.length<=20&&received!=null&&received>0&&received===allocated&&Boolean(method)
    &&chosen.every(i=>{const value=cents(amounts[i.id]);return value!=null&&value>0&&value<=i.balance_cents;});
  async function save(event:FormEvent){
    event.preventDefault();
    if(!ready||busy)return;
    setBusy(true);setError("");
    try{
      const proof=file?await prepareEvidence(file):null;
      const evidence=proof?{name:proof.name,mime:proof.blob.type,content:encoded(new Uint8Array(await proof.blob.arrayBuffer()))}:null;
      const {error:failure}=await submitEvent(supabase!,"eva_report_driver_extra_receipt",{
        c:companyId,d:day,s:sheet,r:row,report:{total_cents:received,method,check:method==="check"?check:null,reference,notes,evidence,
          allocations:chosen.map(i=>({invoice_id:i.id,cents:cents(amounts[i.id])}))},
      });
      if(failure)throw failure;
      setAmounts({});setTotal("");setMethod("");setCheck("");setReference("");setNotes("");setFile(undefined);
      setInvoices(undefined);refresh(n=>n+1);onSaved();
      showOperationNotice("Cobro reportado a Cuentas por Cobrar.");
    } catch(failure){setError(message(failure));}
    finally{setBusy(false);}
  }
  return <details className="mt-4 rounded-md border p-3" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm font-semibold">Otras facturas pendientes del cliente</summary>
    {open&&<form className="mt-3 grid gap-3 text-sm" onSubmit={save}>
      {error&&<p role="alert">{error}</p>}
      {!invoices&&!error&&<p role="status">Consultando saldos oficiales…</p>}
      {invoices?.length===0&&<p>No hay otras facturas con saldo verificable disponible para registrar.</p>}
      {invoices?.map(invoice=>{
        const selected=Object.hasOwn(amounts,invoice.id);
        const applied=cents(amounts[invoice.id]??"");
        return <Card key={invoice.id} className="gap-2 p-3 shadow-none">
          <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={selected} disabled={busy} onChange={event=>{
            const checked=event.target.checked;
            setAmounts(previous=>{
              const next={...previous};
              if(checked)next[invoice.id]=(invoice.balance_cents/100).toFixed(2);else delete next[invoice.id];
              return next;
            });
          }}/><ReceiptText className="size-4" aria-hidden="true"/>{invoice.number}</label>
          <p className="m-0 text-xs text-muted-foreground">Emisión {invoice.issued} · Vencimiento {invoice.due??"desconocido"}</p>
          <p className="m-0 tabular-nums">Original {money(invoice.original_cents)} · Saldo oficial {money(invoice.balance_cents)}</p>
          <p className="m-0 text-xs">{invoice.days_late==null?"Sin vencimiento verificable":invoice.days_late>0?`Vencida · ${invoice.days_late} días`:"Corriente"}</p>
          {selected&&<label className="grid gap-1">Importe a aplicar a {invoice.number}
            <Input inputMode="decimal" value={amounts[invoice.id]} onChange={event=>setAmounts({...amounts,[invoice.id]:event.target.value})} required/>
            {applied!=null&&applied>0&&applied<=invoice.balance_cents&&<span className="text-xs text-muted-foreground">
              {applied===invoice.balance_cents?"Pago completo":`Pago parcial · saldo provisional ${money(invoice.balance_cents-applied)}`}
            </span>}
          </label>}
        </Card>;
      })}
      {chosen.length>0&&<>
        <label className="grid gap-1">Total recibido<Input required inputMode="decimal" value={total} onChange={event=>setTotal(event.target.value)}/></label>
        <p className="m-0 tabular-nums" aria-live="polite">Asignado {money(allocated)}{received!=null&&received!==allocated&&` · Diferencia ${money(received-allocated)}`}</p>
        <label className="grid gap-1">Método de pago<select className="min-h-9 rounded-md border bg-background px-2" required value={method} onChange={event=>setMethod(event.target.value)}>
          <option value="">Seleccionar método</option>{Object.entries(methods).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
        {method==="check"&&<label className="grid gap-1">Número de cheque<Input required maxLength={100} value={check} onChange={event=>setCheck(event.target.value)}/></label>}
        <label className="grid gap-1">Referencia<Input required={method==="transfer"} maxLength={200} value={reference} onChange={event=>setReference(event.target.value)}/></label>
        <label className="grid gap-1">Comentarios<Textarea maxLength={2000} value={notes} onChange={event=>setNotes(event.target.value)}/></label>
        <div className="flex flex-wrap gap-2">
          <label className="flex cursor-pointer items-center gap-1 rounded-md border p-2"><Camera className="size-4"/>Tomar foto<input type="file" capture="environment" accept="image/*" className="sr-only" onChange={event=>setFile(event.target.files?.[0])}/></label>
          <label className="flex cursor-pointer items-center gap-1 rounded-md border p-2"><Paperclip className="size-4"/>Adjuntar comprobante<input type="file" accept="image/*,application/pdf" className="sr-only" onChange={event=>setFile(event.target.files?.[0])}/></label>
        </div>
        {file&&<div className="flex flex-wrap items-center gap-2 break-all">{file.name}<Button type="button" size="sm" variant="outline" onClick={()=>setFile(undefined)}>Quitar archivo</Button></div>}
        <Button type="submit" disabled={!ready||busy}>{busy?"Guardando…":"Registrar cobro adicional"}</Button>
        <p className="text-xs text-muted-foreground">El cobro queda pendiente de revisión. El saldo oficial se actualiza con la sincronización contable.</p>
      </>}
    </form>}
  </details>;
}

export function ExtraReceiptsReview({companyId}:{companyId:string}){
  const [day,setDay]=useState(()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"America/New_York",dateStyle:"short"}).format(new Date()));
  const [rows,setRows]=useState<Receipt[]>();
  const [error,setError]=useState("");
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    void supabase!.rpc("eva_extra_receipts_review_page",{c:companyId,d:day}).abortSignal(controller.signal).then(({data,error})=>{
      if(controller.signal.aborted)return;
      if(error)setError(error.message); else setRows(data??[]);
    });
    return ()=>controller.abort();
  },[companyId,day,revision]);
  return <section className="grid gap-3" aria-label="Cobros adicionales">
    <DatePicker label="Fecha de la hoja" value={day} onChange={next=>{setRows(undefined);setError("");setDay(next);}}/>
    {error&&<p role="alert">{error}</p>}
    {!rows&&!error&&<OpsLoader variant="table">Cargando cobros adicionales…</OpsLoader>}
    {rows?.length===0&&<p>Sin cobros adicionales para esta fecha.</p>}
    {rows?.map(receipt=><ExtraReceiptReviewRow key={receipt.id+":"+receipt.version} companyId={companyId} receipt={receipt}
      onSaved={()=>refresh(n=>n+1)}/>)}
  </section>;
}

function ExtraReceiptReviewRow({companyId,receipt,onSaved}:{companyId:string;receipt:Receipt;onSaved:()=>void}){
  const [checked,setChecked]=useState<Record<string,string>>({});
  const [reason,setReason]=useState("");
  const [decision,setDecision]=useState("approved");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  async function review(event:FormEvent){
    event.preventDefault();if(busy)return;
    const checkedCents=Object.fromEntries(Object.entries(checked).map(([id,value])=>[id,cents(value)]));
    if(Object.values(checkedCents).some(value=>value==null)) {setError("Revisa los importes comprobados.");return;}
    setBusy(true);setError("");
    try{
      const {error:failure}=await supabase!.rpc("eva_review_extra_receipt",{c:companyId,receipt:receipt.id,expected:receipt.version,
        decision,reason,checked:checkedCents});
      if(failure)throw failure;
      onSaved();
    }catch(failure){setError(message(failure));}finally{setBusy(false);}
  }
  async function download(){
    setError("");
    try{
      const {data,error:failure}=await supabase!.rpc("eva_extra_receipt_file",{c:companyId,receipt:receipt.id});
      if(failure||!data)throw failure??new Error("Comprobante no disponible.");
      const file=new Blob([Uint8Array.from(atob(data.content),char=>char.charCodeAt(0))],{type:data.mime});
      const url=URL.createObjectURL(file);
      const link=document.createElement("a");link.href=url;link.download=data.name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch(failure){setError(message(failure));}
  }
  return <Card className="gap-2 p-3 shadow-none">
    <strong>{receipt.customer} · {money(receipt.total_cents)}</strong>
    <p className="m-0 text-sm">{receipt.driver??"Conductor"} · {new Date(receipt.reported_at).toLocaleString("es-US",{timeZone:"America/New_York"})}
      {" · "}{receipt.state==="pending"?"Pendiente de revisión":receipt.state==="approved"?"Confirmado internamente":"Rechazado"}</p>
    <p className="m-0 text-sm">{receipt.method}{receipt.check_number&&` · Cheque ${receipt.check_number}`}{receipt.reference&&` · ${receipt.reference}`}</p>
    {receipt.notes&&<p className="m-0 whitespace-pre-wrap text-sm">{receipt.notes}</p>}
    {receipt.has_evidence&&<Button type="button" variant="outline" size="sm" className="self-start" onClick={()=>void download()}>Descargar comprobante</Button>}
    {error&&<p role="alert">{error}</p>}
    <form className="grid gap-2 text-sm" onSubmit={review}>
      <ul className="m-0 grid list-none gap-2 p-0">{receipt.allocations.map(a=><li key={a.invoice_id} className="rounded-md border p-2">
        <p className="m-0">{a.number} · Reportado {money(a.reported)} · Saldo observado {money(a.official)}</p>
        {receipt.state==="pending"&&decision==="approved"&&<label className="mt-1 grid gap-1">
          Importe comprobado para {a.number}<Input inputMode="decimal" value={checked[a.invoice_id]??(a.reported/100).toFixed(2)}
            onChange={event=>setChecked({...checked,[a.invoice_id]:event.target.value})}/></label>}
        {a.checked!=null&&<span>Comprobado {money(a.checked)}</span>}
      </li>)}</ul>
      {receipt.state==="pending"&&<>
        <label className="grid gap-1">Decisión<select className="min-h-9 rounded-md border bg-background px-2" value={decision} onChange={event=>setDecision(event.target.value)}>
          <option value="approved">Confirmar cobro</option><option value="rejected">Rechazar cobro</option></select></label>
        <label className="grid gap-1">Motivo de diferencia o rechazo<Textarea required={decision==="rejected"} maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label>
        <Button disabled={busy} type="submit">Guardar revisión</Button>
      </>}
    </form>
  </Card>;
}

type CollectionRow={id:string;customer:string;document:string;method:string;cents:number;registered:string;cheque?:string;reference?:string};
export function ExtraReceiptRouteSummary({companyId,day,sheet,revision,methods}:{
  companyId:string;day:string;sheet:string;revision:number;methods:Record<string,string>;
}){
  const [rows,setRows]=useState<CollectionRow[]|null>();
  const [open,show]=useState(false);
  const [filter,select]=useState("Todos");
  useEffect(()=>{
    const controller=new AbortController();
    void supabase!.rpc("eva_route_collections",{c:companyId,d:day,s:sheet}).abortSignal(controller.signal)
      .then(({data,error})=>{if(!controller.signal.aborted)setRows(error||!Array.isArray(data)?null:data)});
    return ()=>controller.abort();
  },[companyId,day,sheet,revision]);
  if(!rows)return <span role="status">{rows===null?"Cobros no disponibles":"Total recibido —"}</span>;
  const entries=[...new Map(rows.map(r=>[r.id,r])).values()];
  const groups=[...new Set(["cash","check",...entries.map(r=>r.method)])].map(method=>{
    const items=entries.filter(r=>r.method===method);
    const name=method==="cash"?"Cash":method==="check"?"Check":methods[method]??method;
    return {name,items,cents:items.reduce((n,r)=>n+r.cents,0)};
  });
  const total=money(groups.reduce((n,g)=>n+g.cents,0));
  return <>
    <Button variant="ghost" type="button" className="h-auto! whitespace-normal! justify-start! px-1! min-w-0 max-w-[54%]! cursor-pointer gap-1 border-l pl-2 text-left text-xs tabular-nums hover:underline [overflow-wrap:anywhere]" onClick={()=>{select("Todos");show(true)}}>
      <span className="grid min-w-0 gap-1 text-left"><span>Total recibido</span><strong>{total}</strong>
      <span className="flex items-center gap-1 text-emerald-800 dark:text-emerald-300"><Banknote size={14}/>Cash {money(groups[0].cents)}</span>
      <span className="flex items-center gap-1 text-blue-800 dark:text-blue-300"><ReceiptText size={14}/>Check {money(groups[1].cents)}</span></span>
    </Button>
    {open&&<SharedModal title="Detalle de dinero recibido" onClose={()=>show(false)}>
      <div className="grid gap-3 p-3 text-sm tabular-nums [overflow-wrap:anywhere]">
        <strong>{day} · {entries.length} cobros · Total {total}</strong>
        <div>{groups.map(g=>g.name+" "+money(g.cents)).join(" · ")}</div>
        <div className="flex flex-wrap gap-1">{["Todos","Cash","Check"].map(f=><Button key={f} variant={filter===f?"default":"outline"} aria-pressed={filter===f} onClick={()=>select(f)}>{f}</Button>)}</div>
        {groups.filter(g=>filter==="Todos"||filter===g.name).map(g=><section key={g.name}>
          <h3 className="font-semibold">{g.name} · Subtotal {money(g.cents)}</h3>
          {g.items.map(r=><div key={r.id} className="grid gap-1 border-t py-2">
            <b>{r.customer} · {money(r.cents)}</b>
            <span>{[r.document,r.reference,r.cheque&&"Cheque "+r.cheque].filter(Boolean).join(" · ")}</span>
            <time dateTime={r.registered}>{new Date(r.registered).toLocaleString("es-US",{timeZone:"America/New_York",timeZoneName:"short"})}</time>
          </div>)}
        </section>)}
      </div>
    </SharedModal>}
  </>;
}
