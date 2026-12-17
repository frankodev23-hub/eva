"use client";
import { useFinancialRevision } from "./use-financial-revision";


import { OpsLoader } from "./ops-loader";
import {useCardObservation} from "./use-card-observation";
import { useEffect, useState } from "react";
import { ChartNoAxesCombined, Download, Eye, HeartPulse, Info } from "lucide-react";
import { Cell, Pie, PieChart } from "recharts";
import { supabase } from "./client";
import { financialExposure, observedDebtAging, type FinancialObservation } from "./financial-exposure";
import { CustomerStatusFilter, type CustomerStatus } from "./customer-status";
import { CustomerRiskMatrix, type MatrixPoint } from "./customer-risk-matrix";
import { CommercialMethodology, commercialFactors } from "./commercial-methodology";
import { AssessmentFactor, AssessmentHistory, ScoreGauge } from "./customer-assessment-gauge";
import { commercialBands, commercialProposal, financialActivityLabels as activityLabels } from "./customer-financial-intelligence";
import { readCommercialFactors, readCommercialHistory, useCommercial } from "./commercial-reader";
import { downloadChartFile, tableWorkbook } from "./sales-chart-export";
import { SharedModal } from "./shared-modal";
import { RecordPagination } from "./ui/record-pagination";
import { Badge } from "./ui/shadcn/badge";
import { Button } from "./ui/shadcn/button";
import { Card, CardContent } from "./ui/shadcn/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "./ui/shadcn/chart";
import { Input } from "./ui/shadcn/input";
import { Progress } from "./ui/shadcn/progress";
import styles from "./customer-card.module.css";
import { Skeleton } from "./ui/shadcn/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";

type Band = [number, string, string];
type Factor = [string, string, number, string];
type Policy = {version:number;effective_at:string;settings:{months:number;recent_days:number;minimum_documents:number;minimum_coverage:number;factors:Factor[];bands:Band[]}};
type Metrics = {activity_state?:string;first_purchase?:string;last_purchase?:string;minimum_documents?:number;score:number|null;commercial:number|null;confidence:number;open:number|null;overdue:number|null;age:number|null;documents:number;
  history_documents?:number;older_open_documents?:number;zero_balance_confirmed?:boolean;pending?:boolean;
  verified:boolean;fresh:boolean;reliability?:"provisional"|"reconciled"|"certified";commercial_policy_approved?:boolean;period_start:string;period_end:string;capture_at:string;missing_due:number;factors:Record<string,number|null>};
type Behavior = {
  payments_current:boolean; payment_score:number|null;
  reason:string; state:string|null; checked_at:string; aligned:boolean; proposed:number|null; coverage:number|null;
  sample:number|null; mean_days:number|null; deadline:number|null; margin:number|null; h:number;
  punctual:number|null; within_margin:number|null; outside_margin:number|null; proportional:number|null;
  opened:number|null; expired:number|null; amount:number|null; total:number|null; overdue:number|null;
};

const reasons:Record<string,string>={
  no_activity:"Sin compras verificables en las fuentes sincronizadas.",
  inactive:"Tres meses calendario sin compras. Se conserva la exposición.",
  insufficient:"Menos de tres documentos evaluables en el ciclo.",
  balance_pending:"Saldo sin vínculo verificable con la publicación.",
  zero_pending:"Saldo observado en cero. Falta la confirmación documental.",
  conflict:"No se pudo conciliar el detalle abierto, sus fechas y los saldos.",
  rotation:"Las fuentes cambiaron. La última lectura queda como referencia.",
  provisional:"Cruce operativo consistente. Conciliación documental pendiente."
};

function PaymentBehavior({b,terms,bands}:{b?:Behavior|null;terms?:string|null;bands:Policy["settings"]["bands"]}){
  if(!b)return <p className="text-sm">Aún no hay un corte de comportamiento disponible para esta cartera.</p>;
  const items=[
    ["Puntuales",b.punctual],["Dentro del margen",b.within_margin],["Fuera de margen",b.outside_margin]
  ] as const;
  return <section className="grid gap-3 text-sm" aria-label="Comportamiento de pagos">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Badge variant="outline">{b.payments_current?"Liquidaciones verificadas":"Último corte histórico"}</Badge>
      <span className="text-xs text-muted-foreground">{date(b.checked_at)}</span>
    </div>
    {b.payment_score!=null&&<ScoreGauge label={b.payments_current?"Pagos":"Pagos · histórico"} score={b.payment_score} bands={bands}/>}
    {!b.payments_current&&<p>Las fuentes de pago están en revisión. Se muestra la última lectura disponible.</p>}
    <details><summary className="cursor-pointer">Método proporcional de pagos</summary>
      <p>Se requieren tres liquidaciones completas con condición reconocida. Cada abono se valora por importe y días desde la emisión. La puntualidad baja de 100 a 92 durante el margen y después pierde tres puntos por día, hasta cero. El peso de cada factura depende de la raíz de su importe y se reduce a la mitad cada 90 días.</p>
      <p>El porcentaje por tramo usa la fecha de liquidación final. La deuda abierta se mide por separado, según el vencimiento oficial.</p>
    </details>
    <p>{terms||"Condición sin registrar"} · {b.deadline==null?"Plazo sin regla aprobada":
      `Plazo ${b.deadline} días · Margen hasta el día ${b.margin}`}</p>
    <p>{b.h} liquidaciones verificadas · Cada factura usa su plazo original.</p>
    {b.sample!=null?<><p>{b.sample} con plazo reconocido · Media {value(b.mean_days)} días hasta liquidar</p>
      {items.map(([label,pct])=><div key={label}>
        <span>{label} · {value(pct,"%")}</span>
        {pct!=null&&<Progress aria-label={label} value={pct}/>}
      </div>)}
      <p>{b.sample>=3?`Puntualidad proporcional ${value(b.proportional)}/100`:"Faltan liquidaciones con plazo reconocido para aplicar el factor."}</p>
    </>:<p>{b.h?"Las condiciones históricas no tienen regla aplicable.":"Sin liquidaciones completas verificadas en el ciclo."}</p>}
  </section>;
}

