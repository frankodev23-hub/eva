"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, XAxis, YAxis } from "recharts";
import { usePortalText } from "./account-menu";
import { supabase } from "./client";
import { DateRangePicker } from "./ui/date-picker";
import { Button } from "./ui/shadcn/button";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "./ui/shadcn/chart";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { SalesChartCard, type AnalysisChartType } from "./sales-chart-card";
import { comparisonRange, difference, drillPeriod, trendSeries, trendWindow, type AnalysisPoint, type ComparisonMode, type ComparisonRange, type Interval, type TrendRow } from "./sales-analysis";
import { useComparisonOptions } from "./sales-period-comparison";
import type { ChartDataset } from "./sales-chart-export";

const currency = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const shortMoney = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",notation:"compact",maximumFractionDigits:1});
const cents = (value:number)=>currency.format(value/100);
const count = (value:number)=>value.toLocaleString();
const segments=["var(--finance-current)","var(--finance-open)","var(--finance-customer)","var(--finance-invoice)",
  "var(--finance-payment)","var(--finance-promise)","var(--finance-credit)","var(--finance-orange)"];
function segmentColor(label:string) {
  let hash=0;
  for(const character of label)hash=(Math.imul(hash,31)+character.codePointAt(0)!)>>>0;
  return segments[hash%segments.length];
}
type Format = (value:number)=>string;
type Filters = Record<string,string|number|null>;

