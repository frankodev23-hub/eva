"use client";

import { OpsLoader } from "./ops-loader";
import {ExtraReceiptsReview} from "./driver-extra-receipts";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowDownUp, ClipboardCheck, Download, Eye, History, Paperclip } from "lucide-react";
import { flexRender, getCoreRowModel, getSortedRowModel, useReactTable, type ColumnDef, type SortingState } from "@tanstack/react-table";
import { message, supabase } from "./client";
import { submitEvent } from "./retry-event";
import { DatePicker, DateRangePicker } from "./ui/date-picker";
import { RecordPagination } from "./ui/record-pagination";
import { Button } from "./ui/shadcn/button";
import { Badge } from "./ui/shadcn/badge";
import { Card, CardContent } from "./ui/shadcn/card";
import { Checkbox } from "./ui/shadcn/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/shadcn/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/shadcn/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "./ui/shadcn/sheet";
import { Input } from "./ui/shadcn/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/shadcn/tabs";
import { Textarea } from "./ui/shadcn/textarea";
import { useIsMobile } from "./ui/shadcn/use-mobile";
import { showOperationNotice } from "./operation-feedback";
import { downloadChartFile, tableWorkbook } from "./sales-chart-export";
import { reviewPaymentTotals } from "./route-review-totals";
import { Progress } from "./ui/shadcn/progress";

export const reviewLabels:Record<string,string>={pending:"Pendiente de comprobar",reviewing:"En revisión",correction:"Requiere corrección",approved:"Revisión aprobada",reopened:"Revisión reabierta"};
const deliveryLabels:Record<string,string>={pending:"Pendiente",delivered:"Entregada",failed:"No entregada",partial:"Entrega parcial · histórica"};
const methods:Record<string,string>={cash:"Efectivo",check:"Cheque",transfer:"Transferencia",invoice:"Factura",other:"Otro"};
const money=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const showAmount=(value:number|null|undefined)=>value==null?"—":money.format(value);
const businessDay=()=>new Intl.DateTimeFormat("sv-SE",{dateStyle:"short",timeZone:"America/New_York"}).format(new Date());

type ReviewRow = {
  day:string;sheet_id:string;row_key:string;driver_id:string|null;invoice:string;customer_id:string;customer:string;
  location:string;seller:string;route:string;sheet:string;driver:string;vehicle:string;
  header:Record<string,string|null>;planned:{kind:string;amount?:number;date?:string;comments?:string;payment?:string;check?:string;received?:string};
  outcome:string|null;payment:string|null;amount:number|null;reference:string|null;notes:string|null;
  source_version:string|null;receipt_name:string|null;state:string|null;version:number;checked_amount:number|null;
  payment_state?:string|null;check_number?:string|null;promise_due?:string|null;failure_reason?:string|null;
  checked_method:string|null;checked_reference:string|null;reviewer:string|null;approved_at:string|null;reason:string|null;can_review:boolean;
};
type Change={day:string;sheet_id:string;row_key:string;driver_id:string|null;invoice:string;source_version:string|null;version:number;operation:string;
  reason?:string;checked_amount?:string|null;checked_method?:string|null;checked_reference?:string|null};
const unique=(row:ReviewRow)=>JSON.stringify([row.day,row.sheet_id,row.row_key]);
const operation=(row:ReviewRow,action:string):Change=>({day:row.day,sheet_id:row.sheet_id,row_key:row.row_key,
  driver_id:row.driver_id,invoice:row.invoice,source_version:row.source_version,version:row.version,operation:action});

export function paymentStateLabel(state?:string|null) {
  return ({pending:"Pendiente de registrar",paid:"Pagado",part_paid:"Pago parcial",unpaid:"Sin pago"} as Record<string,string>)[state??""]??"—";
}
export function ReviewBadge({state}:{state:string|null}) {
  return state?<Badge variant="outline" data-tone={state==="approved"?"success":state==="correction"?"danger":"neutral"}>{reviewLabels[state]??state}</Badge>:<span>—</span>;
}

export function ReceivablesRouteWorkspace({companyId,deliveries}:{companyId:string;deliveries:React.ReactNode}) {
  return <Tabs defaultValue="tracking" className="min-w-0">
    <div className="min-w-0 max-w-full overflow-x-auto" style={{contain:"inline-size"}}><TabsList className="w-max">
      <TabsTrigger value="tracking">Entregas</TabsTrigger><TabsTrigger value="sheets">Hojas de ruta</TabsTrigger><TabsTrigger value="review">Pendientes de revisión</TabsTrigger><TabsTrigger value="extraReceipts">Cobros adicionales</TabsTrigger>
    </TabsList></div>
    <TabsContent value="tracking">{deliveries}</TabsContent>
    <TabsContent value="sheets"><RouteReviewTable companyId={companyId}/></TabsContent>
    <TabsContent value="review"><RouteReviewTable companyId={companyId} outstanding/></TabsContent>
    <TabsContent value="extraReceipts"><ExtraReceiptsReview companyId={companyId}/></TabsContent>
  </Tabs>;
}

