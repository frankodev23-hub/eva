"use client";
import {useEffect,useState} from "react";
import {supabase} from "./client";

type Stamp=Record<string,string>;
type Listener=(value:Stamp)=>void;
const watches=new Map<string,{listeners:Set<Listener>;close:()=>void}>();

// One small version request per visible company, even with several panels open.
// The token contains no customer data. Only reload consumers of changed sources.
function subscribe(c:string,listener:Listener){
 let watch=watches.get(c);
 if(!watch){
  const controller=new AbortController(),listeners=new Set<Listener>();
  let running=false;
  async function read(){
   if(!supabase||running||document.hidden)return;
   running=true;
   try{
    const {data,error}=await supabase.rpc("eva_financial_revision",{c})
      .abortSignal(AbortSignal.any([controller.signal,AbortSignal.timeout(8000)]));
    if(!controller.signal.aborted)listeners.forEach(fn=>fn(error||!data?{}:data));
   }catch{if(!controller.signal.aborted)listeners.forEach(fn=>fn({}))}
   finally{running=false}
  }
  const timer=window.setInterval(read,20000);
  const sync=(event:Event)=>{if((event as CustomEvent).detail===c)void read()};
  document.addEventListener("visibilitychange",read);
  window.addEventListener("online",read);
  window.addEventListener("eva-sync-complete",sync);
  watch={listeners,close(){
   controller.abort();window.clearInterval(timer);
   document.removeEventListener("visibilitychange",read);
   window.removeEventListener("online",read);
   window.removeEventListener("eva-sync-complete",sync);
  }};
  watches.set(c,watch);
  void read();
 }
 watch.listeners.add(listener);
 return ()=>{
  watch.listeners.delete(listener);
  if(!watch.listeners.size){watch.close();watches.delete(c)}
 };
}

export function useFinancialRevision(company:string,active=true,sources=""){
 const [revision,bump]=useState(0);
 useEffect(()=>{
  if(!company||!active)return;
  let last:string|undefined;
  return subscribe(company,v=>{
   const keys=sources?sources.split(","):Object.keys(v).sort();
   const stamp=JSON.stringify(keys.map(k=>[k,v[k],Date.now()-Date.parse(v[k])>1800000]));
   if(last!==undefined&&last!==stamp)bump(n=>n+1);
   last=stamp;
  });
 },[company,active,sources]);
 return revision;
}