function AnalysisVisual({rows,type,legend,values,expanded,temporal,format,metric,comparison,color,onSelect}:{
  rows:AnalysisPoint[];type:AnalysisChartType;legend:boolean;values:boolean;expanded:boolean;temporal?:boolean;
  format:Format;metric:string;comparison?:string;color:string;onSelect?:(label:string)=>void;
}) {
  const gradient=useId().replaceAll(":","");
  const hasComparison=!!comparison&&rows.some(row=>row.comparison!=null);
  const config={value:{label:metric,color},comparison:{label:comparison??"",color:"var(--finance-open)"}};
  const formatAxis=(value:number)=>format===cents?shortMoney.format(value/100):format(value);
  const valueLabel=values?{formatter:(value:unknown)=>value==null?"":formatAxis(Number(value))}:false;
  const tooltip=<ChartTooltip content={hasComparison?({active,payload})=>{
    const point=payload?.[0]?.payload as AnalysisPoint|undefined;
    if(!active||!point)return null;
    const delta=difference(point.value,point.comparison??null);
    return <div className="grid gap-1 rounded-lg border border-border bg-background px-3 py-2 text-xs shadow-md">
      <strong>{point.label}</strong>
      <span>{metric}: {point.value==null?"—":format(point.value)}</span>
      <span>{point.comparisonLabel??comparison}: {point.comparison==null?"—":format(point.comparison)}</span>
      <span>Δ {delta.absolute==null?"—":format(delta.absolute)} · {delta.percent==null?"—":delta.percent.toFixed(1)+"%"}</span>
    </div>;
  }:<ChartTooltipContent formatter={value=>format(Number(value))}/>}/>;
  const chartLegend=legend?<ChartLegend content={<ChartLegendContent/>}/>:null;
  const tick={fill:"var(--chrome-muted)"};
  const x=<XAxis dataKey="label" minTickGap={18} tickMargin={7} tick={tick}/>;
  const y=<YAxis width={66} tickFormatter={formatAxis} tick={tick}/>;
  const grid=<CartesianGrid vertical={false}/>;
  const margin={right:14,top:values?22:10,left:0};
  const size=expanded?"h-[65dvh]":temporal?"h-[280px] md:h-[410px]":"h-52";
  let visual;
  if(type==="line"){
    visual=<LineChart accessibilityLayer data={rows} margin={margin}>{grid}{x}{y}{tooltip}{chartLegend}
      <Line dataKey="value" name={metric} type="linear" stroke="var(--color-value)" strokeWidth={2} dot={rows.length<40} label={valueLabel} isAnimationActive={false}/>
      {hasComparison&&<Line dataKey="comparison" name={comparison} type="linear" stroke="var(--color-comparison)" strokeWidth={2} strokeDasharray="4 3" dot={false} label={valueLabel} isAnimationActive={false}/>}
    </LineChart>;
  } else if(type==="area"){
    visual=<AreaChart accessibilityLayer data={rows} margin={margin}>
      <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" stopColor="var(--color-value)" stopOpacity={0.35}/><stop offset="100%" stopColor="var(--color-value)" stopOpacity={0.04}/>
      </linearGradient></defs>
      {grid}{x}{y}{tooltip}{chartLegend}
      <Area dataKey="value" name={metric} type="linear" stroke="var(--color-value)" fill={`url(#${gradient})`} strokeWidth={2} dot={rows.length<40} label={valueLabel} isAnimationActive={false}/>
      {hasComparison&&<Area dataKey="comparison" name={comparison} type="linear" stroke="var(--color-comparison)" fill="var(--color-comparison)" fillOpacity={0.1} strokeDasharray="4 3" label={valueLabel} isAnimationActive={false}/>}
    </AreaChart>;
  } else if(type==="donut"){
    visual=<PieChart accessibilityLayer>{tooltip}{chartLegend}
      <Pie data={rows.filter(row=>row.value!=null)} dataKey="value" nameKey="label" innerRadius="49%" outerRadius="78%" label={values?entry=>formatAxis(Number(entry.value)):false} isAnimationActive={false}
        onClick={entry=>onSelect?.(String(entry.name))}>
        {rows.filter(row=>row.value!=null).map(row=><Cell key={row.label} fill={segmentColor(row.label)}/>)}
      </Pie>
    </PieChart>;
  } else {
    const horizontal=type==="horizontal";
    visual=<BarChart accessibilityLayer layout={horizontal?"vertical":"horizontal"} data={rows} margin={margin}>
      <CartesianGrid horizontal={!horizontal} vertical={horizontal}/>
      {horizontal?<><YAxis type="category" dataKey="label" width={95} tick={tick} tickFormatter={label=>label.length>15?label.slice(0,14)+"…":label}/><XAxis type="number" tickFormatter={formatAxis} tick={tick}/></>:<>{x}{y}</>}
      {tooltip}{chartLegend}
      <Bar dataKey="value" name={metric} fill="var(--color-value)" maxBarSize={34} label={valueLabel} isAnimationActive={false}
        onClick={(_,index)=>{const row=rows[index];if(row)onSelect?.(row.label);}}>
        {rows.map(row=><Cell key={row.label} fill={row.value!=null&&row.value<0?"var(--finance-overdue)":color}/>)}
      </Bar>
      {hasComparison&&<Bar dataKey="comparison" name={comparison} fill="var(--color-comparison)" maxBarSize={34} label={valueLabel} isAnimationActive={false}/>}
    </BarChart>;
  }
  return <ChartContainer className={`aspect-auto w-full ${size}`} config={config}>{visual}</ChartContainer>;
}

