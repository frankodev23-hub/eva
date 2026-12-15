"use client";

import {useEffect,useState} from "react";
import {supabase} from "./client";

type CommercialRow={customer_id:string;score:number;provisional:boolean};
type CommercialSnapshot={score:number;policy_version:number;period_start:string;period_end:string;evaluated_at:string};

export async function readCommercialHistory(companyId:string,customerId:string){
  if(!supabase)return [];
  const {data,error}=await supabase.rpc("eva_commercial_history",{c:companyId,customer:customerId});
  if(error)throw error;
  return (data??[]) as CommercialSnapshot[];
}

export async function readCommercial(companyId:string,ids:string[],signal?:AbortSignal){
  if(!supabase||!ids.length)return new Map<string,CommercialRow>();
  const result=new Map<string,CommercialRow>();
  for(let offset=0;offset<ids.length;offset+=100){
    const request=supabase.rpc("eva_commercial_read",{c:companyId,customers:ids.slice(offset,offset+100)});
    const {data,error}=await (signal?request.abortSignal(signal):request);
    if(error?.code==="PGRST202"&&offset===0)return result;
    if(error)throw error;
    for(const row of (data??[]) as CommercialRow[])result.set(row.customer_id,row);
  }
  return result;
}

export function useCommercial(companyId:string,customerIds:string[]){
  const ids=JSON.stringify(customerIds);
  const key=JSON.stringify([companyId,ids]);
  const [query,setQuery]=useState<{key:string;rows?:Map<string,CommercialRow>;error?:boolean}>();
  useEffect(()=>{
    const controller=new AbortController();
    void readCommercial(companyId,JSON.parse(ids),controller.signal).then(rows=>{
      if(!controller.signal.aborted)setQuery({key,rows});
    }).catch(()=>{
      if(!controller.signal.aborted)setQuery({key,error:true});
    });
    return ()=>controller.abort();
  },[companyId,ids,key]);
  return query?.key===key?query:undefined;
}
