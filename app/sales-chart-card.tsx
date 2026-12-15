"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Download, Maximize2, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "./ui/shadcn/badge";
import { Button } from "./ui/shadcn/button";
import { Card, CardContent } from "./ui/shadcn/card";
import { Checkbox } from "./ui/shadcn/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/shadcn/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/shadcn/dropdown-menu";
import { Input } from "./ui/shadcn/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "./ui/shadcn/sheet";
import { Skeleton } from "./ui/shadcn/skeleton";
import { TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";
import { SalesDataTable as Table } from "./sales-data-table";
import { Tabs, TabsList, TabsTrigger } from "./ui/shadcn/tabs";
import { ActionTooltip } from "./ui/action-tooltip";
import { usePortalText } from "./account-menu";
import { rankAnalysis, type AnalysisPoint } from "./sales-analysis";
import { chartCsv, chartPng, chartSvg, chartWorkbook, downloadChartFile, exportChartPdf, exportChartPresentation, type ChartDataset } from "./sales-chart-export";

export type AnalysisChartType="horizontal"|"bars"|"line"|"area"|"donut";
type ChartView = {
  type:AnalysisChartType; order:"asc"|"desc"; top:number; others:boolean; legend:boolean; values:boolean;
  search:string; from:string; to:string; local:boolean; categories:string[];
};
type RenderChart=(rows:AnalysisPoint[],view:ChartView,expanded:boolean,choose:(label:string)=>void)=>ReactNode;
const defaults=(type:AnalysisChartType):ChartView=>({type,order:"desc",top:10,others:false,legend:true,values:false,search:"",from:"",to:"",local:false,categories:[]});

export function SalesChartCard({data,types,render,temporal=false,additive=true,loading=false,error,children,onSelect,storageKey,renderLabel}:{
  data:ChartDataset;types:AnalysisChartType[];render:RenderChart;temporal?:boolean;additive?:boolean;
  loading?:boolean;error?:string;children?:ReactNode;onSelect?:(label:string)=>void;storageKey?:string;
  renderLabel?:(label:string)=>ReactNode;
}) {
  const t=usePortalText();
  const [view,updateView]=useState<ChartView>(()=>defaults(types[0]));
  const [opened,setOpened]=useState(false);
  const [expanded,expand]=useState(false);
  const [collapsed,collapse]=useState(false);
  const [tab,setTab]=useState("chart");
  const [page,setPage]=useState(0);
  const [exporting,setExporting]=useState(false);
  const [showComparison,showPrevious]=useState(true);
  const chart=useRef<HTMLDivElement>(null);
  const expandedChart=useRef<HTMLDivElement>(null);
  const type=types.includes(view.type)?view.type:types[0];
  const othersLabel=t("Otros","Other");
  const canGroup=additive&&!data.rows.some(row=>row.label===othersLabel);
  useEffect(()=>{
    if(!storageKey) return;
    try {
      const saved=JSON.parse(localStorage.getItem(storageKey)??"null");
      if(saved&&types.includes(saved.type))updateView({...defaults(types[0]),type:saved.type,
        order:saved.order==="asc"?"asc":"desc",top:[0,5,10,20,50,100].includes(saved.top)?saved.top:10,
        others:saved.others===true,legend:saved.legend!==false,values:saved.values===true,local:saved.local===true,
        categories:Array.isArray(saved.categories)?saved.categories.filter((item:unknown)=>typeof item==="string").slice(0,100):[]});
    } catch { /* Local storage can be unavailable in private sessions. */ }
    // The card key changes when the authenticated scope or chart changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[storageKey]);
  function setView(changes:Partial<ChartView>) {
    const next={...view,...changes};
    updateView(next);
    setPage(0);
    if(storageKey) {
      const {type,order,top,others,legend,values,local,categories}=next;
      try {localStorage.setItem(storageKey,JSON.stringify({type,order,top,others,legend,values,local,categories}));} catch { /* Optional preference. */ }
    }
  }
  const selected=view.categories.filter(category=>data.rows.some(row=>row.label===category));
  const source=selected.length?data.rows.filter(row=>selected.includes(row.label)):data.rows;
  const candidates=temporal
    ? data.rows.filter(row=>(!view.from||row.label>=view.from)&&(!view.to||row.label<=view.to))
    : rankAnalysis(source,view.search,view.order,view.top,view.others&&canGroup?othersLabel:undefined);
  const rows:AnalysisPoint[]=showComparison?candidates:candidates.map(row=>({label:row.label,value:row.value}));
  const dataset={...data,rows,comparison:showComparison?data.comparison:undefined};
  const available=rows.some(row=>row.value!=null||row.comparison!=null);
  const tablePage=Math.min(page,Math.max(0,Math.ceil(rows.length/12)-1));
  const range=[view.from,view.to].filter(Boolean).join(" – ");
  const filters=[...new Set([...(data.filters??[]),...(range?[range]:[]),...(view.search?[view.search]:[]),...selected])];
  const canExport=available&&!loading&&!error;
  async function download(kind:"csv"|"xlsx"|"pdf"|"svg"|"png"|"pptx"|"print"|"copy") {
    if (exporting||!canExport) return;
    setExporting(true);
    const name=data.title.toLowerCase().replace(/[^\p{L}\d]+/gu,"-").replace(/^-|-$/g,"");
    const snapshot={...dataset,filters,additive};
    const generated=new Date().toLocaleString();
    const printWindow=kind==="print"?window.open("about:blank","_blank"):null;
    if(printWindow) printWindow.opener=null;
    try {
      if(kind==="print"&&!printWindow) throw new Error("Ventana bloqueada.");
      const csv=()=>chartCsv(snapshot,generated);
      if(kind==="csv") downloadChartFile(new Blob(["\uFEFF",csv()],{type:"text/csv;charset=utf-8"}),name+".csv");
      else if(kind==="xlsx") downloadChartFile(new Blob([new Uint8Array(await chartWorkbook([snapshot],generated))],
        {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),name+".xlsx");
      else if(kind==="copy") await navigator.clipboard.writeText(csv());
      else {
        const container=expandedChart.current??chart.current;
        const svg=container?chartSvg(container,snapshot,generated):undefined;
        if(kind==="svg"&&svg) downloadChartFile(svg,name+".svg");
        if(kind==="png"&&svg) downloadChartFile(await chartPng(svg),name+".png");
        if(kind==="pptx")await exportChartPresentation([snapshot],name,svg?await chartPng(svg):undefined);
        if(kind==="pdf"||kind==="print")await exportChartPdf([snapshot],name,svg?await chartPng(svg):undefined,printWindow??undefined);
      }
    } catch { printWindow?.close();toast.error(t("No se pudo exportar el gráfico.","Could not export the chart.")); }
    finally { setExporting(false); }
  }
  function choose(label:string) {
    if (!view.local||temporal) onSelect?.(label);
    else if(data.rows.some(row=>row.label===label)) setView({categories:view.categories.includes(label)?view.categories.filter(value=>value!==label):[...view.categories,label]});
  }
  function body(full:boolean) {
    if(loading) return <Skeleton className={temporal?"h-[280px] w-full md:h-[400px]":"h-52 w-full"} role="status" aria-label={t("Consultando ventas","Loading sales")}/>;
    if(error) return <p role="alert" className="m-0 text-sm text-destructive">{error}</p>;
    if(!available)return <p role="status" className="m-0 text-sm text-muted-foreground">{t("Sin datos verificados para esta selección.","No verified data for this selection.")}</p>;
    if(tab==="chart") return <div ref={full?expandedChart:chart} className="min-w-0">{render(rows,{...view,type},full,choose)}</div>;
    return <div className="grid min-w-0 gap-2">
      <Table aria-label={data.title} containerProps={{className:"max-h-[65dvh]"}}>
        <TableHeader className="sticky top-0 z-10 bg-muted"><TableRow><TableHead>{temporal?t("Período","Period"):t("Categoría","Category")}</TableHead>
          <TableHead className="text-right" aria-sort={temporal?undefined:view.order==="asc"?"ascending":"descending"}>{temporal?data.metric:
            <Button size="sm" variant="ghost" onClick={()=>setView({order:view.order==="asc"?"desc":"asc"})}>{data.metric}{view.order==="asc"?<ArrowUp/>:<ArrowDown/>}</Button>}</TableHead>
          {dataset.comparison&&<TableHead className="text-right">{dataset.comparison}</TableHead>}
        </TableRow></TableHeader>
        <TableBody>{rows.slice(tablePage*12,tablePage*12+12).map(row=><TableRow key={row.label}>
          <TableCell className="whitespace-normal">{!(view.others&&row.label===othersLabel)&&renderLabel?renderLabel(row.label):
            (onSelect||view.local)&&!(view.others&&row.label===othersLabel)
              ?<Button variant="link" className="h-auto px-0" onClick={()=>choose(row.label)}>{row.label}</Button>:row.label}</TableCell>
          <TableCell className="text-right tabular-nums">{row.value==null?"—":data.format(row.value)}</TableCell>
          {dataset.comparison&&<TableCell className="text-right tabular-nums">{row.comparison==null?"—":data.format(row.comparison)}</TableCell>}
        </TableRow>)}</TableBody>
        {additive&&rows.some(row=>row.value!=null)&&<TableFooter><TableRow>
          <TableCell>{t("Total de valores disponibles","Total of available values")}</TableCell>
          <TableCell className="text-right">{data.format(rows.reduce((sum,row)=>sum+(row.value??0),0))}</TableCell>
          {dataset.comparison&&<TableCell className="text-right">{rows.some(row=>row.comparison!=null)?data.format(rows.reduce((sum,row)=>sum+(row.comparison??0),0)):"—"}</TableCell>}
        </TableRow></TableFooter>}
      </Table>
      {rows.length>12&&<div className="flex items-center justify-end gap-2 text-xs">
        <Button variant="outline" size="sm" disabled={tablePage===0} onClick={()=>setPage(tablePage-1)}>{t("Anterior","Previous")}</Button>
        <span>{tablePage+1} / {Math.ceil(rows.length/12)}</span>
        <Button variant="outline" size="sm" disabled={(tablePage+1)*12>=rows.length} onClick={()=>setPage(tablePage+1)}>{t("Siguiente","Next")}</Button>
      </div>}
    </div>;
  }
  const chartLabels={horizontal:t("Barras horizontales","Horizontal bars"),bars:t("Barras verticales","Vertical bars"),
    line:t("Líneas","Line"),area:t("Área","Area"),donut:t("Donut","Donut")};
  return <Card className="min-w-0 gap-2 py-3 shadow-none">
    <CardContent className="grid min-w-0 gap-2 px-3">
      <div className="flex flex-wrap items-center gap-1">
        <h3 className="m-0 min-w-0 flex-1 break-words text-sm font-semibold">{data.title}</h3>
        <ActionTooltip label={t("Configurar gráfico","Configure chart")}><Button variant="ghost" size="icon" aria-label={t("Configurar gráfico","Configure chart")} onClick={()=>setOpened(true)}><Settings2/></Button></ActionTooltip>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={t("Exportar gráfico","Export chart")} disabled={!canExport||exporting}><Download/></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {(["csv","xlsx","pdf","svg","png","pptx","print","copy"] as const).map(kind=><DropdownMenuItem key={kind} disabled={(kind==="svg"||kind==="png")&&(tab!=="chart"||collapsed)}
              onSelect={()=>void download(kind)}>{kind==="print"?t("Imprimir","Print"):kind==="copy"?t("Copiar datos","Copy data"):kind.toUpperCase()}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        <ActionTooltip label={t("Ampliar gráfico","Expand chart")}><Button variant="ghost" size="icon" aria-label={t("Ampliar gráfico","Expand chart")} onClick={()=>expand(true)}><Maximize2/></Button></ActionTooltip>
        <ActionTooltip label={collapsed?t("Mostrar gráfico","Show chart"):t("Contraer gráfico","Collapse chart")}><Button variant="ghost" size="icon" aria-expanded={!collapsed}
          aria-label={collapsed?t("Mostrar gráfico","Show chart"):t("Contraer gráfico","Collapse chart")} onClick={()=>collapse(!collapsed)}>{collapsed?<ChevronRight/>:<ChevronDown/>}</Button></ActionTooltip>
      </div>
      {!collapsed&&<>
        {children}
        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={tab} onValueChange={setTab}><TabsList>
            <TabsTrigger value="chart">{t("Gráfico","Chart")}</TabsTrigger><TabsTrigger value="table">{t("Datos","Data")}</TabsTrigger>
          </TabsList></Tabs>
          {data.comparison&&<Button variant="outline" size="sm" aria-pressed={showComparison} onClick={()=>showPrevious(!showComparison)}>{data.comparison}</Button>}
          {data.period&&<span className="text-xs text-muted-foreground">{data.period}</span>}
        </div>
        {filters.length>0&&<div className="flex flex-wrap gap-1">{filters.map(filter=><Badge key={filter} variant="secondary" className="max-w-full whitespace-normal">{filter}</Badge>)}</div>}
        {selected.length>0&&<div className="flex flex-wrap items-center gap-1">
          {selected.map(label=><Button key={label} variant="secondary" size="sm" onClick={()=>setView({categories:view.categories.filter(value=>value!==label)})}>{label} ×</Button>)}
          <Button variant="ghost" size="sm" onClick={()=>setView({categories:[]})}>{t("Limpiar selección local","Clear local selection")}</Button>
        </div>}
        {body(false)}
      </>}
    </CardContent>
    <Sheet open={opened} onOpenChange={setOpened}>
      <SheetContent closeLabel={t("Cerrar","Close")} className="overflow-y-auto">
        <SheetHeader><SheetTitle>{t("Configurar gráfico","Configure chart")}</SheetTitle><SheetDescription>{data.title}</SheetDescription></SheetHeader>
        <div className="grid gap-3 px-4 pb-4">
          <label className="grid gap-1 text-sm">{t("Visualización","Visualization")}<Select value={type} onValueChange={value=>setView({type:value as AnalysisChartType})}>
            <SelectTrigger><SelectValue/></SelectTrigger><SelectContent>{types.map(item=><SelectItem key={item} value={item}>{chartLabels[item]}</SelectItem>)}</SelectContent>
          </Select></label>
          {!temporal&&<>
            <label className="grid gap-1 text-sm">{t("Filtro del gráfico","Chart filter")}<Input value={view.search} onChange={event=>setView({search:event.target.value})}/></label>
            <label className="grid gap-1 text-sm">{t("Orden de valores","Value order")}<Select value={view.order} onValueChange={value=>setView({order:value as ChartView["order"]})}>
              <SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="desc">{t("Mayor a menor","High to low")}</SelectItem><SelectItem value="asc">{t("Menor a mayor","Low to high")}</SelectItem></SelectContent>
            </Select></label>
            <label className="grid gap-1 text-sm">{t("Resultados del conjunto disponible","Results in the available dataset")}<Select value={String(view.top)} onValueChange={value=>setView({top:Number(value)})}>
              <SelectTrigger><SelectValue/></SelectTrigger><SelectContent>{[5,10,20,50,100,0].map(count=><SelectItem key={count} value={String(count)}>{count||t("Todos los cargados","All loaded")}</SelectItem>)}</SelectContent>
            </Select></label>
            {canGroup&&<label className="flex items-center gap-2 text-sm"><Checkbox checked={view.others} onCheckedChange={value=>setView({others:value===true})}/>{t("Agrupar el resto en Otros","Group remaining as Other")}</label>}
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={view.local} onCheckedChange={value=>setView({local:value===true,categories:[]})}/>
              {t("Mantener la selección en este gráfico","Keep selection in this chart")}</label>
            {view.local&&<div className="grid max-h-36 gap-1 overflow-auto">
              {data.rows.filter(row=>row.label.toLocaleLowerCase().includes(view.search.trim().toLocaleLowerCase())).map(row=><label key={row.label} className="flex items-center gap-2 text-xs">
                <Checkbox checked={selected.includes(row.label)} onCheckedChange={()=>choose(row.label)}/>{row.label}</label>)}
            </div>}
          </>}
          {temporal&&data.rows.length>1&&(["from","to"] as const).map(endpoint=><label key={endpoint} className="grid gap-1 text-sm">
            {endpoint==="from"?t("Zoom desde","Zoom from"):t("Zoom hasta","Zoom to")}
            <Select value={view[endpoint]||"all"} onValueChange={value=>setView({[endpoint]:value==="all"?"":value})}>
              <SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="all">{t("Sin límite","No limit")}</SelectItem>
                {data.rows.filter(row=>endpoint==="from"?(!view.to||row.label<=view.to):(!view.from||row.label>=view.from))
                  .map(row=><SelectItem key={row.label} value={row.label}>{row.label}</SelectItem>)}</SelectContent>
            </Select>
          </label>)}
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={view.legend} onCheckedChange={value=>setView({legend:value===true})}/>{t("Mostrar leyenda","Show legend")}</label>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={view.values} onCheckedChange={value=>setView({values:value===true})}/>{t("Mostrar etiquetas de valores","Show value labels")}</label>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={()=>{setView(defaults(types[0]));showPrevious(true);}}>{t("Restablecer","Reset")}</Button>
            <Button onClick={()=>setOpened(false)}>{t("Listo","Done")}</Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
    <Dialog open={expanded} onOpenChange={expand}>
      <DialogContent closeLabel={t("Cerrar","Close")} className="max-h-[92dvh] overflow-y-auto sm:max-w-[92vw]">
        <DialogHeader><DialogTitle>{data.title}</DialogTitle><DialogDescription>{data.period??data.metric}</DialogDescription></DialogHeader>
        {body(true)}
      </DialogContent>
    </Dialog>
  </Card>;
}
