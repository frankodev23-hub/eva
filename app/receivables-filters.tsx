"use client";

import { useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { usePortalText } from "./account-menu";
import { DatePicker } from "./ui/date-picker";
import { useIsMobile } from "./ui/shadcn/use-mobile";
import { Badge } from "./ui/shadcn/badge";
import { Button } from "./ui/shadcn/button";
import { Input } from "./ui/shadcn/input";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/shadcn/popover";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "./ui/shadcn/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { emptyPortfolioFilters, type PortfolioFilters, type PortfolioRow } from "./receivables-portfolio";

export function ReceivablesFilters({value,rows,onChange,onOpen}:{value:PortfolioFilters;rows:PortfolioRow[];onChange:(next:PortfolioFilters)=>void;onOpen:()=>void}) {
  const t=usePortalText();
  const [open,setOpen]=useState(false);
  const mobile=useIsMobile();
  const update=(key:keyof PortfolioFilters,next:string)=>onChange({...value,[key]:next});
  const labels={
    customer:t("Cliente","Customer"),seller:t("Vendedor","Sales rep"),route:t("Ruta","Route"),location:t("Locación","Location"),
    terms:t("Términos de pago","Payment terms"),state:t("Estado financiero","Financial status"),
    balanceMin:t("Saldo mínimo","Minimum balance"),balanceMax:t("Saldo máximo","Maximum balance"),
    overdueMin:t("Vencido mínimo","Minimum overdue"),overdueMax:t("Vencido máximo","Maximum overdue"),
    age:t("Días de atraso (mín.)","Days overdue (min.)"),invoices:t("Facturas abiertas (mín.)","Open invoices (min.)"),
    due:t("Próximo vencimiento hasta","Next due no later than"),
  };
  const states={overdue:t("Con saldo vencido","Overdue"),current:t("Al día","Current"),unknown:t("Sin fecha de vencimiento","No due date")};
  const active=Object.entries(value).filter(([,item])=>item) as [keyof PortfolioFilters,string][];
  const body=<div className="grid gap-2 p-1 sm:grid-cols-2">
    {(["seller","route","location","terms","state"] as const).map(key=>{
      const options=key==="state"?Object.entries(states):
        [...new Set(rows.map(row=>row.customer[key]).filter((item):item is string=>Boolean(item)))].sort().map(item=>[item,item]);
      return <div className="grid min-w-0 gap-1 text-xs" key={key}><span>{labels[key]}</span>
        <Select value={value[key]? "value:"+value[key]:"all"} onValueChange={next=>update(key,next==="all"?"":next.slice(6))} disabled={key==="terms"&&!options.length}>
          <SelectTrigger aria-label={labels[key]} className="w-full"><SelectValue/></SelectTrigger>
          <SelectContent><SelectItem value="all">{t("Todos","All")}</SelectItem>
            {options.map(([item,label])=><SelectItem key={item} value={"value:"+item}>{label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>;
    })}
    {(["balanceMin","balanceMax","overdueMin","overdueMax","age","invoices"] as const).map(key=>{
      const integers=key==="age"||key==="invoices";
      return <label key={key} className="grid min-w-0 gap-1 text-xs">{labels[key]}
        <Input inputMode={integers?"numeric":"decimal"} value={value[key]} onChange={event=>{
          const next=event.target.value;
          if((integers?/^\d{0,6}$/:/^\d{0,11}(?:\.\d{0,2})?$/).test(next))update(key,next);
        }}/></label>;
    })}
    <DatePicker label={labels.due} value={value.due} onChange={next=>update("due",next)}/>
    <Button type="button" variant="ghost" size="sm" onClick={()=>onChange(emptyPortfolioFilters)}>{t("Limpiar filtros","Clear filters")}</Button>
  </div>;
  const trigger=<Button type="button" variant="outline" size="sm"><SlidersHorizontal/>{t("Filtros de tabla","Table filters")}</Button>;
  return <div className="grid gap-2">
    <div className="flex min-w-0 flex-wrap items-center gap-2"><Input className="max-w-xs" type="search" aria-label={t("Buscar en cartera","Search portfolio")} placeholder={t("Buscar en cartera","Search portfolio")}
      value={value.customer} onChange={event=>update("customer",event.target.value)}/>
      {mobile ? <Sheet open={open} onOpenChange={setOpen}>
        <Button type="button" variant="outline" size="sm" onClick={()=>{onOpen();setOpen(true);}}><SlidersHorizontal/>{t("Filtros de tabla","Table filters")}</Button>
        <SheetContent side="bottom" className="max-h-[85dvh] overflow-auto px-3 pb-4"><SheetHeader><SheetTitle>{t("Filtros de tabla","Table filters")}</SheetTitle></SheetHeader>{body}</SheetContent>
      </Sheet> : <Popover onOpenChange={active=>{if(active)onOpen();}}><PopoverTrigger asChild>{trigger}</PopoverTrigger>
        <PopoverContent align="start" className="max-h-[70dvh] w-[min(28rem,calc(100vw-2rem))] overflow-auto">{body}</PopoverContent>
      </Popover>}
    </div>
    {active.length>0&&<div className="flex flex-wrap items-center gap-1">
      {active.map(([key,item])=><Badge key={key} variant="secondary" asChild>
        <button type="button" aria-label={t("Quitar filtro","Remove filter")+" "+labels[key]} onClick={()=>update(key,"")}>
          {labels[key]}: {key==="state"?states[item as keyof typeof states]:item}<X/>
        </button>
      </Badge>)}
      <Button type="button" variant="ghost" size="sm" onClick={()=>onChange(emptyPortfolioFilters)}>{t("Limpiar","Clear")}</Button>
    </div>}
  </div>;
}