"use client";

import { ArrowLeftRight } from "lucide-react";
import { usePortalText } from "./account-menu";
import { DateRangePicker } from "./ui/date-picker";
import { Button } from "./ui/shadcn/button";
import { Card, CardContent } from "./ui/shadcn/card";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/shadcn/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { difference, intervalDays, type ComparisonMode, type ComparisonRange } from "./sales-analysis";

export function useComparisonOptions():[ComparisonMode,string][] {
  const t=usePortalText();
  return [
    ["none",t("Sin comparación","No comparison")],["previous",t("Período anterior de igual duración","Previous period of equal length")],
    ["last-month",t("Mismo período del mes anterior","Same period last month")],
    ["last-year",t("Mismo período del año anterior","Same period last year")],
    ["full-month",t("Mes anterior completo","Full previous month")],
    ["full-year",t("Año anterior completo","Full previous year")],
    ["custom",t("Período personalizado","Custom period")],
  ];
}

export function SalesPeriodComparison({mode,onMode,custom,onCustom,current,reference,currentAmount,referenceAmount,today,pending,referenceState,format}:{
  mode:ComparisonMode;onMode:(mode:ComparisonMode)=>void;custom?:ComparisonRange;onCustom:(value:ComparisonRange)=>void;
  current:ComparisonRange;reference?:ComparisonRange;currentAmount:number|null;referenceAmount:number|null;today:string;
  pending:boolean;referenceState?:"loading"|"error"|"incomplete"|"ready";format:(value:number)=>string;
}) {
  const t=usePortalText(),options=useComparisonOptions();
  const modeLabel=options.find(([value])=>value===mode)?.[1];
  const delta=difference(currentAmount,referenceAmount);
  const tone=delta.absolute==null||delta.absolute===0?"text-muted-foreground":delta.absolute>0?"text-emerald-700 dark:text-emerald-400":"text-red-700 dark:text-red-400";
  const amount=(value:number|null)=>value==null?"—":format(value);
  const days=(range:ComparisonRange)=>`${intervalDays(range)} ${t("días","days")}`;
  return <div className="grid min-w-0 gap-2">
    <Popover>
      <PopoverTrigger asChild><Button type="button" variant="outline" size="sm" className="w-fit"><ArrowLeftRight/>{t("Comparar períodos","Compare periods")}</Button></PopoverTrigger>
      <PopoverContent align="start" className="grid w-[min(22rem,calc(100vw-2rem))] gap-3">
        <Select value={mode} onValueChange={value=>onMode(value as ComparisonMode)}>
          <SelectTrigger aria-label={t("Tipo de comparación","Comparison type")}><SelectValue/></SelectTrigger>
          <SelectContent>{options.map(([value,label])=><SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
        </Select>
        {mode==="custom"&&<DateRangePicker from={custom?.start??""} to={custom?.end??""} min="2025-01-01" max={today} clearable={false}
          onApply={(start,end)=>onCustom({start,end})}/>}
      </PopoverContent>
    </Popover>
    {mode!=="none"&&<Card className="gap-1 py-3 shadow-none"><CardContent className="grid gap-2 px-3">
      <h3 className="m-0 text-sm font-semibold">{modeLabel}</h3>
      <dl className="m-0 grid gap-2 sm:grid-cols-3">
        <div><dt className="text-xs text-muted-foreground">{t("Período actual","Current period")}</dt>
          <dd className="m-0 text-xs">{current.start} – {current.end} · {days(current)} · {pending?t("Parcial","Partial"):t("Completo","Complete")}</dd>
          <dd className="m-0 font-semibold tabular-nums">{amount(currentAmount)}</dd>
        </div>
        <div><dt className="text-xs text-muted-foreground">{t("Período de comparación","Comparison period")}</dt>
          <dd className="m-0 text-xs">{reference?`${reference.start} – ${reference.end} · ${days(reference)}`:t("Selecciona las fechas","Select dates")}
            {referenceState==="ready"&&` · ${t("Completo","Complete")}`}</dd>
          <dd className="m-0 font-semibold tabular-nums">{amount(referenceAmount)}</dd>
        </div>
        <div><dt className="text-xs text-muted-foreground">{t("Variación monetaria y porcentual","Amount and percent change")}</dt>
          <dd className={`m-0 font-semibold tabular-nums ${tone}`}>{amount(delta.absolute)} · {delta.percent==null?"—":`${new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(delta.percent)}%`}</dd>
        </div>
      </dl>
      {referenceState==="loading"&&<p role="status" className="m-0 text-xs text-muted-foreground">{t("Consultando el período de comparación…","Loading comparison period…")}</p>}
      {referenceState==="error"&&<p role="alert" className="m-0 text-xs text-destructive">{t("No se pudo consultar el período de comparación.","Could not load the comparison period.")}</p>}
      {referenceState==="incomplete"&&<p role="status" className="m-0 text-xs text-muted-foreground">{t("Cobertura parcial o fechas sin un total verificable.","Partial coverage or dates without a verified total.")}</p>}
      {reference&&intervalDays(reference)!==intervalDays(current)&&<p className="m-0 text-xs text-muted-foreground">{t("Los períodos tienen distinta duración.","The periods have different lengths.")}</p>}
    </CardContent></Card>}
  </div>;
}
