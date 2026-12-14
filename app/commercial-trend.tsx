"use client";

import { useEffect, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { usePortalText } from "./account-menu";
import { supabase } from "./client";
import { accumulateCommercialPeriods } from "./commercial-trend-data.mjs";
import { DatePicker } from "./ui/date-picker";
import { Card, CardContent, CardTitle } from "./ui/shadcn/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "./ui/shadcn/chart";
import { Skeleton } from "./ui/shadcn/skeleton";
import { Tabs, TabsList, TabsTrigger } from "./ui/shadcn/tabs";

export function CommercialTrend({ company, day, filters, revision }: {
  company: string; day: string; filters: Record<string,string | number | null>; revision?: string | null;
}) {
  const t = usePortalText();
  const [mode,setMode] = useState<"daily"|"monthly">("daily");
  const [end,setEnd] = useState(day);
  const [result,setResult] = useState<{ key:string; rows:{ period:string;cents:number|string|null;invoices:number }[]; failed:boolean }>();
  const start = mode === "daily" ? end.slice(0,7)+"-01" : end.slice(0,4)+"-01-01";
  const key = JSON.stringify([company,start,end,mode,filters,revision]);
  useEffect(() => {
    if (!supabase) return;
    const controller = new AbortController();
    void supabase.rpc("eva_sales_trend", { c:company,first_day:start,last_day:end,filters,daily:mode==="daily" })
      .abortSignal(controller.signal).then(({data,error}) => {
        if (!controller.signal.aborted) setResult({ key,rows:data ?? [],failed:Boolean(error) });
      });
    return () => controller.abort();
  },[company,start,end,mode,filters,key]);
  const current = result?.key === key ? result : undefined;
  const measured = (current?.rows ?? []).flatMap((row) => {
    const cents = row.cents == null || String(row.cents).trim() === "" ? NaN : Number(row.cents);
    return Number.isFinite(cents) ? [{ ...row,cents }] : [];
  });
  const series = accumulateCommercialPeriods(measured,false);
  const last = series.at(-1);
  const locale = t("es-US","en-US");
  const currency = new Intl.NumberFormat(locale,{style:"currency",currency:"USD"});
  const shortCurrency = new Intl.NumberFormat(locale,{style:"currency",currency:"USD",notation:"compact",maximumFractionDigits:1});
  const date = new Intl.DateTimeFormat(locale,{timeZone:"UTC",...(mode==="daily"?{day:"numeric",month:"short"}:{month:"short"})});
  const formatDate = (value: string) => date.format(new Date(value+"T00:00Z"));
  const controls = <>
    <CartesianGrid vertical={false} />
    <XAxis dataKey="period" tickFormatter={formatDate} tickLine={false} axisLine={false} minTickGap={18} />
    <YAxis tickFormatter={(value:number)=>shortCurrency.format(value/100)} tickLine={false} axisLine={false} width={60} />
    <ChartTooltip content={<ChartTooltipContent labelFormatter={(_,payload)=>{
      const period = payload[0]?.payload?.period;
      return typeof period==="string" ? formatDate(period) : null;
    }}
      formatter={(value)=><span className="tabular-nums">{currency.format(Number(value)/100)}</span>} />} />
  </>;

  return <Card className="min-w-0 gap-2 border-border py-3 shadow-none">
    <CardContent className="grid min-w-0 gap-2 px-3 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-sm">{t("Evolución comercial","Sales trend")}</CardTitle>
        <DatePicker label={t("Fecha final del gráfico","Chart end date")} value={end} min="2025-01-01" max={day} onChange={setEnd} />
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <Tabs value={mode} onValueChange={(value)=>{ if (value==="daily" || value==="monthly") setMode(value); }}>
          <TabsList aria-label={t("Agrupar ventas por","Group sales by")} className="h-11 gap-2 border-0 bg-transparent p-0">
            <TabsTrigger value="daily" className="h-8 min-h-8! border-0 px-2.5 text-[13px] shadow-none! after:inset-x-0 after:-inset-y-1.5 data-[state=active]:bg-muted">{t("Diaria","Daily")}</TabsTrigger>
            <TabsTrigger value="monthly" className="h-8 min-h-8! border-0 px-2.5 text-[13px] shadow-none! after:inset-x-0 after:-inset-y-1.5 data-[state=active]:bg-muted">{t("Mensual","Monthly")}</TabsTrigger>
          </TabsList>
        </Tabs>
        {last && <p className="m-0 text-sm tabular-nums"><strong>{currency.format(last.value/100)}</strong> <span className="text-xs text-muted-foreground">· {formatDate(last.period)}</span></p>}
      </div>
      {!current ? <Skeleton role="status" aria-label={t("Consultando ventas","Loading sales")} className="h-52 w-full" />
        : current.failed ? <p role="status" className="text-sm text-muted-foreground">{t("Ventas no disponibles para este período.","Sales are unavailable for this period.")}</p>
        : !last ? <p role="status" className="text-sm text-muted-foreground">{t("Sin ventas disponibles para mostrar.","No sales available to display.")}</p>
        : <ChartContainer className="h-[216px] w-full min-w-0 sm:h-60" config={{value:{label:t("Ventas","Sales"),color:"var(--chart-1)"}}}>
          {mode==="daily" && series.length>1 ? <AreaChart data={series} accessibilityLayer margin={{top:8,right:12,bottom:0,left:0}}>
            {controls}
            <Area dataKey="value" type="linear" stroke="var(--color-value)" fill="var(--color-value)" fillOpacity={.14} strokeWidth={2} isAnimationActive={false} />
          </AreaChart> : <BarChart data={series} accessibilityLayer margin={{top:8,right:12,bottom:0,left:0}}>
            {controls}
            <Bar dataKey="value" fill="var(--color-value)" maxBarSize={38} radius={[4,4,0,0]} isAnimationActive={false} />
          </BarChart>}
        </ChartContainer>}
    </CardContent>
  </Card>;
}