type Row = {behavior?:Behavior|null;internal_id:string;name:string;location:string|null;seller:string|null;route:string|null;terms:string|null;points:number|null;
  evaluated_at:string|null;evaluated_policy:Policy|null;metrics:Metrics|null;
  last_evaluation?:{score:number;evaluated_at:string}|null};
type Result = {policy:Policy;rows:Row[];total:number;matched:number;evaluated:number;average:number|null;
  bands:{band:number;count:number;exposure:number|null}[];history?:{business_day:string;policy_version:number;score:number|null}[]};

const money=new Intl.NumberFormat("es-US",{style:"currency",currency:"USD"});
const tones:Record<string,string>={excellent:"success",healthy:"success",stable:"info",watch:"warning",high:"warning",critical:"danger"};
const colors:Record<string,string>={excellent:"#047857",healthy:"#16a34a",stable:"#2563eb",watch:"#ca8a04",high:"#ea580c",critical:"#dc2626",unknown:"#64748b"};
const value=(v:number|null|undefined,suffix="")=>v==null?"—":String(v)+suffix;
const currency=(v:number|null|undefined)=>v==null?"—":money.format(v);
const bandOf=(score:number|null|undefined,policy:Policy|null|undefined)=>score==null?undefined:policy?.settings.bands.find(([min])=>score>=min);
const date=(v:string|null|undefined)=>v?new Intl.DateTimeFormat("es-US",{timeZone:"America/New_York",dateStyle:"medium"}).format(new Date(v)):"—";
const evaluationDay = (v:string) => {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return "—";
  const day=new Date(v+"T00:00:00Z");
  return Number.isFinite(day.getTime())?new Intl.DateTimeFormat("es",{dateStyle:"medium",timeZone:"UTC"}).format(day):"—";
};


async function readObservations(companyId:string,customers:string[],signal?:AbortSignal) {
  if(!supabase||!customers.length)return {};
  const request=supabase.rpc("eva_financial_observations",{c:companyId,customers});
  const {data,error}=await (signal?request.abortSignal(signal):request);
  if(error)throw error;
  return data as Record<string,FinancialObservation>;
}

function useObservations(companyId:string,customerIds:string[],revision?:string) {
  const ids=JSON.stringify(customerIds);
  const epoch=useFinancialRevision(companyId,customerIds.length>0,"invoices,openInvoices,customerBalances");
  const key=JSON.stringify([companyId,ids]);
  const [result,setResult]=useState<{key:string;rows?:Record<string,FinancialObservation>;error?:boolean}>();
  useEffect(()=>{
    const controller=new AbortController();
    void readObservations(companyId,JSON.parse(ids) as string[],controller.signal)
      .then(rows=>{if(!controller.signal.aborted)setResult({key,rows});})
      .catch(()=>{if(!controller.signal.aborted)setResult({key,error:true});});
    return ()=>controller.abort();
  },[companyId,ids,key,revision,epoch]);
  return result?.key===key?result:undefined;
}

function FinancialExposure({metrics,limited}:{metrics:FinancialObservation|null|undefined;limited:boolean}) {
  const exposure=financialExposure(metrics);
  if(!exposure)return null;
  const entries=[
    [metrics?.observed_only?"Saldo abierto observado":"Saldo abierto",currency(exposure.open)],["Saldo corriente",currency(exposure.current)],
    ["Saldo vencido",currency(exposure.overdue)],["Porcentaje vencido",value(exposure.overduePercent,"%")],
    ["Antigüedad ponderada",value(exposure.age," días")],["Facturas evaluables",value(exposure.documents)],
    ["Fecha de referencia",exposure.reference??"—"],["Confiabilidad de la fuente",exposure.source],
  ];
  return <section aria-label="Exposición financiera" className="space-y-2">
    <div className="flex flex-wrap items-center gap-2"><h4 className="text-sm font-medium">Exposición financiera</h4>
      {limited&&<Badge variant="outline">Evidencia limitada</Badge>}</div>
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">{entries.map(([label,amount])=>
      <div key={label} className="rounded-md border p-2"><dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="break-words text-sm font-medium tabular-nums">{amount}</dd></div>)}</dl>
  </section>;
}

function useScore(companyId:string,customer:string|null,state:CustomerStatus="active",page=0,search="",revision?:string): {data?:Result;error?:string}|undefined {
  const [query,setQuery]=useState<{key:string;data?:Result;error?:string}>();
  const epoch=useFinancialRevision(companyId);
  const key=JSON.stringify([companyId,customer,state,page,search]);
  useEffect(()=>{
    if(!supabase)return;
    const controller=new AbortController();
    void supabase.rpc("eva_score_read",{c:companyId,customer,state,page,search}).abortSignal(controller.signal)
      .then(({data,error})=>{
        if(!controller.signal.aborted)setQuery({key,data:error?undefined:data,error:error?(error.code||"query_failed"):undefined});
      });
    return ()=>controller.abort();
  },[key,companyId,customer,state,page,search,revision,epoch]);
  return !supabase?{error:"offline"}:query?.key===key?query:undefined;
}

function unavailableLabel(row:Row) {
  if(row.metrics?.activity_state==="inactive") return "Cliente inactivo";
  return row.metrics?.pending ? "Pendiente de actualización" : "Información insuficiente";
}

function ScoreBadge({row}:{row:Row}) {
  if(row.points==null) return <Badge variant="outline">{unavailableLabel(row)}</Badge>;
  const band=bandOf(row.points,row.evaluated_policy);
  return <Badge variant="outline" data-tone={tones[band?.[2]??""]??"neutral"}>{band?String(row.points)+" · "+band[1]+(row.metrics?.reliability==="certified"?" · Certificado":row.metrics?.reliability==="reconciled"?" · Conciliado, provisional":" · Provisional"):"Información insuficiente"}</Badge>;
}