export function RouteReviewTable({companyId,outstanding=false}:{companyId:string;outstanding?:boolean}) {
  const [dates,setDates]=useState(()=>({from:businessDay(),to:businessDay()}));
  const [filters,setFilters]=useState<Record<string,string>>({});
  const [search,setSearch]=useState<Record<string,string>>({});
  const [page,setPage]=useState(0);
  const [plannedPage,setPlannedPage]=useState(0);
  const [planned,setPlanned]=useState<{key:string; rows:{day:string;sheet_id:string;sheet_name:string;route:string;documents:number}[];error?:string}>();
  const [revision,reload]=useState(0);
  const plannedKey = JSON.stringify([companyId,dates.from,dates.to,plannedPage,revision]);
  const [status,setStatus]=useState<{rows:ReviewRow[];busy:boolean;error?:string;installed?:boolean}>({rows:[],busy:true});
  const [selection,setSelection]=useState<string[]>([]);
  const [sorting,setSorting]=useState<SortingState>([]);
  const [columnsVisible,setColumnsVisible]=useState<Record<string,boolean>>({seller:false,location:false,vehicle:false,plannedDate:false,dispatchComment:false});
  const [settings,setSettings]=useState(false);
  const [active,setActive]=useState<ReviewRow>();
  const [writing,setWriting]=useState(false);
  const writeInFlight=useRef(false);
  const mobile=useIsMobile();
  const invalid=(Date.parse(dates.to)-Date.parse(dates.from))/86400000>31;
  useEffect(()=>{
    if(!supabase||invalid)return;
    const controller=new AbortController();
    setStatus({rows:[],busy:true});
    setSelection([]);
    void supabase.rpc("eva_route_review_page",{c:companyId,first_day:dates.from,last_day:dates.to,
      filters:{...filters,...(outstanding?{state:"outstanding"}:{})},page}).abortSignal(controller.signal).then(({data,error})=>{
      if(!controller.signal.aborted)setStatus({rows:error?[]:data??[],busy:false,error:error?.message,installed:error?.code!=="PGRST202"});
    });
    return ()=>controller.abort();
  },[companyId,dates,filters,outstanding,page,revision,invalid]);
  useEffect(()=>{
    if(!supabase||invalid||outstanding)return;
    const controller=new AbortController();
    void supabase.rpc("eva_unassigned_route_sheet_page",{
      c:companyId,first_day:dates.from,last_day:dates.to,page:plannedPage,
    }).abortSignal(controller.signal).then(({data,error})=>{
      if(!controller.signal.aborted)setPlanned({key:plannedKey,rows:error?[]:data??[],error:error?.message});
    });
    return ()=>controller.abort();
  },[companyId,dates,invalid,outstanding,plannedPage,plannedKey]);
  useEffect(()=>{
    if(active||writing)return;
    const refresh=()=>reload(value=>value+1);
    window.addEventListener("focus",refresh);
    return ()=>window.removeEventListener("focus",refresh);
  },[active,writing]);

  async function save(changes:Change[]) {
    if(!supabase||writeInFlight.current)return;
    writeInFlight.current=true;setWriting(true);
    try {
      const {error}=await submitEvent(supabase,"eva_save_route_reviews",{c:companyId,changes});
      if(error)throw new Error(error.message);
      setActive(undefined);reload(value=>value+1);showOperationNotice("Revisión actualizada.");
    } catch(failure) {showOperationNotice(message(failure));}
    finally {writeInFlight.current=false;setWriting(false);}
  }
  const rows=useMemo(()=>status.rows.slice(0,25),[status.rows]);
  const checked=rows.filter(row=>selection.includes(unique(row)));
  const columns:ColumnDef<ReviewRow>[]=[
    {id:"select",header:()=> <Checkbox aria-label="Seleccionar filas revisables de esta página"
      checked={rows.some(row=>row.can_review&&row.source_version)&&rows.filter(row=>row.can_review&&row.source_version).every(row=>selection.includes(unique(row)))}
      onCheckedChange={value=>setSelection(value?rows.filter(row=>row.can_review&&row.source_version).map(unique):[])}/>,
      cell:({row:{original}})=><Checkbox aria-label={"Seleccionar "+original.invoice} disabled={!original.can_review||!original.source_version}
        checked={selection.includes(unique(original))} onCheckedChange={value=>setSelection(previous=>value?[...previous,unique(original)]:previous.filter(key=>key!==unique(original)))}/>,
      enableSorting:false},
    {accessorKey:"customer",header:"Cliente"},{accessorKey:"invoice",header:"Número",cell:({row})=>`${row.original.planned.kind} · ${row.original.invoice}`},
    {id:"plannedDate",accessorFn:row=>row.planned.date,header:"Fecha del documento"},
    {id:"plannedAmount",accessorFn:row=>row.planned.amount,header:"Importe en hoja",cell:({row})=>showAmount(row.original.planned.amount)},
    {id:"dispatchComment",accessorFn:row=>row.planned.comments,header:"Comentario de Facturación"},
    {accessorKey:"day",header:"Fecha de ruta"},{accessorKey:"sheet",header:"Hoja",cell:({row})=><Button variant="link" size="sm" onClick={()=>{
      setDates({from:row.original.day,to:row.original.day});setSearch(previous=>({...previous,sheet:row.original.sheet_id}));
      setFilters(previous=>({...previous,sheet:row.original.sheet_id}));setPage(0);
    }}>{row.original.sheet||"Abrir hoja"}</Button>},{accessorKey:"route",header:"Ruta"},
    {accessorKey:"driver",header:"Conductor"},{accessorKey:"vehicle",header:"Vehículo"},{accessorKey:"seller",header:"Vendedor"},{accessorKey:"location",header:"Locación"},
    {accessorKey:"outcome",header:"Entrega",cell:({row})=>deliveryLabels[row.original.outcome??"pending"]??row.original.outcome},
    {accessorKey:"payment_state",header:"Estado del cobro",cell:({row})=>paymentStateLabel(row.original.payment_state)},
    {accessorKey:"payment",header:"Método reportado",cell:({row})=>methods[row.original.payment??""]??(row.original.payment==="unpaid"?"Sin pago":"—")},
    {accessorKey:"amount",header:"Importe reportado",cell:({row})=>showAmount(row.original.amount)},
    {accessorKey:"reference",header:"Referencia reportada"},
    {accessorKey:"check_number",header:"Número de cheque"},
    {accessorKey:"promise_due",header:"Fecha de promesa"},
    {accessorKey:"checked_amount",header:"Importe comprobado",cell:({row})=>showAmount(row.original.checked_amount)},
    {accessorKey:"checked_method",header:"Método comprobado",cell:({row})=>methods[row.original.checked_method??""]??"—"},
    {accessorKey:"checked_reference",header:"Referencia comprobada"},
    {id:"difference",accessorFn:row=>row.checked_amount==null?null:Number(row.checked_amount)-Number(row.amount??0),header:"Diferencia",
      cell:({getValue})=>showAmount(getValue<number|null>())},
    {accessorKey:"state",header:"Revisión",cell:({row})=><ReviewBadge state={row.original.state}/>},
    {accessorKey:"notes",header:"Comentarios",cell:({row})=>row.original.notes?"Sí":"—"},
    {accessorKey:"receipt_name",header:"Evidencia",cell:({row})=>row.original.receipt_name?"Disponible":"—"},
    {accessorKey:"approved_at",header:"Aprobada",cell:({row})=>row.original.approved_at?new Date(row.original.approved_at).toLocaleString("es",{timeZone:"America/New_York"}):"—"},
    {id:"actions",header:"Acciones",cell:({row})=><Button variant="ghost" size="icon" aria-label={"Revisar "+row.original.invoice}
      onClick={()=>setActive(row.original)}><Eye/></Button>,enableSorting:false},
  ];
  const table=useReactTable({data:rows,columns,autoResetAll:false,getCoreRowModel:getCoreRowModel(),getSortedRowModel:getSortedRowModel(),
    state:{sorting,columnVisibility:columnsVisible},onSortingChange:setSorting,onColumnVisibilityChange:setColumnsVisible,getRowId:unique});
  const pending=rows.filter(row=>row.state&&row.state!=="approved").length;
  const approved=rows.filter(row=>row.state==="approved").length;
  const recorded=rows.filter(row=>row.outcome).length;
  const totals=reviewPaymentTotals(rows);

  async function exportPage(format:"csv"|"xlsx"|"pdf") {
    const visible=table.getVisibleLeafColumns().filter(column=>!["actions","select"].includes(column.id));
    const quote=(value:unknown)=>{const raw=String(value??"");return '"'+((typeof value!=="number"&&/^\s*[=+\-@]/.test(raw))?"'":"")+raw.replaceAll('"','""')+'"';};
    const [head,...body]=[visible.map(column=>String(column.columnDef.header)),...table.getRowModel().rows.map(row=>visible.map(column=>{
      const value=row.getValue(column.id);
      return typeof value==="number"||typeof value==="string"?value:null;
    }))];
    const title="Revisión operativa · página "+(page+1);
    const context=[title,`${dates.from} – ${dates.to}`,new Date().toLocaleString("es")];
    try {
      if(format==="csv")downloadChartFile(new Blob(["\uFEFF",[context,head,...body].map(line=>line.map(quote).join(",")).join("\r\n")],
        {type:"text/csv;charset=utf-8"}),"EVA-revision-pagina.csv");
      else if(format==="xlsx")downloadChartFile(new Blob([new Uint8Array(await tableWorkbook([{title,rows:[context,head,...body]}]))],
        {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),"EVA-revision-pagina.xlsx");
      else {
        const [{jsPDF},{default:autoTable}]=await Promise.all([import("jspdf"),import("jspdf-autotable")]);
        const pdf=new jsPDF({orientation:"landscape"});
        pdf.setFontSize(14);pdf.text(title,12,14);
        pdf.setFontSize(9);pdf.text(context.slice(1).join(" | "),12,21);
        autoTable(pdf,{startY:26,head:[head],body:body.map(line=>line.map(value=>value??"")),styles:{fontSize:7},
          horizontalPageBreak:true,horizontalPageBreakRepeat:0});
        pdf.save("EVA-revision-pagina.pdf");
      }
    } catch(failure){showOperationNotice(message(failure));}
  }
  return <section aria-label={outstanding?"Pendientes de revisión":"Hojas de ruta"} className="grid min-w-0 gap-3">
    <div className="flex flex-wrap items-center gap-2">
      <DatePicker label="Fecha de ruta" value={dates.from} onChange={value=>{if(value){setDates({from:value,to:value});setPage(0);setPlannedPage(0);}}}/>
      <DateRangePicker from={dates.from} to={dates.to} clearable={false} onApply={(from,to)=>{setDates({from,to});setPage(0);setPlannedPage(0);}}/>
      <Button variant="outline" onClick={()=>setSettings(true)}>Filtros y columnas</Button>
      <Button variant="outline" onClick={()=>reload(value=>value+1)}>Actualizar</Button>
      <DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline" disabled={!rows.length||status.busy||invalid}><Download/>Exportar página</Button></DropdownMenuTrigger>
        <DropdownMenuContent>{(["csv","xlsx","pdf"] as const).map(format=><DropdownMenuItem key={format} onSelect={()=>void exportPage(format)}>{format.toUpperCase()}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu>
    </div>
    {!outstanding && !invalid && planned?.key===plannedKey && (planned.error || planned.rows.length>0 || plannedPage>0) &&
      <section className="grid min-w-0 gap-2 rounded-md border p-3">
        <h3 className="m-0 text-sm font-semibold">Hojas sin conductor asignado</h3>
        {planned.error ? <p role="alert" className="m-0 text-sm text-destructive">No se pudieron consultar las hojas pendientes de asignaci?n.</p>
          : <ul className="m-0 grid list-none gap-1 p-0">
            {planned.rows.slice(0,25).map(row=><li key={JSON.stringify([row.day,row.sheet_id])} className="flex flex-wrap items-center gap-2 border-b py-2 text-sm last:border-b-0">
              <strong>{row.sheet_name || row.route || row.sheet_id}</strong>
              <time dateTime={row.day}>{row.day}</time>
              <span className="text-muted-foreground">{row.documents} {row.documents===1?"documento autorizado":"documentos autorizados"}</span>
              <Badge variant="outline">Sin asignaci?n</Badge>
            </li>)}
          </ul>}
        {(plannedPage>0||planned.rows.length>25)&&<div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={!plannedPage} onClick={()=>setPlannedPage(plannedPage-1)}>Anterior</Button>
          <Button type="button" size="sm" variant="outline" disabled={planned.rows.length<=25} onClick={()=>setPlannedPage(plannedPage+1)}>Siguiente</Button>
        </div>}
      </section>}

    {filters.sheet&&<Button variant="ghost" size="sm" className="w-fit" onClick={()=>{
      setFilters(previous=>({...previous,sheet:""}));setSearch(previous=>({...previous,sheet:""}));setPage(0);
    }}>Todas las hojas de la fecha</Button>}
    <p className="m-0 text-xs text-muted-foreground">En esta página: {recorded}/{rows.length} registradas · {approved} aprobadas · {pending} por revisar. Los importes operativos no son saldos oficiales.</p>
    {invalid?<p role="alert">Selecciona un intervalo de hasta 32 días.</p>:status.busy?<OpsLoader variant="table">Cargando hojas…</OpsLoader>:
      status.error?<p role="alert">{status.installed===false?"La revisión de hojas requiere la migración local propuesta. El seguimiento de entregas sigue disponible.":status.error}</p>:
      !rows.length?<p role="status">No hay paradas para esta consulta.</p>:<>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="grid gap-1 text-xs"><span>Registro de entregas · {recorded}/{rows.length}</span><Progress value={recorded/rows.length*100} aria-label="Registro de entregas"/></div>
        <div className="grid gap-1 text-xs"><span>Revisiones · {approved}/{pending+approved}</span><Progress value={pending+approved?approved/(pending+approved)*100:0} aria-label="Revisiones aprobadas"/></div>
      </div>
      {filters.sheet&&page===0&&status.rows.length<=25&&!outstanding&&<Card className="gap-2 p-3 shadow-none">
        <h3 className="m-0 text-sm font-semibold">Conciliación en el alcance consultado</h3>
        {totals.excluded>0&&<p role="status" className="m-0 text-xs text-muted-foreground">{totals.excluded} registros de cobro con cliente o referencia repetidos quedaron fuera del resumen hasta identificar el pago físico.</p>}
        {!!totals.groups.length&&<Table aria-label="Conciliación por método"><TableHeader><TableRow>
          {["Método","Reportado","Comprobado","Diferencia","Pagos","Pendientes","Aprobados"].map(label=><TableHead key={label}>{label}</TableHead>)}
        </TableRow></TableHeader><TableBody>{totals.groups.map(item=><TableRow key={item.method}>
          <TableCell>{methods[item.method]??"No registrado"}</TableCell><TableCell className="text-right">{showAmount(item.reported/100)}</TableCell>
          <TableCell className="text-right">{showAmount(item.checked==null?null:item.checked/100)}</TableCell>
          <TableCell className="text-right">{showAmount(item.unknown||item.checked==null?null:(item.checked-item.reported)/100)}</TableCell>
          <TableCell>{item.reportedCount}</TableCell><TableCell>{item.pending}</TableCell><TableCell>{item.approved}</TableCell>
        </TableRow>)}</TableBody></Table>}
      </Card>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={writing||!checked.length||checked.some(row=>!["pending","reopened","correction"].includes(row.state??""))}
          onClick={()=>void save(checked.map(row=>operation(row,"start")))}>Iniciar revisión seleccionada</Button>
        <Button disabled={writing||!checked.length||checked.some(row=>row.state!=="reviewing")}
          onClick={()=>void save(checked.map(row=>({...operation(row,"approve"),checked_amount:row.checked_amount==null?null:String(row.checked_amount),
            checked_method:row.checked_method,checked_reference:row.checked_reference,reason:row.reason??undefined})))}>Aprobar selección</Button>
      </div>
      {mobile?<ul className="m-0 list-none space-y-1 p-0">{rows.map(row=><li key={unique(row)}><Card className="gap-1 px-3 py-2 shadow-none">
        <div className="flex min-w-0 items-center gap-2"><span className="min-w-0 flex-1 break-words text-sm font-medium">{row.customer}</span><Button variant="ghost" size="icon" aria-label={"Revisar "+row.invoice} onClick={()=>setActive(row)}><Eye/></Button></div>
        <p className="m-0 break-words text-xs text-muted-foreground">{row.invoice} · {row.sheet} · {deliveryLabels[row.outcome??"pending"]} · {showAmount(row.amount)}</p><ReviewBadge state={row.state}/>
      </Card></li>)}</ul>:<Table aria-label="Revisión de hojas de ruta" containerProps={{className:"max-h-[66dvh] rounded-md border border-border"}}>
        <TableHeader className="sticky top-0 z-20 bg-muted">{table.getHeaderGroups().map(group=><TableRow key={group.id}>
          {group.headers.map(header=><TableHead key={header.id} aria-sort={header.column.getIsSorted()==="asc"?"ascending":header.column.getIsSorted()==="desc"?"descending":undefined}
            className={header.id==="customer"?"sticky left-0 z-10 bg-muted":undefined}>
            {header.column.getCanSort()?<Button variant="ghost" size="sm" onClick={header.column.getToggleSortingHandler()}>{flexRender(header.column.columnDef.header,header.getContext())}<ArrowDownUp/></Button>:
              flexRender(header.column.columnDef.header,header.getContext())}
          </TableHead>)}
        </TableRow>)}</TableHeader>
        <TableBody>{table.getRowModel().rows.map(row=><TableRow key={row.id}>
          {row.getVisibleCells().map(cell=><TableCell key={cell.id} className={cell.column.id==="customer"?"sticky left-0 z-10 bg-background font-medium":
            /amount|difference/i.test(cell.column.id)?"text-right tabular-nums":undefined}>{flexRender(cell.column.columnDef.cell,cell.getContext())}</TableCell>)}
        </TableRow>)}</TableBody>
      </Table>}
      <RecordPagination page={page} hasNext={status.rows.length>25} onChange={setPage}/>
    </>}
    <Sheet open={settings} onOpenChange={setSettings}><SheetContent className="overflow-y-auto">
      <SheetHeader><SheetTitle>Filtros y columnas</SheetTitle><SheetDescription>Se aplican a las paradas de tu ámbito autorizado.</SheetDescription></SheetHeader>
      <form className="grid gap-2 px-4 pb-4" onSubmit={event=>{event.preventDefault();setFilters(search);setPage(0);setSettings(false);}}>
        {Object.entries({client:"Cliente",location:"Locación exacta",seller:"Vendedor",driver:"Conductor",vehicle:"Vehículo",route:"Ruta",sheet:"Identificador de hoja"}).map(([key,label])=><label key={key} className="grid gap-1 text-sm">{label}
          <Input value={search[key]??""} maxLength={180} onChange={event=>setSearch(previous=>({...previous,[key]:event.target.value.trimStart()}))}/></label>)}
        <ReviewSelect label="Entrega" value={search.outcome??""} choices={deliveryLabels} onChange={value=>setSearch(previous=>({...previous,outcome:value}))}/>
        <ReviewSelect label="Método de pago" value={search.payment??""} choices={{...methods,unpaid:"Sin pago",pending:"Pendiente"}} onChange={value=>setSearch(previous=>({...previous,payment:value}))}/>
        {!outstanding&&<ReviewSelect label="Revisión" value={search.state??""} choices={reviewLabels} onChange={value=>setSearch(previous=>({...previous,state:value}))}/>}
        <fieldset className="grid gap-1"><legend className="text-sm font-medium">Columnas visibles</legend>
          {table.getAllLeafColumns().filter(column=>typeof column.columnDef.header==="string"&&column.id!=="customer").map(column=><label key={column.id} className="flex items-center gap-2 text-xs"><Checkbox
            checked={column.getIsVisible()} onCheckedChange={value=>column.toggleVisibility(value===true)}/>{String(column.columnDef.header)}</label>)}
        </fieldset>
        <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={()=>{setSearch({});setFilters({});setPage(0);}}>Limpiar</Button>
          <Button type="submit">Aplicar filtros</Button></div>
      </form>
    </SheetContent></Sheet>
    {active&&<ReviewDetail companyId={companyId} row={active} busy={writing} close={()=>setActive(undefined)} submit={change=>void save([change])}/>}
  </section>;
}

function ReviewSelect({label,value,choices,onChange}:{label:string;value:string;choices:Record<string,string>;onChange:(value:string)=>void}) {
  return <label className="grid gap-1 text-sm">{label}<Select value={value||"*"} onValueChange={value=>onChange(value==="*"?"":value)}>
    <SelectTrigger aria-label={label}><SelectValue/></SelectTrigger><SelectContent><SelectItem value="*">Sin selección</SelectItem>
      {Object.entries(choices).map(([id,text])=><SelectItem key={id} value={id}>{text}</SelectItem>)}</SelectContent>
  </Select></label>;
}

function ReviewDetail({companyId,row,busy,close,submit}:{companyId:string;row:ReviewRow;busy:boolean;close:()=>void;submit:(change:Change)=>void}) {
  const [amount,setAmount]=useState(row.checked_amount==null?"":String(row.checked_amount));
  const [method,setMethod]=useState(row.checked_method??"");
  const [reference,setReference]=useState(row.checked_reference??"");
  const [reason,setReason]=useState(row.reason??"");
  const [history,setHistory]=useState<{kind:string;recorded_at:string;details:{reason?:string}}[]>();
  const [historyError,setHistoryError]=useState(false);
  const mobile=useIsMobile();
  const editable=row.can_review&&!!row.source_version;
  function run(action:string) {
    submit({...operation(row,action),reason,checked_amount:amount||null,checked_method:method||null,checked_reference:reference||null});
  }
  async function loadHistory() {
    const {data,error}=await supabase!.rpc("eva_route_review_history",{c:companyId,d:row.day,s:row.sheet_id,r:row.row_key});
    setHistoryError(!!error);setHistory(error?undefined:data??[]);
  }
  const body=<div className="grid min-h-0 gap-3 overflow-y-auto px-4 pb-5">
    <dl className="m-0 grid gap-2 text-sm sm:grid-cols-2">
      {Object.entries({Fecha:row.day,Hoja:row.sheet,Ruta:row.route,Conductor:row.driver,Vehículo:row.vehicle,Locación:row.location,
        "Importe en hoja":showAmount(row.planned.amount),"Importe reportado":showAmount(row.amount),"Método reportado":methods[row.payment??""]??row.payment,
        "Estado del cobro":paymentStateLabel(row.payment_state),"Referencia reportada":row.reference,Cheque:row.check_number,
        Promesa:row.promise_due,"Motivo de no entrega":row.failure_reason,
        Millas:row.header.mileage,Gasolina:row.header.fuel,Extras:row.header.extras}).map(([label,value])=>
        <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="m-0 break-words">{value||"—"}</dd></div>)}
    </dl>
    <ReviewBadge state={row.state}/>
    {row.notes&&<p className="m-0 whitespace-pre-wrap break-words text-sm">{row.notes}</p>}
    {row.receipt_name&&<p className="m-0 break-words text-xs text-muted-foreground">Comprobante del cobro: {row.receipt_name}</p>}
    <RouteComments companyId={companyId} day={row.day} sheet={row.sheet_id} row={row.row_key}/>
    <Button variant="outline" type="button" onClick={()=>void loadHistory()}><History/>Historial de revisiones</Button>
    {historyError&&<p role="alert">No se pudo consultar el historial.</p>}
    {history&&<ul className="m-0 list-none divide-y divide-border p-0">{history.map((entry,index)=><li key={entry.recorded_at+index} className="py-2 text-xs">
      {({review_start:"Inicio",review_save:"Verificación guardada",review_request:"Corrección solicitada",review_approve:"Aprobación",review_reopen:"Reapertura"} as Record<string,string>)[entry.kind]} · {new Date(entry.recorded_at).toLocaleString("es",{timeZone:"America/New_York"})}
      {entry.details.reason&&<p className="m-0 break-words">{entry.details.reason}</p>}</li>)}</ul>}
    {editable&&<form className="grid gap-2" onSubmit={(event:FormEvent)=>{event.preventDefault();run("save");}}>
      {row.state==="reviewing"&&<>
        <label className="grid gap-1 text-sm">Importe comprobado<Input type="number" min="0" max="9999999999.99" step=".01" value={amount} onChange={event=>setAmount(event.target.value)}/></label>
        <ReviewSelect label="Método comprobado" value={method} choices={methods} onChange={setMethod}/>
        <label className="grid gap-1 text-sm">Referencia comprobada<Input maxLength={200} value={reference} onChange={event=>setReference(event.target.value)}/></label>
      </>}
      {(row.state==="reviewing"||row.state==="approved")&&<label className="grid gap-1 text-sm">Motivo<Textarea maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label>}
      <div className="flex flex-wrap gap-2">
        {["pending","reopened","correction"].includes(row.state??"")&&<Button type="button" disabled={busy} onClick={()=>run("start")}>Iniciar revisión</Button>}
        {row.state==="reviewing"&&<><Button type="submit" variant="outline" disabled={busy}>Guardar verificación</Button>
          <Button type="button" disabled={busy} onClick={()=>run("approve")}><ClipboardCheck/>Aprobar revisión</Button>
          <Button type="button" variant="outline" disabled={busy||reason.trim().length<3} onClick={()=>run("request")}>Solicitar corrección</Button></>}
        {row.state==="approved"&&<Button type="button" variant="outline" disabled={busy||reason.trim().length<3} onClick={()=>run("reopen")}>Reabrir revisión</Button>}
      </div>
    </form>}
  </div>;
  return mobile?<Sheet open onOpenChange={open=>{if(!open&&!busy)close();}}><SheetContent side="bottom" className="max-h-[90dvh] overflow-hidden">
    <SheetHeader><SheetTitle>{row.customer}</SheetTitle><SheetDescription>{row.invoice}</SheetDescription></SheetHeader>{body}
  </SheetContent></Sheet>:<Dialog open onOpenChange={open=>{if(!open&&!busy)close();}}><DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-2xl">
    <DialogHeader><DialogTitle>{row.customer}</DialogTitle><DialogDescription>{row.invoice}</DialogDescription></DialogHeader>{body}
  </DialogContent></Dialog>;
}

type Comment={id:string;author_name:string;role:string;body:string;created_at:string;files:{position:number;name:string;mime:string}[]};
export function RouteComments({companyId,day,sheet,row,canAdd=false,dirty}:{companyId:string;day:string;sheet:string;row:string;canAdd?:boolean;dirty?:(value:boolean)=>void}) {
  const [comments,setComments]=useState<Comment[]>([]);
  const [body,setBody]=useState("");
  const [files,setFiles]=useState<File[]>([]);
  const [revision,reload]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [preview,setPreview]=useState<string>();
  const input=useRef<HTMLInputElement>(null),camera=useRef<HTMLInputElement>(null),inFlight=useRef(false);
  useEffect(()=>{
    if(!supabase)return;
    const controller=new AbortController();
    void supabase.rpc("eva_route_comment_list",{c:companyId,d:day,s:sheet,r:row}).abortSignal(controller.signal).then(({data,error})=>{
      if(controller.signal.aborted)return;
      setComments(error?[]:data??[]);
      if(error)setError(error.code==="PGRST202"?"Los comentarios acumulativos requieren la migración propuesta.":error.message);
    });
    return ()=>controller.abort();
  },[companyId,day,sheet,row,revision]);
  useEffect(()=>{dirty?.(Boolean(body.trim()||files.length));},[body,files,dirty]);
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview);},[preview]);
  function pick(event:FormEvent<HTMLInputElement>) {
    const chosen=Array.from(event.currentTarget.files??[]);
    event.currentTarget.value="";
    if(files.length+chosen.length>5||chosen.some(file=>!["application/pdf","image/jpeg","image/png"].includes(file.type)||file.size>1048576||file.size<1)){
      setError("Hasta cinco PDF, JPEG o PNG, de 1 MiB por archivo.");return;
    }
    setError("");setFiles(previous=>[...previous,...chosen]);
  }
  async function add(event:FormEvent) {
    event.preventDefault();
    if(!supabase||inFlight.current||(!body.trim()&&!files.length))return;
    inFlight.current=true;setBusy(true);setError("");
    try {
      const attachments=await Promise.all(files.map(file=>new Promise<{name:string;mime:string;content:string}>((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve({name:file.name,mime:file.type,content:String(reader.result).split(",")[1]});
        reader.onerror=reject;reader.readAsDataURL(file);
      })));
      const {error}=await submitEvent(supabase,"eva_add_route_comment",{c:companyId,d:day,s:sheet,r:row,body,files:attachments});
      if(error)throw new Error(error.message);
      setBody("");setFiles([]);setPreview(undefined);reload(value=>value+1);showOperationNotice("Comentario agregado.");
    } catch(failure){setError(message(failure));}
    finally{inFlight.current=false;setBusy(false);}
  }
  async function open(comment:string,part:number) {
    const {data,error}=await supabase!.rpc("eva_route_comment_file",{c:companyId,comment,part});
    if(error||!data){setError("No tienes acceso al archivo o dejó de estar disponible.");return;}
    const bytes=Uint8Array.from(atob(data.content),value=>value.charCodeAt(0));
    const blob=new Blob([bytes],{type:data.mime});
    if(data.mime.startsWith("image/"))setPreview(URL.createObjectURL(blob));
    else downloadChartFile(blob,data.name);
  }
  return <div className="grid gap-2">
    {error&&<p role="alert" className="m-0 text-sm text-destructive">{error}</p>}
    {canAdd&&<form id="driver-route-comment" className="grid gap-2" onSubmit={add}>
      <Textarea aria-label="Nuevo comentario" placeholder="Nuevo comentario" value={body} maxLength={2000} onChange={event=>setBody(event.target.value)}/>
      <div className="flex flex-wrap gap-2"><input ref={camera} type="file" capture="environment" accept="image/jpeg,image/png" hidden onChange={pick}/>
        <input ref={input} type="file" multiple accept="image/jpeg,image/png,application/pdf" hidden onChange={pick}/>
        <Button type="button" variant="outline" onClick={()=>camera.current?.click()}>Tomar foto</Button>
        <Button type="button" variant="outline" onClick={()=>input.current?.click()}><Paperclip/>Adjuntar</Button></div>
      {files.map((file,index)=><div key={file.name+index} className="flex flex-wrap items-center gap-2 text-xs">
        <span className="break-all">{file.name}</span>{file.type.startsWith("image/")&&<Button type="button" variant="ghost" size="sm" onClick={()=>setPreview(URL.createObjectURL(file))}>Ver</Button>}
        <Button type="button" variant="ghost" size="sm" onClick={()=>{setFiles(previous=>previous.filter((_,i)=>i!==index));setPreview(undefined);}}>Retirar</Button>
      </div>)}
      <Button type="submit" disabled={busy||(!body.trim()&&!files.length)}>{busy?"Guardando…":"Agregar comentario"}</Button>
    </form>}
    {preview&&<img src={preview} alt="Evidencia seleccionada" className="max-h-48 max-w-full object-contain"/>}
    {!comments.length&&<p className="m-0 text-xs text-muted-foreground">Sin comentarios adicionales.</p>}
    {comments.map(item=><Card key={item.id} className="gap-2 p-3 shadow-none">
      <p className="m-0 text-xs font-medium">{item.author_name} · Driver · {new Date(item.created_at).toLocaleString("es",{timeZone:"America/New_York"})}</p>
      <p className="m-0 whitespace-pre-wrap break-words text-sm">{item.body}</p>
      {item.files.map(file=><Button key={file.position} type="button" variant="outline" size="sm" className="h-auto whitespace-normal break-all"
        onClick={()=>void open(item.id,file.position)}><Paperclip/>{file.name}</Button>)}
    </Card>)}
  </div>;
}
