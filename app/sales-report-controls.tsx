"use client";

import { useEffect, useState } from "react";
import { Bookmark, Download } from "lucide-react";
import { toast } from "sonner";
import { usePortalText } from "./account-menu";
import { Button } from "./ui/shadcn/button";
import { Checkbox } from "./ui/shadcn/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/shadcn/dialog";
import { Input } from "./ui/shadcn/input";
import { Separator } from "./ui/shadcn/separator";
import { chartWorkbook, downloadChartFile, exportChartPdf, exportChartPresentation, type ChartDataset } from "./sales-chart-export";

export type SalesView = {from:string;to:string;seller:string;location:string;route:string;customer:string;payment:string;query:string;minimum:string;maximum:string};
type Saved={id:string;name:string;filters:SalesView;charts:Record<string,string>};
const storedCharts=["trend","seller","location","route","customer","product-amount","product-quantity","product-margin","layout-segments"];

export function SalesReportControls({storageKey,filters,onRestore,datasets,documentCsv,documentCsvDisabled}:{
  storageKey?:string;filters:SalesView;onRestore:(view:SalesView)=>void;datasets:ChartDataset[];
  documentCsv?:()=>void;documentCsvDisabled?:boolean;
}) {
  const t=usePortalText();
  const [shown,setShown]=useState<"views"|"export">();
  const [views,setViews]=useState<Saved[]>([]);
  const [name,setName]=useState("");
  const [selected,setSelected]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    if(!storageKey)return;
    try {
      const value:unknown=JSON.parse(localStorage.getItem(storageKey)??"[]");
      if(Array.isArray(value))setViews(value.filter(item=>item&&typeof item.id==="string"&&typeof item.name==="string"&&item.filters&&item.charts));
    } catch { /* Unavailable storage is handled on save. */ }
  },[storageKey]);
  function persist(next:Saved[]) {
    if(!storageKey)return;
    try {localStorage.setItem(storageKey,JSON.stringify(next));setViews(next);}
    catch { toast.error(t("No se pudieron guardar las vistas en este dispositivo.","Could not save views on this device.")); }
  }
  function save() {
    if(!storageKey||!name.trim())return;
    const charts:Record<string,string>={};
    for(const suffix of storedCharts) {
      const value=localStorage.getItem(storageKey+":"+suffix);
      if(value!=null)charts[suffix]=value;
    }
    const replacement=views.find(view=>view.name===name.trim());
    persist([...views.filter(view=>view.id!==replacement?.id),{id:replacement?.id??crypto.randomUUID(),name:name.trim(),filters,charts}]);
    setName("");
  }
  function restore(view:Saved) {
    if(!storageKey)return;
    for(const suffix of storedCharts){
      if(typeof view.charts[suffix]==="string")localStorage.setItem(storageKey+":"+suffix,view.charts[suffix]);
      else localStorage.removeItem(storageKey+":"+suffix);
    }
    onRestore(view.filters);
    setShown(undefined);
  }
  async function download(kind:"pdf"|"xlsx"|"pptx") {
    const chosen=datasets.filter(data=>selected.includes(data.title));
    if(!chosen.length||busy)return;
    setBusy(true);
    try {
      if(kind==="pdf")await exportChartPdf(chosen,"EVA-ventas-general");
      else if(kind==="pptx")await exportChartPresentation(chosen,"EVA-ventas-general");
      else downloadChartFile(new Blob([new Uint8Array(await chartWorkbook(chosen,new Date().toLocaleString()))],
        {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),"EVA-ventas-general.xlsx");
    } catch {toast.error(t("No se pudo exportar el reporte.","Could not export the report."));}
    finally {setBusy(false);}
  }
  return <div className="flex flex-wrap gap-2">
    {storageKey&&<Button variant="outline" size="sm" onClick={()=>setShown("views")}><Bookmark/>{t("Vistas guardadas","Saved views")}</Button>}
    <Button variant="outline" size="sm" disabled={!datasets.length&&(!documentCsv||documentCsvDisabled)} onClick={()=>{setSelected(datasets.map(item=>item.title));setShown("export");}}>
      <Download/>{t("Exportar reporte","Export report")}</Button>
    <Dialog open={!!shown} onOpenChange={open=>{if(!open&&!busy)setShown(undefined);}}>
      <DialogContent closeLabel={t("Cerrar","Close")} className="max-h-[85dvh] overflow-auto">
        <DialogHeader><DialogTitle>{shown==="views"?t("Vistas guardadas","Saved views"):t("Exportar reporte","Export report")}</DialogTitle>
          <DialogDescription>{shown==="views"?t("Las vistas se guardan para esta cuenta en este dispositivo.","Views are saved for this account on this device."):
            t("Selecciona los conjuntos autorizados disponibles.","Select the available authorized datasets.")}</DialogDescription></DialogHeader>
        {shown==="views"?<>
          <form className="flex flex-wrap gap-2" onSubmit={event=>{event.preventDefault();save();}}>
            <Input className="min-w-0 flex-1" aria-label={t("Nombre de vista","View name")} value={name} maxLength={64} required onChange={event=>setName(event.target.value)}/>
            <Button type="submit">{views.some(view=>view.name===name.trim())?t("Actualizar vista","Update view"):t("Guardar vista","Save view")}</Button>
          </form>
          <Separator/>
          <ul className="m-0 list-none divide-y divide-border p-0">{views.map(view=><li key={view.id} className="flex flex-wrap items-center gap-1 py-2">
            <Button variant="link" className="mr-auto max-w-full whitespace-normal px-0 text-left" onClick={()=>restore(view)}>{view.name}</Button>
            <Button size="sm" variant="ghost" onClick={()=>setName(view.name)}>{t("Editar","Edit")}</Button>
            <Button size="sm" variant="ghost" onClick={()=>{
              let suffix=2;
              while(views.some(item=>item.name===view.name+" ("+suffix+")"))suffix++;
              persist([...views,{...view,id:crypto.randomUUID(),name:view.name+" ("+suffix+")"}]);
            }}>{t("Duplicar","Duplicate")}</Button>
            <Button size="sm" variant="ghost" onClick={()=>persist(views.filter(item=>item.id!==view.id))}>{t("Eliminar","Delete")}</Button>
          </li>)}</ul>
        </>:<>
          {datasets.map(data=><label key={data.title} className="flex items-center gap-2 text-sm">
            <Checkbox checked={selected.includes(data.title)} onCheckedChange={value=>setSelected(previous=>value?[...previous,data.title]:previous.filter(title=>title!==data.title))}/>{data.title}
          </label>)}
          <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy||!selected.length} onClick={()=>void download("pdf")}>PDF</Button>
            <Button variant="outline" disabled={busy||!selected.length} onClick={()=>void download("pptx")}>PowerPoint PPTX</Button>
            <Button disabled={busy||!selected.length} onClick={()=>void download("xlsx")}>Excel XLSX</Button>
            {documentCsv&&<Button variant="outline" disabled={documentCsvDisabled} onClick={documentCsv}>{t("Documentos CSV","Documents CSV")}</Button>}</div>
        </>}
      </DialogContent>
    </Dialog>
  </div>;
}
