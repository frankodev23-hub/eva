"use client";
import {useEffect,useState} from "react";
import {supabase} from "./client";

type Reading={documents?:string;financial?:string;evaluated?:string;balance?:{value:number|null;updated:string}};
export function useCardObservation(c:string,k:string){
 const key=JSON.stringify([c,k]);
 const [state,set]=useState<{key:string;reading?:Reading;error:boolean}>();
 useEffect(()=>{
  const client=supabase;
  if(!client||!k)return;
  const controller=new AbortController();
  let running=false,last=0;
  async function check(){
   if(document.hidden||running||Date.now()-last<15000)return;
   last=Date.now();running=true;
   try{
    const {data,error}=await client!.rpc("eva_card_observation",{c,k}).abortSignal(AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]));
    if(!controller.signal.aborted)set(error?{key,error:true}:{key,reading:data,error:false});
   }catch{if(!controller.signal.aborted)set({key,error:true})}
   finally{running=false}
  }
  void check();
  const timer=window.setInterval(check,60000);
  document.addEventListener("visibilitychange",check);
  return ()=>{controller.abort();clearInterval(timer);document.removeEventListener("visibilitychange",check)};
 },[key,c,k]);
 return state?.key===key?state:undefined;
}