export function SalesBarChart({title,rows,onSelect,format=cents,color="var(--chart-1)",additive=true,period,filters,storageKey,renderLabel}:{
  title:string;rows:AnalysisPoint[];onSelect?:(label:string)=>void;format?:Format;color?:string;additive?:boolean;
  period?:string;filters?:string[];storageKey?:string;
  renderLabel?:(label:string)=>ReactNode;
}) {
  const t=usePortalText();
  const metric=format===cents?t("Importe","Amount"):t("Valor","Value");
  const types:AnalysisChartType[]=additive&&rows.every(row=>row.value==null||row.value>=0)?["horizontal","bars","donut"]:["horizontal","bars"];
  const select=(label:string)=>{if(rows.some(row=>row.label===label))onSelect?.(label);};
  return <SalesChartCard data={{title,rows,format,metric,period,filters,scale:format===cents?100:1}} types={types} storageKey={storageKey} additive={additive} onSelect={onSelect?select:undefined} renderLabel={renderLabel}
    render={(slice,view,expanded,choose)=><>
      <AnalysisVisual rows={slice} type={view.type} legend={view.legend} values={view.values} expanded={expanded} format={format} metric={metric} color={color}
        onSelect={onSelect||view.local?choose:undefined}/>
      {(onSelect||view.local)&&<ul className="m-0 max-h-36 list-none divide-y divide-border overflow-auto p-0">
        {slice.filter(row=>rows.some(original=>original.label===row.label)).map(row=><li key={row.label}><Button type="button" variant="ghost" size="sm" className="w-full justify-between gap-2" onClick={()=>choose(row.label)}
          aria-label={t("Filtrar por","Filter by")+" "+row.label}><span className="truncate">{row.label}</span><span className="tabular-nums">{row.value==null?"—":format(row.value)}</span></Button></li>)}
      </ul>}
    </>}/>;
}