export function ScorePolicyDialog({policy}:{policy:Policy}) {
  const [open,setOpen]=useState(false);
  const {settings}=policy;
  const ratioWeight=settings.factors.find(([id])=>id==="overdue")?.[2]??0;
  const ageWeight=settings.factors.find(([id])=>id==="age")?.[2]??0;
  const exampleWeight=ratioWeight+ageWeight;
  return <><Button variant="outline" size="icon-sm" aria-label="Cómo se calcula EVA Score" title="Cómo se calcula EVA Score" onClick={()=>setOpen(true)}><Info aria-hidden="true"/></Button>
    {open&&<SharedModal title="¿Cómo se calcula?" mobileSheet onClose={()=>setOpen(false)} className="max-h-dvh overflow-y-auto sm:max-w-2xl">
      <div className="grid gap-3 text-sm">
        <p className="m-0">EVA Score resume la salud financiera para apoyar decisiones humanas. EVA Commercial mide la importancia comercial por separado. EVA Confidence expresa cobertura verificada según la política.</p>
        <p className="m-0 text-muted-foreground">Política v{policy.version} · Vigencia {(policy.effective_at==="infinity"?"Por empresa":date(policy.effective_at))} · Ventana de {settings.months} meses · Referencia reciente de {settings.recent_days} días.</p>
        <p className="m-0">Se requieren al menos {settings.minimum_documents} facturas evaluables y {settings.minimum_coverage}% de cobertura verificada. EVA pondera los factores disponibles y divide la suma por la suma de sus pesos efectivos.</p>
        <Table><TableHeader><TableRow><TableHead>Factor</TableHead><TableHead>Peso</TableHead><TableHead>Regla</TableHead></TableRow></TableHeader>
          <TableBody>{settings.factors.map(([id,label,weight,rule])=><TableRow key={id}><TableCell>{label}</TableCell><TableCell>{weight}%</TableCell><TableCell className="min-w-40 whitespace-normal">{id==="timeliness"&&policy.version===3?"Pagos verificados por plazo de factura, margen, importe y antigüedad.":rule}</TableCell></TableRow>)}</TableBody></Table>
        <div className="flex flex-wrap gap-2">{settings.bands.map(([floor,label,tone],index)=><Badge key={tone} variant="outline" data-tone={tones[tone]}>{floor}–{index?settings.bands[index-1][0]-1:100} {label}</Badge>)}</div>
        {exampleWeight>0&&<p className="m-0">Con 80 puntos en proporción de deuda vencida y 60 en antigüedad, el cálculo ilustrativo es
          {" "}(80 × {ratioWeight} + 60 × {ageWeight}) ÷ {exampleWeight} = {Math.round((80*ratioWeight+60*ageWeight)/exampleWeight)}.
          Se publica una evaluación provisional si alcanza los mínimos de la política.</p>}
      </div>
    </SharedModal>}</>;
}

function QueryMessage({query}:{query:ReturnType<typeof useScore>}) {
  if(!query)return <Skeleton aria-label="Cargando evaluación" className="h-24 w-full"/>;
  if(query.error)return <p role="alert" className="m-0 text-sm">{query.error==="PGRST202"?"Salud financiera requiere la migración local de EVA Score.":"No se pudo consultar la evaluación con esta sesión."}</p>;
  return null;
}

function CommercialAssessment({companyId,customerId}:{companyId:string;customerId:string}) {
  const commercial=useCommercial(companyId,[customerId]);
  const evaluation=commercial?.rows?.get(customerId);
  const evaluatedAt=evaluation?.evaluated_at;
  const version=evaluation?.policy_version;
  const [details,setDetails]=useState<{key:string;data?:Awaited<ReturnType<typeof readCommercialFactors>>;error?:true}>();
  const detailKey=JSON.stringify([companyId,customerId,evaluatedAt,version]);
  const currentDetails=details?.key===detailKey?details:undefined;
  useEffect(()=>{
    if(!evaluatedAt||version==null)return;
    const controller=new AbortController();
    void readCommercialFactors(companyId,customerId,evaluatedAt,version,controller.signal)
      .then(data=>{if(!controller.signal.aborted)setDetails({key:detailKey,data});})
      .catch(()=>{if(!controller.signal.aborted)setDetails({key:detailKey,error:true});});
    return ()=>controller.abort();
  },[companyId,customerId,evaluatedAt,version,detailKey]);
  const [commercialHistory,setCommercialHistory]=useState<{
    key:string;rows?:Awaited<ReturnType<typeof readCommercialHistory>>;error?:true;
  }>();
  const historyKey=JSON.stringify([companyId,customerId]);
  const visibleHistory=commercialHistory?.key===historyKey?commercialHistory:undefined;
  async function showCommercialHistory(){
    setCommercialHistory({key:historyKey});
    try{
      const rows=await readCommercialHistory(companyId,customerId);
      setCommercialHistory({key:historyKey,rows});
    }catch{setCommercialHistory({key:historyKey,error:true});}
  }
  return <Card className="min-w-0 gap-3 p-3 shadow-none">
    <h3 className="flex items-center gap-2 font-semibold"><ChartNoAxesCombined className="size-4 shrink-0" aria-hidden="true"/>
      EVA Commercial — Importancia comercial</h3>
    <div className="flex flex-wrap items-center gap-2">
      {!commercial?<span role="status">Consultando EVA Commercial…</span>:commercial.error?<span role="alert">No se pudo consultar EVA Commercial.</span>:
        null}<CommercialMethodology compact/>
      {commercial&&!commercial.error&&<Button type="button" size="sm" variant="outline"
        disabled={!!visibleHistory&&!visibleHistory.rows&&!visibleHistory.error}
        onClick={()=>void showCommercialHistory()}>Histórico comercial</Button>}
    </div>
    {commercial&&!commercial.error&&<ScoreGauge label="Importancia comercial" score={evaluation?.score} bands={commercialBands}/>}
    {evaluation&&<>
      <p className="m-0 text-xs text-muted-foreground">Evaluado {date(evaluation.evaluated_at)} · v{evaluation.policy_version}
        {" · Período "}{evaluation.period_start} a {evaluation.period_end} (excluido)</p>
      {!currentDetails?<p role="status" className="text-sm">Consultando factores comerciales…</p>:
        currentDetails.error?<p role="alert" className="text-sm">No se pudieron consultar los factores comerciales.</p>:
        currentDetails.data?<details>
          <summary className="cursor-pointer text-sm font-medium">Factores comerciales</summary>
          <ul className="m-0 list-none divide-y divide-border p-0">
            {commercialFactors.map(([id,label])=>{
              const points=currentDetails.data?.factors[id];
              const weight=currentDetails.data?.policy_version===1?commercialProposal.weights[id]:undefined;
              return <AssessmentFactor key={id} name={label} points={points} weight={weight}
                contribution={points!=null&&weight!=null?points*weight/100:undefined}/>;
            })}
          </ul>
        </details>:<p className="text-sm text-muted-foreground">El detalle de los factores comerciales aún no está disponible.</p>}
    </>}
    {visibleHistory?.error&&<p role="alert" className="m-0 text-sm">No se pudo consultar el histórico comercial.</p>}
    {visibleHistory?.rows&&<AssessmentHistory label="Histórico comercial"
      values={visibleHistory.rows.map(item=>({day:item.period_end,score:item.score}))}/>}
  </Card>;
}

