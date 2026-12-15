"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Settings2 } from "lucide-react";
import { usePortalText } from "./account-menu";
import { Button } from "./ui/shadcn/button";
import { Checkbox } from "./ui/shadcn/checkbox";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "./ui/shadcn/sheet";

type Item={id:string;name:string;chart:ReactNode};
type Layout={order:string[];hidden:string[]};

export function SalesChartLayout({items,storageKey}:{items:Item[];storageKey?:string}) {
  const t=usePortalText();
  const [open,setOpen]=useState(false);
  const [layout,setLayout]=useState<Layout>({order:[],hidden:[]});
  useEffect(()=>{
    if(!storageKey)return;
    try {
      const stored=JSON.parse(localStorage.getItem(storageKey)??"null");
      if(Array.isArray(stored?.order)&&Array.isArray(stored?.hidden))setLayout(stored);
    } catch { /* Defaults apply if storage is unavailable. */ }
  },[storageKey]);
  const ids=items.map(item=>item.id);
  const order=[...new Set([...layout.order.filter(id=>ids.includes(id)),...ids])];
  function save(next:Layout) {
    setLayout(next);
    if(storageKey)try {localStorage.setItem(storageKey,JSON.stringify(next));} catch { /* Session state is still available. */ }
  }
  function move(index:number,offset:number) {
    const next=[...order],target=index+offset;
    if(target<0||target>=next.length)return;
    [next[index],next[target]]=[next[target],next[index]];
    save({...layout,order:next});
  }
  return <div className="grid min-w-0 gap-2">
    <Button type="button" variant="outline" size="sm" className="w-fit" onClick={()=>setOpen(true)}>
      <Settings2/>{t("Organizar gráficos","Organize charts")}
    </Button>
    <div className="grid min-w-0 gap-3 lg:grid-cols-2 xl:grid-cols-3">
      {order.filter(id=>!layout.hidden.includes(id)).map(id=><div className="min-w-0" key={id}>{items.find(item=>item.id===id)?.chart}</div>)}
    </div>
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent closeLabel={t("Cerrar","Close")}>
        <SheetHeader><SheetTitle>{t("Organizar gráficos","Organize charts")}</SheetTitle>
          <SheetDescription>{t("Cambia el orden y los gráficos visibles de esta sección.","Change the order and the visible charts in this section.")}</SheetDescription></SheetHeader>
        <ul className="m-0 list-none divide-y divide-border px-4">
          {order.map((id,index)=>{
            const name=items.find(item=>item.id===id)?.name;
            return <li key={id} className="flex items-center gap-1 py-1">
              <label className="mr-auto flex items-center gap-2 text-sm"><Checkbox checked={!layout.hidden.includes(id)} onCheckedChange={checked=>
                save({...layout,hidden:checked?layout.hidden.filter(value=>value!==id):[...layout.hidden,id]})}/>{name}</label>
              <Button variant="ghost" size="icon" aria-label={t("Subir","Move up")+" "+name} disabled={index===0} onClick={()=>move(index,-1)}><ArrowUp/></Button>
              <Button variant="ghost" size="icon" aria-label={t("Bajar","Move down")+" "+name} disabled={index===order.length-1} onClick={()=>move(index,1)}><ArrowDown/></Button>
            </li>;
          })}
        </ul>
        <Button variant="outline" size="sm" className="mx-4 w-fit" onClick={()=>save({order:[],hidden:[]})}>{t("Restablecer distribución","Reset layout")}</Button>
      </SheetContent>
    </Sheet>
  </div>;
}
