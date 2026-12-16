"use client";

import { OpsLoader } from "./ops-loader";
import {useState} from "react";
import {Download,Eye} from "lucide-react";
import {CartesianGrid,Cell,Scatter,ScatterChart,XAxis,YAxis} from "recharts";
import {filterMatrixPoints,matrixExportRows,financialActivityLabels,unknownFinancialRisk,type MatrixPoint} from "./customer-financial-intelligence";
import {financialExposure,type FinancialObservation} from "./financial-exposure";
import {CommercialBadge,CommercialMethodology} from "./commercial-methodology";
import {downloadChartFile,tableWorkbook} from "./sales-chart-export";
import {Button} from "./ui/shadcn/button";
import {Card,CardContent,CardHeader,CardTitle} from "./ui/shadcn/card";
import {ChartContainer,ChartTooltip,ChartTooltipContent} from "./ui/shadcn/chart";
import {Table,TableBody,TableCell,TableHead,TableHeader,TableRow} from "./ui/shadcn/table";
import {Tabs,TabsList,TabsTrigger} from "./ui/shadcn/tabs";

export type {MatrixPoint} from "./customer-financial-intelligence";
const colors={"Estratégico saludable":"var(--chart-2)","Estratégico en riesgo":"var(--chart-5)","Seguimiento":"var(--chart-1)"};
const money=new Intl.NumberFormat("es-US",{style:"currency",currency:"USD"});
const axes={score:{label:"EVA Score"},commercial:{label:"EVA Commercial"}};

export function CustomerRiskMatrix({points,onOpen,loadAll,filter,setFilter,observations,loadExposure}:{
  points:MatrixPoint[];onOpen:(id:string)=>void;loadAll:()=>Promise<MatrixPoint[]>;filter:string;setFilter:(value:string)=>void;
  observations?:Record<string,FinancialObservation>;loadExposure?:(ids:string[])=>Promise<Record<string,FinancialObservation>>;
}){
  const [exporting,setExporting]=useState(false);
  const [error,setError]=useState(false);
  const visible=filterMatrixPoints(points,filter);
  const plotted=visible.flatMap(point=>point.score!=null&&point.segment!==unknownFinancialRisk?
    [{...point,score:point.score,segment:point.segment as keyof typeof colors}]:[]);
  async function exportMatrix(){
    setExporting(true);setError(false);
    try{
      const all=await loadAll();
      const rowsWithEvidence=filterMatrixPoints(all,filter);
      const base=matrixExportRows(all,filter);
      const sheets=[{title:"Matriz de importancia y riesgo",rows:base.map((row,index)=>{
        if(index===0)return [...row,"EVA Confidence (%)","Vendedor","Ruta","Locación","Evaluado","Inicio del período","Fin del período","Confiabilidad"];
        const item=rowsWithEvidence[index-1];
        return [...row,item.confidence??null,item.seller??null,item.route??null,item.location??null,
          item.evaluated_at??null,item.period_start??null,item.period_end??null,item.reliability??null,
          financialActivityLabels[item.activity_state??""]??null,item.first_purchase??null,item.last_purchase??null];
      })}];
      if(loadExposure){
        const rows:(string|number|null)[][]=[["Cliente","Saldo abierto observado","Saldo corriente","Saldo vencido","% vencido","Antiguedad","Facturas evaluables","Referencia","Fuente"]];
        try{
          const observed=await loadExposure(rowsWithEvidence.map(point=>point.id));
          for(const point of rowsWithEvidence){
            const item=financialExposure(observed[point.id]);
            if(item)rows.push([point.name,item.open,item.current,item.overdue,item.overduePercent,item.age,item.documents,item.reference,item.source]);
          }
        }catch{
          rows.push(["No se pudo consultar la exposicion observada."]);
        }
        sheets.push({title:"Exposicion observada",rows});
      }
      const workbook=await tableWorkbook(sheets);
      downloadChartFile(new Blob([workbook],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),"eva-matriz.xlsx");
    }catch{setError(true);}finally{setExporting(false);}
  }
  return <Card className="min-w-0 shadow-none">
    <CardHeader><CardTitle>Matriz de importancia y riesgo</CardTitle></CardHeader>
    <CardContent className="grid min-w-0 gap-3">
      <Tabs value={filter} onValueChange={setFilter} className="min-w-0 overflow-x-auto pb-1">
        <TabsList className="w-max">
          {["Todos",...Object.keys(colors),unknownFinancialRisk].map(segment=><TabsTrigger key={segment} value={segment}>{segment}</TabsTrigger>)}
        </TabsList></Tabs>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" type="button" disabled={exporting} onClick={()=>void exportMatrix()}><Download/>{exporting?<OpsLoader>Exportando…</OpsLoader>:"Exportar resultados"}</Button>
        <CommercialMethodology/>
      </div>
      {error&&<p role="alert">No se pudo exportar la matriz.</p>}
      {plotted.length?<ChartContainer className="h-52 w-full aspect-auto" config={axes}>
        <ScatterChart margin={{top:8,right:12}}>
          <CartesianGrid vertical={false}/>
          <XAxis type="number" name="EVA Commercial" dataKey="commercial" domain={[0,100]} tickLine={false}/>
          <YAxis type="number" name="EVA Score" dataKey="score" domain={[0,100]} tickLine={false}/>
          <ChartTooltip content={<ChartTooltipContent/>}/>
          <Scatter data={plotted} onClick={(item)=>{if(item?.payload?.id)onOpen(String(item.payload.id));}}>
            {plotted.map(point=><Cell key={point.id} fill={colors[point.segment]} className="cursor-pointer"/>)}
          </Scatter>
        </ScatterChart>
      </ChartContainer>:<p role="status">No hay puntajes financieros para graficar en esta página.</p>}
      <Table><TableHeader><TableRow><TableHead>Cliente</TableHead><TableHead>EVA Commercial</TableHead><TableHead className="hidden sm:table-cell">EVA Score</TableHead><TableHead className="hidden sm:table-cell">Segmento</TableHead><TableHead><span className="sr-only">Ficha</span></TableHead></TableRow></TableHeader>
        <TableBody>{visible.map(point=>{const exposure=financialExposure(observations?.[point.id]);return <TableRow key={point.id}><TableCell className="whitespace-normal">{point.name}
          {point.activity_state&&<span className="block text-xs text-muted-foreground">{financialActivityLabels[point.activity_state]}</span>}
          {exposure&&<span className="block text-xs text-muted-foreground">{money.format(exposure.open)} observado ? {exposure.source}</span>}
          <span className="block text-xs text-muted-foreground sm:hidden">{point.score==null?point.segment:`EVA Score ${point.score} · ${point.segment}`}</span>
        </TableCell><TableCell><CommercialBadge score={point.commercial}/></TableCell><TableCell className="hidden sm:table-cell">{point.score??(point.pending?"Pendiente de actualización":"Información insuficiente")}</TableCell><TableCell className="hidden sm:table-cell">{point.segment}</TableCell>
          <TableCell><Button variant="ghost" size="icon" onClick={()=>onOpen(point.id)} aria-label={"Abrir ficha de "+point.name}><Eye/></Button></TableCell>
        </TableRow>;})}</TableBody>
      </Table>
    </CardContent>
  </Card>;
}