function FinancialEvolution({history}:{history:Result["history"]}){
  const usable=(history??[]).filter(point=>point.score!=null);
  const last=usable.at(-1);
  const prior=usable.slice(0,-1).reverse().find(point=>point.business_day!==last?.business_day&&point.policy_version===last?.policy_version);
  const change=last?.score!=null&&prior?.score!=null?last.score-prior.score:null;
  return <Card className="min-w-0 gap-3 p-3 shadow-none">
    <h3 className="font-semibold">Evolución financiera</h3>
    {last?<><div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span>{evaluationDay(last.business_day)} · {last.score}/100</span>
      {change!=null&&prior?<Badge variant="outline">{change>0?"+":""}{change} puntos desde {evaluationDay(prior.business_day)}</Badge>
        :<span className="text-muted-foreground">Sin otro día comparable con la misma política</span>}
    </div>
    <AssessmentHistory label="Histórico financiero" values={usable.map(item=>({day:item.business_day,score:item.score}))}/>
    </>:<p className="text-sm text-muted-foreground">Sin puntos históricos para esta ficha.</p>}
  </Card>;
}

export function FinancialScoreDetail({companyId,customerId}:{companyId:string;customerId:string}) {
  const snapshot=useCardObservation(companyId,customerId);
  const balance=snapshot?.reading?.balance;
  const query=useScore(companyId,customerId,"active",0,"",String(snapshot?.reading?.financial)+String(snapshot?.reading?.evaluated));
  const data=query?.data;
  const row=data?.rows[0];
  const policy=row?.evaluated_policy??data?.policy;
  const metrics=row?.metrics;
  const observation=useObservations(companyId,[customerId],snapshot?.reading?.financial);
  const observed=Boolean(!metrics?.pending&&metrics?.fresh&&metrics.verified);
  const factorWeights=policy?.settings.factors.reduce((sum,[id,,weight])=>sum+(observed&&metrics?.factors[id]!=null?weight:0),0)??0;
  const exposure:FinancialObservation|null|undefined=observation?.rows?.[customerId]??metrics;
  const documents=metrics?.documents??exposure?.documents;
  const minimum=metrics?.minimum_documents??policy?.settings.minimum_documents;
  const confidence=metrics?.pending?null:metrics?.confidence;
  const facts=financialExposure(exposure);
  const aging=observedDebtAging(exposure);
  return <div className={styles.assessmentGrid}>
    <CommercialAssessment companyId={companyId} customerId={customerId}/>
    <Card className="min-w-0 gap-3 p-3 shadow-none">
      <h3 className="font-semibold">Comportamiento de pagos</h3>
      {row&&policy?<PaymentBehavior b={row.behavior} terms={row.terms} bands={policy.settings.bands}/>:
        query?<p className="text-sm">No fue posible leer las liquidaciones de esta ficha.</p>:<Skeleton className="h-24 w-full"/>}
    </Card>
    <Card className="min-w-0 gap-3 p-3 shadow-none">
    <h3 className="flex items-center gap-2 font-semibold"><HeartPulse className="size-4 shrink-0" aria-hidden="true"/>
      EVA Score — Puntaje general financiero</h3>
    <QueryMessage query={query}/>
    {data&&policy&&<>
    {!row&&<p role="status">No se recibió una ficha autorizada para este cliente.</p>}
    <div className="flex flex-wrap items-center gap-2"><ScorePolicyDialog policy={policy}/>
      {row?.points!=null&&metrics?.reliability==="reconciled"&&<Badge variant="outline">Evaluación provisional</Badge>}
    </div>
    {row?.points!=null&&!metrics?.pending&&metrics?.activity_state!=="inactive"&&
      <ScoreGauge label={metrics?.reliability==="certified"?"Financiero vigente":"Financiero conciliado · provisional"} score={row?.points} bands={policy.settings.bands}/>}
    {row?.behavior&&<div className="grid gap-2 rounded-lg border p-3 text-sm">
      <h4 className="font-semibold">Evaluación integral · {date(row.behavior.checked_at)}</h4>
      {row.behavior.aligned&&row.behavior.proposed!=null&&<>
        <ScoreGauge label="Estimación provisional · método 4" score={row.behavior.proposed} bands={policy.settings.bands}/>
        <p>Confianza {value(row.behavior.coverage,"%")} · Sin efecto en alertas ni decisiones definitivas.</p>
      </>}
      <p>{reasons[row.behavior.reason]??"Evidencia en revisión"}</p>
    </div>}
    {metrics?.fresh&&metrics.zero_balance_confirmed&&<Badge variant="outline">Saldo cero confirmado</Badge>}
    {metrics?.activity_state&&<Badge variant="outline">{activityLabels[metrics.activity_state]}</Badge>}
    {row?.points==null&&row?.last_evaluation&&<p className="m-0 text-sm">
      Última evaluación histórica · {row.last_evaluation.score} puntos · {date(row.last_evaluation.evaluated_at)}
    </p>}
    {row&&row.points==null&&metrics?.pending?<p role="status">Último corte pendiente de revalidación documental.</p>:
    row&&row.points==null&&<p className="m-0 text-sm text-muted-foreground">
      {metrics?.activity_state==="inactive"
        ? "Sin compras durante tres meses calendario. Las obligaciones pendientes siguen visibles."
        : documents!=null&&minimum!=null&&documents<minimum
        ? `Hay ${documents} de ${minimum} documentos evaluables requeridos.`
        : confidence!=null&&confidence<policy.settings.minimum_coverage
          ? `La evidencia cubre el ${confidence}% de los factores; se requiere al menos el ${policy.settings.minimum_coverage}%.`
          : "Todavía no hay una evaluación registrada para la evidencia disponible."}
      {metrics?.fresh===false&&" Hace falta una captura reciente."}
      {metrics?.fresh&&metrics.verified&&metrics.open==null&&" Esta evaluación no tiene una exposición vigente confirmada. El saldo desconocido no equivale a saldo cero."}
      {metrics?.verified===false&&" Falta verificar la conciliación o el vencimiento de los documentos."}
    </p>}
    <div className="grid gap-1 text-sm">
      <span className="font-medium">EVA Confidence <strong className="tabular-nums">{value(confidence,"%")}</strong></span>
      {confidence!=null&&<Progress value={confidence} aria-label="Cobertura de factores financieros"/>}
      <span className="text-xs text-muted-foreground">
        {policy.settings.factors.filter(([id])=>metrics?.factors[id]!=null).length} de {policy.settings.factors.length} factores registrados · {observed?"evidencia observada":"evidencia pendiente de actualización"}.
      </span>
    </div>
    <dl className="m-0 grid gap-1 text-xs text-muted-foreground">
      <div><dt className="inline font-medium">Período evaluado </dt><dd className="m-0 inline">
        {metrics?.period_start&&metrics.period_end?`${evaluationDay(metrics.period_start)} – ${evaluationDay(metrics.period_end)}`:"Sin período registrado"}
      </dd></div>
      <div><dt className="inline font-medium">Última evaluación </dt><dd className="m-0 inline">{date(row?.evaluated_at)} · Política v{policy.version}</dd></div>
      <div><dt className="inline font-medium">Documentos evaluables </dt><dd className="m-0 inline">{value(metrics?.documents??documents)}</dd></div>
      {metrics?.history_documents!=null&&<div><dt className="inline font-medium">Liquidaciones verificadas en el período </dt><dd className="m-0 inline">{metrics.history_documents}</dd></div>}
      <div><dt className="inline font-medium">Cobertura </dt><dd className="m-0 inline">
        {row?.points!=null?(metrics?.reliability==="certified"?"Evaluación vigente":"Conciliada · provisional"):row?unavailableLabel(row):"Sin evaluación registrada"}
      </dd></div>
    </dl>
    <details><summary className="cursor-pointer text-sm font-medium">Factores financieros</summary>
      <ul className="m-0 list-none divide-y divide-border p-0">{policy.settings.factors.map(([id,label,weight,description])=>{
        const points=observed?metrics?.factors[id]:null;
        return <AssessmentFactor key={id} name={label} points={points} weight={weight} description={description}
          contribution={points!=null&&factorWeights>0&&row?.points!=null?points*weight/factorWeights:undefined}/>;
      })}</ul>
    </details>

    </>}
    </Card>
    {row&&<FinancialEvolution history={data?.history}/>}
    <Card className={`min-w-0 gap-3 p-3 shadow-none ${styles.assessmentFull}`}>
      <h3 className="font-semibold">Exposición financiera observada</h3>
      {row?.behavior?.aligned&&row.behavior.amount!=null&&<p className="text-sm tabular-nums">
        Saldo de cuenta {currency(row.behavior.amount)} · {date(row.behavior.checked_at)}
        {row.behavior.opened!=null&&` · ${row.behavior.opened} abiertas · ${row.behavior.expired??"—"} vencidas`}
      </p>}
      {balance?.value!=null&&<p className="text-sm">Saldo registrado en Customer Balances · {balance.value.toLocaleString("es-US",{minimumFractionDigits:2,maximumFractionDigits:2})} · Último cambio {date(balance.updated)} · Observación sin confirmar conciliación</p>}
      {snapshot?.error&&<p role="status">No se pudo actualizar la lectura de saldos.</p>}
      {!facts&&!observation?.error&&observation&&<p>Sin desglose verificable de facturas abiertas. La exposición permanece pendiente.</p>}
      <FinancialExposure metrics={exposure} limited={row?.points==null}/>
      {metrics?.older_open_documents!=null&&metrics.older_open_documents>0&&<p className="m-0 text-xs text-muted-foreground">
        La exposición incluye {metrics.older_open_documents} {metrics.older_open_documents===1?"obligación anterior al período":"obligaciones anteriores al período"}.
      </p>}
      {exposure?.open_count!=null&&<p className="m-0 text-xs text-muted-foreground">
        Facturas abiertas {exposure.open_count} · Facturas vencidas confirmadas {exposure.overdue_count??"—"}
      </p>}
      {aging&&facts&&<figure className="m-0 grid gap-2">
        <figcaption className="text-sm font-medium">Antigüedad del saldo abierto</figcaption>
        <ol className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2">
          {aging.map(({label,amount},index)=><li className="grid gap-1" key={label}>
            <div className="flex justify-between gap-2 text-xs"><span>{label}</span>
              <span className="tabular-nums">{currency(amount)}</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <div className={index===0?"h-full bg-blue-500":index===6?"h-full bg-muted-foreground":"h-full bg-red-500"}
                style={{width:`${facts.open>0?100*amount/facts.open:0}%`}}/>
            </div>
          </li>)}
        </ol>
      </figure>}

      {observation?.error&&!financialExposure(metrics)&&<p role="status" className="text-sm text-muted-foreground">Exposición observada no disponible.</p>}
    </Card>
    {facts&&<Card className={`min-w-0 gap-2 p-3 shadow-none ${styles.assessmentFull}`}>
      <h3 className="font-semibold">Análisis EVA</h3>
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <div><h4 className="text-xs font-medium text-muted-foreground">Hechos observados</h4>
          <p>Saldo abierto de {currency(facts.open)}.
            {facts.overdue==null ? " El vencimiento del saldo no está confirmado."
              : facts.overdue>0 ? ` ${currency(facts.overdue)} vencidos${facts.overduePercent!=null?` (${facts.overduePercent}%)`:""}${facts.age!=null?`, con ${facts.age} días de atraso ponderado`:""}.`
                : " No hay saldo vencido en la captura."}</p>
        </div>
        <div><h4 className="text-xs font-medium text-muted-foreground">Acción sugerida</h4>
          <p>{facts.overdue!=null&&facts.overdue>0 ? "Revisar las facturas vencidas y confirmar las aplicaciones registradas."
            : facts.overdue==null ? "Consultar las fechas de vencimiento que faltan antes de interpretar la exposición."
              : "Consultar el detalle de las facturas y las aplicaciones disponibles."}</p>
        </div>
      </div>
    </Card>}
  </div>;
}