export function GeneralSalesTrend({company,from,to,filters,previous,current,provisional,revision,storageKey,onOpenDocuments,onDataset,dashboardReference,dashboardReferencePartial,selectedDay}:{
  company:string;from:string;to:string;filters:Filters;previous?:number;current:number;provisional:boolean;revision?:string|null;storageKey?:string;
  onOpenDocuments?:(date:string)=>void;
  onDataset?:(dataset:ChartDataset|undefined)=>void;
  dashboardReference?:ComparisonRange;dashboardReferencePartial?:boolean;
  selectedDay?:string;
}) {
  const t=usePortalText();
  const [mode,setMode]=useState<Interval>("monthly");
  const [metric,setMetric]=useState<"cents"|"invoices">("cents");
  const [comparison,setComparison]=useState<ComparisonMode|"dashboard">("dashboard");
  const [custom,setCustom]=useState<{start:string;end:string}>();
  const [range,setRange]=useState<{from:string;to:string}>();
  const [trail,setTrail]=useState<{mode:Interval;range:typeof range;label:string}[]>([]);
  const [result,setResult]=useState<{key:string;data:TrendRow[];prior:TrendRow[];failed:boolean}>();
  const cache=useRef(new Map<string,NonNullable<typeof result>>());
  const today=new Intl.DateTimeFormat("sv-SE",{dateStyle:"short",timeZone:"America/New_York"}).format(new Date());
  const useDashboard=comparison==="dashboard"&&!!dashboardReference&&!range;
  const grain=selectedDay?"daily":mode;
  const baseScope=trendWindow(grain,range?.from??from,range?.to??to,today);
  const scope=selectedDay?{start:selectedDay,end:selectedDay,daily:true,eligible:selectedDay<=today}:
    useDashboard?{...baseScope,start:from,end:to,eligible:from<=to&&(Date.parse(to)-Date.parse(from))/86400000<=366}:baseScope;
  const {start,end,daily,eligible}=scope;
  const prior=comparison==="dashboard"?dashboardReference:comparisonRange(comparison,start,end,custom);
  const priorValid=!!prior&&prior.start<=prior.end&&prior.end<=today&&(Date.parse(prior.end)-Date.parse(prior.start))/86400000<=366;
  const priorStart=priorValid?prior.start:"";
  const priorEnd=priorValid?prior.end:"";
  const key=JSON.stringify([company,start,end,filters,revision,daily,priorStart,priorEnd]);
  useEffect(()=>{
    if(!supabase||!eligible||result?.key===key)return;
    const cached=cache.current.get(key);
    if(cached){setResult(cached);return;}
    const client=supabase;
    const controller=new AbortController();
    const query=(first_day:string,last_day:string)=>client.rpc("eva_sales_trend",{c:company,first_day,last_day,filters,daily}).abortSignal(controller.signal);
    void Promise.all([query(start,end),priorStart?query(priorStart,priorEnd):null]).then(([now,before])=>{
      if(controller.signal.aborted)return;
      const next={key,data:now.data??[],prior:before?.data??[],failed:Boolean(now.error||before?.error)};
      if(!next.failed) {
        if(cache.current.size>=8) cache.current.delete(cache.current.keys().next().value!);
        cache.current.set(key,next);
      }
      setResult(next);
    }).catch(()=>{if(!controller.signal.aborted)setResult({key,data:[],prior:[],failed:true});});
    return ()=>controller.abort();
  },[company,start,end,filters,key,eligible,daily,priorStart,priorEnd,result?.key]);

  const loaded=result?.key===key?result:undefined;
  const base=eligible?trendSeries(loaded?.data??[],grain,start,end,metric):[];
  const reference=priorValid?trendSeries(loaded?.prior??[],grain,priorStart,priorEnd,metric):[];
  const aligned=reference.length===base.length&&reference.length>0;
  const data=aligned?base.map((row,index)=>({...row,comparison:reference[index].value,comparisonLabel:reference[index].label})):base;
  const title=t("Evolución de facturación","Invoiced sales trend");
  const label=metric==="cents"?t("Facturación","Invoiced amount"):t("Facturas","Invoices");
  const format=metric==="cents"?cents:count;
  const comparisonLabel=aligned?`${priorStart} – ${priorEnd}`:undefined;
  const dateFilter=Object.entries(filters).filter(([,value])=>value!==null&&value!=="").map(([k,value])=>`${k}: ${value}`);
  if(priorValid)dateFilter.push(`${t("Período de comparación","Comparison period")}: ${priorStart} – ${priorEnd}`);
  useEffect(()=>{
    if(!onDataset)return;
    onDataset(loaded&&!loaded.failed&&data.some(row=>row.value!=null)?{
      title,period:`${start} – ${end}`,filters:dateFilter,metric:label,comparison:comparisonLabel,
      rows:data,format,scale:metric==="cents"?100:1,
    }:undefined);
    // The result is keyed by the effective request. Rebuilding rows at render does not change it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[onDataset,loaded,key,grain,metric,title,label,comparisonLabel]);
  const totalOf=(rows:AnalysisPoint[])=>rows.some(row=>row.value!=null)?rows.reduce((sum,row)=>sum+(row.value??0),0):null;
  const actual=totalOf(base), before=totalOf(reference);
  const delta=difference(actual,before);
  const options:[Interval,string][]=[["daily",t("Diaria","Daily")],["weekly",t("Semanal","Weekly")],["monthly",t("Mensual","Monthly")],
    ["quarterly",t("Trimestral","Quarterly")],["semiannual",t("Semestral","Semiannual")],["annual",t("Anual","Annual")]];
  const comparisonOptions=useComparisonOptions();
  function openBucket(label:string) {
    const next=drillPeriod(mode,label);
    if(next){
      setTrail(previous=>[...previous,{mode,range,label}]);
      setRange({from:next.start,to:next.end});
      setMode(next.mode);
    } else if ((mode==="daily"||mode==="monthly")&&/^\d{4}-\d{2}-\d{2}$/.test(label)) onOpenDocuments?.(label);
  }
  return <div className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
    <SalesChartCard data={{title,period:`${start} – ${end}`,filters:dateFilter,metric:label,comparison:comparisonLabel,rows:data,format,scale:metric==="cents"?100:1}}
      types={["line","area","bars"]} storageKey={storageKey} temporal onSelect={openBucket} loading={eligible&&!loaded}
      error={!eligible?t("Selecciona un intervalo de hasta 367 días.","Choose a range of up to 367 days."):loaded?.failed?t("No se pudo consultar la evolución.","Could not load the sales trend."):undefined}
      render={(rows,view,expanded)=><AnalysisVisual rows={rows} type={view.type} legend={view.legend} values={view.values} expanded={expanded} temporal format={format} metric={label} comparison={comparisonLabel} color="var(--finance-current)" onSelect={openBucket}/>}>
      {trail.length>0&&<nav aria-label={t("Niveles de fecha","Date levels")} className="flex flex-wrap items-center gap-1 text-xs">
        {trail.map((step,index)=><Button key={step.label+index} variant="link" size="sm" onClick={()=>{
          setMode(step.mode);setRange(step.range);setTrail(trail.slice(0,index));
        }}>{options.find(([value])=>value===step.mode)?.[1]}</Button>)}
        <span aria-current="page">{options.find(([value])=>value===mode)?.[1]}</span>
      </nav>}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Select value={mode} onValueChange={value=>{setMode(value as Interval);setTrail([]);}}>
          <SelectTrigger aria-label={t("Granularidad","Granularity")}><SelectValue/></SelectTrigger>
          <SelectContent>{options.map(([value,name])=><SelectItem key={value} value={value}>{name}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={metric} onValueChange={value=>setMetric(value as "cents"|"invoices")}>
          <SelectTrigger aria-label={t("Indicador","Metric")}><SelectValue/></SelectTrigger>
          <SelectContent><SelectItem value="cents">{t("Importe facturado","Invoiced amount")}</SelectItem><SelectItem value="invoices">{t("Cantidad de facturas","Invoice count")}</SelectItem></SelectContent>
        </Select>
        <Select value={comparison} onValueChange={value=>setComparison(value as typeof comparison)}>
          <SelectTrigger aria-label={t("Comparar períodos","Compare periods")}><SelectValue/></SelectTrigger>
          <SelectContent><SelectItem value="dashboard">{t("Comparación del panel","Dashboard comparison")}</SelectItem>
            {comparisonOptions.map(([value,name])=><SelectItem key={value} value={value}>{name}</SelectItem>)}</SelectContent>
        </Select>
        <DateRangePicker from={range?.from??from} to={range?.to??to} max={today} onApply={(from,to)=>{setRange(from&&to?{from,to}:undefined);setMode("daily");}}/>
        {range&&<Button variant="ghost" size="sm" onClick={()=>setRange(undefined)}>{t("Usar período general","Use dashboard period")}</Button>}
        {comparison==="custom"&&<DateRangePicker from={custom?.start??""} to={custom?.end??""} max={today}
          onApply={(start,end)=>setCustom(start&&end?{start,end}:undefined)}/>}
      </div>
      <p className="m-0 text-xs text-muted-foreground">{t("Los intervalos sin datos quedan en blanco.","Intervals without data are left blank.")} {provisional&&t("Período parcial.","Partial period.")}</p>
      {priorValid&&loaded&&!loaded.failed&&<p className="m-0 text-xs text-muted-foreground">
        {`${priorStart} – ${priorEnd}`} · {before==null?"—":format(before)} · {comparison==="dashboard"&&dashboardReferencePartial?`${t("Cobertura parcial o pendiente","Partial or pending coverage")} · `:""}{t("Diferencia de valores disponibles","Difference of available values")} {delta.absolute==null?"—":format(delta.absolute)}
        {delta.percent!=null&&` (${delta.percent.toFixed(1)}%)`}
        {!aligned&&` · ${t("Intervalos de distinta duración, sin superposición.","Different interval lengths, no overlay.")}`}
      </p>}
    </SalesChartCard>
    {previous!==undefined&&!provisional&&dashboardReference&&<SalesBarChart title={t("Comparativa de períodos","Period comparison")}
      period={`${from} – ${to} / ${dashboardReference.start} – ${dashboardReference.end}`}
      rows={[{label:t("Actual","Current"),value:current},{label:t("Anterior","Previous"),value:previous}]} color="var(--finance-open)" additive={false}/>}
  </div>;
}