type MatrixPage={matched:number;rows:MatrixPoint[]};

type MatrixFilters=Record<string,string|number>;
async function readMatrix(companyId:string,state:CustomerStatus,search:string,page:number,filter:string,opts:MatrixFilters,signal?:AbortSignal){
  if(!supabase)throw new Error("La consulta no está disponible.");
  const request=supabase.rpc("eva_commercial_matrix_filtered",{c:companyId,state,search,page,risk_filter:filter,opts});
  const {data,error}=await (signal?request.abortSignal(signal):request);
  if(error)throw error;
  return data as MatrixPage;
}

function CommercialMatrixPanel({companyId,state,search,onOpen}:{companyId:string;state:CustomerStatus;search:string;onOpen:(id:string)=>void}){
  const [filter,setFilter]=useState("Todos");
  const [opts,setOpts]=useState<MatrixFilters>({});
  const [page,setPage]=useState(0);
  const [commercialTotal,setCommercialTotal]=useState<number>();
  const [result,setResult]=useState<{key:string;data?:MatrixPage;error?:boolean}>();
  const key=JSON.stringify([companyId,state,search,page,filter,opts]);
  useEffect(()=>{
    const controller=new AbortController();
    void readMatrix(companyId,state,search,page,filter,opts,controller.signal)
      .then(data=>{
        if(controller.signal.aborted)return;
        setResult({key,data});
        if(filter==="Todos")setCommercialTotal(data.matched);
      })
      .catch(()=>{if(!controller.signal.aborted)setResult({key,error:true});});
    return ()=>controller.abort();
  },[companyId,state,search,page,filter,opts,key]);
  const current=result?.key===key?result:undefined;
  const data=current?.data;
  const observations=useObservations(companyId,data?.rows.map(point=>point.id)??[]);
  async function loadExposure(ids:string[]){
    const rows:Record<string,FinancialObservation>={};
    for(let offset=0;offset<ids.length;offset+=100){
      Object.assign(rows,await readObservations(companyId,ids.slice(offset,offset+100)));
    }
    return rows;
  }
  async function loadAll(){
    if(!data)throw new Error("La matriz no está disponible.");
    const rows=new Map<string,MatrixPoint>();
    for(let index=0;index<Math.ceil(data.matched/100);index++){
      const batch=await readMatrix(companyId,state,search,index,filter,opts);
      if(batch.matched!==data.matched)throw new Error("La matriz cambió durante la exportación.");
      for(const row of batch.rows)rows.set(row.id,row);
    }
    if(rows.size!==data.matched)throw new Error("La matriz cambió durante la exportación.");
    return [...rows.values()];
  }
  return <div className="grid gap-2 min-w-0">
    <Card className="gap-1 p-3 shadow-none">
      <h3 className="m-0 flex items-center gap-2 text-sm font-semibold"><ChartNoAxesCombined className="size-4" aria-hidden="true"/>EVA Commercial — Importancia comercial</h3>
      <span className="text-xs text-muted-foreground">Clientes con evaluación comercial en el filtro</span>
      <strong className="tabular-nums">{commercialTotal??"—"}</strong>
    </Card>
    <details className="rounded-md border border-border px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium">Filtros de la matriz{Object.keys(opts).length>0&&" · Activos"}</summary>
      <form className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3" onSubmit={event=>{
        event.preventDefault();
        const form=new FormData(event.currentTarget);
        const next:MatrixFilters={};
        for(const name of ["seller","route","location","activityState"]){
          const value=String(form.get(name)??"").trim();
          if(value)next[name]=value;
        }
        for(const name of ["commercialMin","commercialMax","scoreMin","scoreMax","confidenceMin"]){
          const value=String(form.get(name)??"").trim();
          if(value&&Number.isInteger(Number(value))) next[name]=Number(value);
        }
        setOpts(next);setPage(0);
      }} onReset={()=>{setOpts({});setPage(0);}}>
        {([["seller","Vendedor"],["route","Ruta"],["location","Locación"]] as const).map(([name,label])=>
          <label key={name} className="grid gap-1 text-xs">{label}<Input name={name} maxLength={120}/></label>)}
        {([["commercialMin","EVA Commercial mínimo"],["commercialMax","EVA Commercial máximo"],
          ["scoreMin","EVA Score mínimo"],["scoreMax","EVA Score máximo"],["confidenceMin","Confianza mínima (%)"]] as const).map(([name,label])=>
          <label key={name} className="grid gap-1 text-xs">{label}<Input name={name} type="number" min="0" max="100" step="1"/></label>)}
        <label className="grid gap-1 text-xs">Actividad financiera
          <select name="activityState" className="h-9 rounded-md border border-input bg-background px-2">
            <option value="">Todos los estados</option>
            {Object.entries(activityLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button type="submit" size="sm">Aplicar filtros</Button>
          <Button type="reset" size="sm" variant="outline">Restablecer</Button>
        </div>
      </form>
    </details>
    {!current&&<p role="status">Consultando matriz comercial…</p>}
    {current?.error&&<p role="alert">No se pudo consultar la matriz comercial.</p>}
    {data&&<CustomerRiskMatrix points={data.rows} onOpen={onOpen} loadAll={loadAll} filter={filter}
      observations={observations?.rows} loadExposure={loadExposure}
      setFilter={value=>{setPage(0);setFilter(value);}}/>}
    {data&&<RecordPagination page={page} hasNext={(page+1)*100<data.matched} onChange={setPage}/>}
  </div>;
}

type ScoreAlert = {customer_id:string;customer_name:string;event_type:string;created_at:string};

function ScoreAlerts({companyId,onOpenCustomer}:{companyId:string;onOpenCustomer:(id:string)=>void}) {
  const [result,setResult]=useState<{rows?:ScoreAlert[];error?:boolean}>();
  useEffect(()=>{
    if(!supabase)return;
    const request=new AbortController();
    void supabase.rpc("eva_score_v2_inbox",{c:companyId}).abortSignal(request.signal).then(({data,error})=>{
      if(!request.signal.aborted)setResult({rows:error?undefined:data,error:Boolean(error)});
    });
    return ()=>request.abort();
  },[companyId]);
  if(!result)return null;
  if(result.error)return <p role="alert" className="m-0 text-sm text-destructive">No se pudieron consultar los avisos de puntaje.</p>;
  if(!result.rows?.length)return null;
  return <details className="rounded-md border px-3 py-2">
    <summary className="cursor-pointer text-sm font-medium">Avisos de cambios de puntaje ({result.rows.length})</summary>
    <ul className="m-0 grid list-none gap-1 p-0">
      {result.rows.map(alert=><li key={alert.customer_id+alert.event_type+alert.created_at} className="flex flex-wrap items-center gap-2">
        <Button variant="link" className="px-0" onClick={()=>onOpenCustomer(alert.customer_id)}>{alert.customer_name}</Button>
        <Badge variant="outline" data-tone={alert.event_type==="deterioro"?"danger":"success"}>{alert.event_type}</Badge>
        <time className="text-xs text-muted-foreground" dateTime={alert.created_at}>{date(alert.created_at)}</time>
      </li>)}
    </ul>
  </details>;
}


export function FinancialScoreDashboard({companyId,onOpenCustomer}:{companyId:string;onOpenCustomer:(id:string)=>void}) {
  const [state,setState]=useState<CustomerStatus>("all");
  const [input,setInput]=useState("");
  const [search,setSearch]=useState("");
  const [page,setPage]=useState(0);
  const [selected,setSelected]=useState<Row>();
  const [exporting,setExporting]=useState(false);
  const [exportError,setExportError]=useState(false);
  const query=useScore(companyId,null,state,page,search);
  const data=query?.data;
  const observations=useObservations(companyId,data?.rows.map(row=>row.internal_id)??[]);
  const slices=data?.bands?.map(item=>{
    const band=data.policy.settings.bands.find(([minimum])=>minimum===item.band);
    return {...item,name:band?.[1]??"Información insuficiente",color:colors[band?.[2]??"unknown"]};
  })??[];
  async function readAllFilteredRows(){
    if(!supabase||!data)throw new Error("La consulta no está disponible.");
    const requested={c:companyId,customer:null,state,search};
    const rows=new Map<string,Row>();
    for(let index=0;index<Math.ceil(data.matched/25);index++){
      const response=await supabase.rpc("eva_score_read",{...requested,page:index});
      if(response.error)throw response.error;
      const result=response.data as Result;
      if(result.matched!==data.matched)throw new Error("La cartera cambió durante la exportación.");
      for(const row of result.rows)rows.set(row.internal_id,row);
    }
    if(rows.size!==data.matched)throw new Error("La cartera cambió durante la exportación.");
    return [...rows.values()];
  }
  async function exportResults(){
    if(!supabase||!data||exporting)return;
    setExporting(true);setExportError(false);
    try {
      const rows=[["Cliente","EVA Score","Clasificación","EVA Confidence (%)","Saldo abierto","Saldo corriente","Saldo vencido","Porcentaje vencido","Antigüedad ponderada","Facturas evaluables","Fecha de referencia","Confiabilidad de la fuente","Vendedor","Ruta","Locación","Política","Inicio del período","Fin del período"]];
      const typed:(string|number|null)[][]=[...rows];
      const filtered=await readAllFilteredRows();
      for(let offset=0;offset<filtered.length;offset+=100){
       const batch=filtered.slice(offset,offset+100);
       const observed=await readObservations(companyId,batch.map(row=>row.internal_id));
       for(const row of batch){
        const exposure=financialExposure(observed[row.internal_id]??row.metrics);
        typed.push([row.name,row.points,bandOf(row.points,row.evaluated_policy)?.[1]??unavailableLabel(row),
          row.metrics?.pending?null:row.metrics?.confidence??null,exposure?.open??null,exposure?.current??null,exposure?.overdue??null,
          exposure?.overduePercent??null,exposure?.age??null,exposure?.documents??null,exposure?.reference??null,
          exposure?.source??null,row.seller,row.route,row.location,row.evaluated_policy?.version??null,row.metrics?.period_start??null,row.metrics?.period_end??null,
          activityLabels[row.metrics?.activity_state??""]??null,row.metrics?.first_purchase??null,row.metrics?.last_purchase??null]);
      }
      }
      const workbook=await tableWorkbook([{title:"Salud financiera",rows:typed}]);
      downloadChartFile(new Blob([workbook],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),"eva-salud-financiera.xlsx");
    }catch{setExportError(true);}finally{setExporting(false);}
  }
  return <section aria-label="Salud de clientes" className="grid min-w-0 gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="m-0 flex items-center gap-2 text-base font-semibold"><HeartPulse className="size-4"/>Salud de clientes</h2>
    </div>
    <form className="flex flex-wrap items-end gap-2" onSubmit={event=>{event.preventDefault();setPage(0);setSearch(input.trim());}}>
      <CustomerStatusFilter value={state} onChange={next=>{setState(next);setPage(0);}}/>
      <Input aria-label="Buscar cliente, vendedor, ruta o locación" className="w-full sm:w-64" value={input} onChange={event=>setInput(event.target.value)} maxLength={120} placeholder="Cliente, vendedor, ruta o locación"/>
      <Button variant="outline">Buscar</Button><Button type="button" variant="outline" disabled={!data?.matched||exporting} onClick={()=>void exportResults()}><Download/>{exporting?<OpsLoader>Exportando…</OpsLoader>:"Exportar XLSX"}</Button>
    </form>
    {exportError&&<p role="alert">No se pudo completar la exportación.</p>}
    <CommercialMatrixPanel key={JSON.stringify([companyId,state,search])} companyId={companyId} state={state} search={search} onOpen={onOpenCustomer}/>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="m-0 flex items-center gap-2 text-sm font-semibold"><HeartPulse className="size-4" aria-hidden="true"/>EVA Score — Salud financiera</h3>
      {data&&<ScorePolicyDialog policy={data.policy}/>}
    </div>
    <QueryMessage query={query}/>
    {data?.policy.version===2&&<ScoreAlerts key={companyId} companyId={companyId} onOpenCustomer={onOpenCustomer}/>}
    {observations?.error&&<p role="status" className="text-sm text-muted-foreground">Exposicion observada no disponible.</p>}
    {data&&<>
      {data.evaluated<data.matched&&<p className="m-0 text-sm text-muted-foreground">Los clientes con información insuficiente tienen la evaluación pendiente de información financiera verificable.</p>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[["Promedio EVA Score",value(data.average)],["Evaluados",data.evaluated],["En el filtro",data.matched],["Clientes autorizados",data.total]].map(([label,number])=>
          <Card key={label} className="gap-1 p-3 shadow-none"><span className="text-xs text-muted-foreground">{label}</span><strong className="tabular-nums">{number}</strong></Card>)}
      </div>
      {!!slices.length&&<Card className="min-w-0 gap-2 py-3 shadow-none"><CardContent className="grid min-w-0 gap-2 md:grid-cols-2">
        <ChartContainer className="mx-auto h-48 w-full min-w-0 max-w-sm aspect-auto" config={{ count:{label:"Clientes"} }}>
          <PieChart><ChartTooltip content={<ChartTooltipContent/>}/><Pie data={slices} dataKey="count" nameKey="name" innerRadius="59%" outerRadius="81%">
            {slices.map(item=><Cell key={item.band} fill={item.color}/>)}
          </Pie></PieChart>
        </ChartContainer>
        <Table><TableHeader><TableRow><TableHead>Clasificación</TableHead><TableHead className="text-right">Clientes</TableHead><TableHead className="text-right">Saldo observado</TableHead></TableRow></TableHeader>
          <TableBody>{slices.map(item=><TableRow key={item.band}><TableCell>{item.name}</TableCell><TableCell className="text-right tabular-nums">{item.count}</TableCell>
            <TableCell className="text-right tabular-nums">{currency(item.exposure)}</TableCell></TableRow>)}</TableBody></Table>
      </CardContent></Card>}
      <Card className="min-w-0 gap-2 p-2 shadow-none">
        {!data.rows.length?<p role="status" className="m-0 px-2 py-3 text-sm">No hay clientes para estos filtros.</p>:
        <>
        <ul className="m-0 list-none divide-y divide-border p-0 md:hidden">{data.rows.map(row=><li key={row.internal_id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2">
          <div className="min-w-0 space-y-1"><p className="m-0 break-words text-sm font-medium">{row.name}</p>
            <ScoreBadge row={row}/><p className="m-0 break-words text-xs text-muted-foreground">{row.route||row.location||"—"} · {currency(financialExposure(observations?.rows?.[row.internal_id]??row.metrics)?.open)}</p></div>
          <Button variant="ghost" size="icon" aria-label={"Abrir evaluación de "+row.name} onClick={()=>setSelected(row)}><Eye/></Button>
        </li>)}</ul>
        <div className="hidden min-w-0 [contain:inline-size] md:block"><Table><TableHeader><TableRow>{["Cliente","EVA Score","Confidence","Saldo abierto","Saldo corriente","Saldo vencido","% vencido","Atraso","Facturas","Referencia","Fuente","Términos","Vendedor / Ruta","Locación","Evaluado","Acciones"].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{data.rows.map(row=>{const exposure=financialExposure(observations?.rows?.[row.internal_id]??row.metrics);return <TableRow key={row.internal_id}><TableCell>{row.name}</TableCell><TableCell><ScoreBadge row={row}/></TableCell>
            <TableCell>{value(row.metrics?.pending?null:row.metrics?.confidence,"%")}</TableCell>
            <TableCell className="text-right tabular-nums">{currency(exposure?.open)}</TableCell><TableCell className="text-right tabular-nums">{currency(exposure?.current)}</TableCell>
            <TableCell className="text-right tabular-nums">{currency(exposure?.overdue)}</TableCell><TableCell>{value(exposure?.overduePercent,"%")}</TableCell>
            <TableCell>{value(exposure?.age," días")}</TableCell><TableCell>{value(exposure?.documents)}</TableCell>
            <TableCell>{exposure?.reference??value(null)}</TableCell><TableCell>{exposure?.source??value(null)}</TableCell><TableCell>{row.terms||"—"}</TableCell>
            <TableCell>{row.seller?.trim().split(/\s+/)[0]||"—"}<small className="block text-muted-foreground">{row.route}</small></TableCell><TableCell>{row.location||"—"}</TableCell>
            <TableCell>{date(row.evaluated_at)}</TableCell><TableCell><Button variant="ghost" size="icon" aria-label={"Abrir evaluación de "+row.name} onClick={()=>setSelected(row)}><Eye/></Button></TableCell>
          </TableRow>;})}</TableBody></Table></div></>}
        <RecordPagination page={page} hasNext={(page+1)*25<data.matched} onChange={setPage}/>
      </Card>
    </>}
    {selected&&<SharedModal title={"Evaluación del cliente · "+selected.name} mobileSheet onClose={()=>setSelected(undefined)} className="max-h-dvh overflow-y-auto sm:max-w-3xl">
      <FinancialScoreDetail companyId={companyId} customerId={selected.internal_id}/>
    </SharedModal>}
  </section>;
}
