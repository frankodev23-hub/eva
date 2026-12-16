export const commercialProposal = Object.freeze({
  version:"commercial-2026-12-draft",
  minimumCoveredDays:365,
  minimumFactors:8,
  approved:false,
  weights:Object.freeze({volume:25,frequency:15,continuity:15,tenure:10,growth:10,share:10,trend:5,recency:10}),
});

type Factor=keyof typeof commercialProposal.weights;
export type CommercialPolicy = {
  approved:boolean;version:string;minimumCoveredDays:number;minimumFactors:number;
  weights:Record<Factor,number>;
};
export type CommercialSignals = {
  coveredDays:number; sameScope:boolean; comparablePeriods:boolean;
  yearMinor:bigint|null; cohortP90Minor:bigint|null; cohortSalesMinor:bigint|null; targetShareBps:number|null;
  invoices:number|null; frequencyTarget:number|null; activeMonths:number|null; tenureDays:number|null;
  recent90Minor:bigint|null; priorYear90Minor:bigint|null; preceding90Minor:bigint|null; daysSincePurchase:number|null;
};
const clamp=(value:number)=>Math.max(0,Math.min(100,value));
const nonnegative=(value:number|null):value is number=>value!=null&&Number.isSafeInteger(value)&&value>=0;
function ratio(value:bigint|null,base:bigint|null){
  if(value==null||base==null||base<=BigInt(0)||value<BigInt(0))return null;
  const percent=(value*BigInt(10000))/base;
  return Number(percent>BigInt(10000)?BigInt(10000):percent)/100;
}
function growth(current:bigint|null,reference:bigint|null){
  if(current==null||reference==null||reference<=BigInt(0)||current<BigInt(0))return null;
  const relative=(current*BigInt(5000))/reference;
  return clamp(Number(relative>BigInt(10000)?BigInt(10000):relative)/100);
}
function numericRatio(value:number|null,denominator:number|null){
  return nonnegative(value)&&nonnegative(denominator)&&denominator>0?clamp(value/denominator*100):null;
}

export function evaluateCommercial(signals:CommercialSignals,policy:CommercialPolicy=commercialProposal){
  const weights=policy.weights;
  if(Object.keys(commercialProposal.weights).length!==Object.keys(weights).length||
     Object.keys(commercialProposal.weights).some(key=>!Number.isInteger(weights[key as Factor])||weights[key as Factor]<0)||
     Object.values(weights).reduce((sum,value)=>sum+value,0)!==100||
     !Number.isInteger(policy.minimumFactors)||policy.minimumFactors<1||policy.minimumFactors>8||
     !Number.isInteger(policy.minimumCoveredDays)||policy.minimumCoveredDays<365)throw new Error("Política comercial inválida.");
  const targetBps=signals.targetShareBps;
  const scaledShare=signals.yearMinor!=null&&nonnegative(targetBps)&&targetBps<=10000&&targetBps>0&&
    signals.cohortSalesMinor!=null&&signals.yearMinor<=signals.cohortSalesMinor?
    ratio(signals.yearMinor*BigInt(10000),signals.cohortSalesMinor*BigInt(targetBps)):null;
  const factors:Record<Factor,number|null>={
    volume:ratio(signals.yearMinor,signals.cohortP90Minor),
    frequency:numericRatio(signals.invoices,signals.frequencyTarget),
    continuity:nonnegative(signals.activeMonths)&&signals.activeMonths<=12?numericRatio(signals.activeMonths,12):null,
    tenure:numericRatio(signals.tenureDays,730),
    growth:signals.comparablePeriods?growth(signals.recent90Minor,signals.priorYear90Minor):null,
    share:scaledShare,
    trend:signals.comparablePeriods?growth(signals.recent90Minor,signals.preceding90Minor):null,
    recency:nonnegative(signals.daysSincePurchase)?clamp(100-signals.daysSincePurchase/180*100):null,
  };
  const usable=(Object.keys(factors) as Factor[]).filter(key=>factors[key]!=null&&weights[key]>0);
  const coverage=usable.reduce((weight,key)=>weight+weights[key],0);
  const sufficient=signals.sameScope&&nonnegative(signals.coveredDays)&&signals.coveredDays>=policy.minimumCoveredDays&&
    nonnegative(signals.tenureDays)&&signals.tenureDays>=policy.minimumCoveredDays&&
    usable.length>=policy.minimumFactors&&coverage>=80;
  const preview=sufficient?Math.round(usable.reduce((sum,key)=>sum+factors[key]!*weights[key],0)/coverage):null;
  return {score:policy.approved?preview:null,preview,coverage,factors,version:policy.version,
    missing:(Object.keys(factors) as Factor[]).filter(key=>factors[key]==null)};
}

export const commercialBands=[
  [90,"Estratégico","violet"],[75,"Alto valor comercial","indigo"],
  [60,"Consolidado","sky"],[40,"En desarrollo","cyan"],
  [20,"Baja actividad","slate"],[0,"Actividad reducida","zinc"],
] as const;

export function commercialBand(score:number|null){
  return score!=null&&Number.isFinite(score)&&score>=0&&score<=100?
    commercialBands.find(([minimum])=>score>=minimum)??null:null;
}

export function previewNewCommercial(input:{
  coveredDays:number;accountDays:number;completeObservedWindow:boolean;sameScope:boolean;
  invoices:number;activeMonths:number;observableMonths:number;daysSincePurchase:number;
  salesMinor:bigint;cohortP90Minor:bigint|null;cohortSalesMinor:bigint|null;
}){
  const {accountDays,coveredDays,activeMonths,observableMonths}=input;
  const factors={
    volume:ratio(input.salesMinor,input.cohortP90Minor),
    frequency:numericRatio(input.invoices,24),
    continuity:numericRatio(activeMonths,observableMonths),
    share:input.cohortSalesMinor!=null&&input.salesMinor<=input.cohortSalesMinor?
      ratio(input.salesMinor*BigInt(50),input.cohortSalesMinor):null,
    recency:nonnegative(input.daysSincePurchase)&&input.daysSincePurchase<coveredDays?
      clamp(100-input.daysSincePurchase/180*100):null,
  };
  const weights=commercialProposal.weights;
  const usable=(Object.keys(factors) as (keyof typeof factors)[]).filter(key=>factors[key]!=null);
  const coverage=usable.reduce((sum,key)=>sum+weights[key],0);
  const sufficient=input.completeObservedWindow&&input.sameScope&&nonnegative(accountDays)&&
    accountDays===coveredDays&&coveredDays>=90&&coveredDays<365&&input.salesMinor>BigInt(0)&&
    nonnegative(input.invoices)&&input.invoices>=5&&activeMonths>=3&&activeMonths<=observableMonths&&
    observableMonths<=13&&usable.length===5;
  const preview=sufficient?Math.round(usable.reduce((sum,key)=>sum+weights[key]*factors[key]!,0)/coverage):null;
  return {preview,score:null,coverage,factors,coveredDays,status:preview==null?"insufficient":"provisional"} as const;
}

export type HealthSnapshot = {
  companyId:string; customerId:string; evaluatedOn:string; periodDays:number; scopeKey:string; policyVersion:string;
  reliability:"provisional"|"reconciled"|"certified"; coverage:number; factorKeys:string[]; factors:Record<string,number|null>;
  score:number|null; overdueMinor:bigint|null; verifiedIncidentIds:string[];
};

export function permitsFinancialRating(evidence:{
  reliability:HealthSnapshot["reliability"];documents:number;coverage:number;fresh:boolean;originalDueDatesVerified:boolean;
  reconciliationVerified?:boolean;
},policy:{approved:boolean;allowReconciledProvisional:boolean;minimumDocuments:number;minimumCoverage:number}) {
  return policy.approved&&policy.minimumDocuments>=5&&policy.minimumCoverage>=35&&evidence.fresh&&
    evidence.originalDueDatesVerified&&Number.isInteger(evidence.documents)&&evidence.documents>=policy.minimumDocuments&&
    Number.isFinite(evidence.coverage)&&evidence.coverage>=policy.minimumCoverage&&evidence.coverage<=100&&
    (evidence.reliability==="certified"||(evidence.reliability==="reconciled"&&policy.allowReconciledProvisional&&
      evidence.reconciliationVerified===true));
}

export const financialPolicyV2Draft=Object.freeze({
  version:2,approved:false,allowReconciledProvisional:true,minimumDocuments:5,minimumCoverage:35,
});

// Each field comes from the server verifier for the same run and publication.
export function verifiedReconciliation(evidence:{
  runId:string;publicationRunId:string;detailKeysAndAmountsMatch:boolean;
  controlsStableAndReconciled:boolean;uniqueKeysAndSourceTotalVerified:boolean;
  baseCurrencyAndMonetaryBasisVerified:boolean;noUnexplainedAbsencesOrChanges:boolean;
}){
  return Boolean(evidence.runId)&&evidence.runId===evidence.publicationRunId&&
    evidence.detailKeysAndAmountsMatch&&evidence.controlsStableAndReconciled&&
    evidence.uniqueKeysAndSourceTotalVerified&&evidence.baseCurrencyAndMonetaryBasisVerified&&
    evidence.noUnexplainedAbsencesOrChanges;
}

function comparable(a:HealthSnapshot,b:HealthSnapshot){
  const earlier=Date.parse(a.evaluatedOn),later=Date.parse(b.evaluatedOn);
  return a.companyId===b.companyId&&a.customerId===b.customerId&&a.scopeKey===b.scopeKey&&
    a.policyVersion===b.policyVersion&&a.periodDays===b.periodDays&&a.periodDays>0&&
    a.reliability!=="provisional"&&a.reliability===b.reliability&&a.coverage===b.coverage&&a.coverage>0&&a.coverage<=100&&
    [...new Set(a.factorKeys)].sort().join(",")===[...new Set(b.factorKeys)].sort().join(",")&&
    Number.isFinite(earlier)&&Number.isFinite(later)&&earlier<later;
}

export function financialChanges(previous:HealthSnapshot,current:HealthSnapshot,minimumPoints:number,minimumOverdueMinor:bigint){
  if(!Number.isFinite(minimumPoints)||minimumPoints<=0||minimumOverdueMinor<=BigInt(0)||!comparable(previous,current))return [];
  const alerts:("deterioro"|"recuperación"|"deuda vencida"|"incidencia verificada")[]=[];
  if(previous.score!=null&&current.score!=null&&previous.score>=0&&previous.score<=100&&current.score>=0&&current.score<=100){
    const change=current.score-previous.score;
    if(change<=-minimumPoints)alerts.push("deterioro");
    if(change>=minimumPoints)alerts.push("recuperación");
  }
  if(current.overdueMinor!=null&&previous.overdueMinor!=null&&previous.overdueMinor>=BigInt(0)&&current.overdueMinor-previous.overdueMinor>=minimumOverdueMinor)
    alerts.push("deuda vencida");
  const before=new Set(previous.verifiedIncidentIds);
  if(current.verifiedIncidentIds.some(id=>id&&!before.has(id)))alerts.push("incidencia verificada");
  return alerts;
}

type RunSnapshot=HealthSnapshot & {sourceRunId:string};
type AlertGrant={
  userId:string;companyId:string;scopeKey:string;customerId:string;
  role:"admin"|"receivables"|"general_sales"|"seller"|"driver";
};

// Grants must resolve effective role, locación and cartera on the server.
export function stageFinancialAlerts(previous:RunSnapshot,current:RunSnapshot,grants:readonly AlertGrant[],
  existingKeys:ReadonlySet<string>,thresholds:{points:number;overdueMinor:bigint}){
  if(!previous.sourceRunId||!current.sourceRunId||previous.sourceRunId===current.sourceRunId)return [];
  const changes=financialChanges(previous,current,thresholds.points,thresholds.overdueMinor);
  const seen=new Set(existingKeys);
  return grants.flatMap(grant=>{
    if(!grant.userId||grant.role==="driver"||grant.companyId!==current.companyId||
      grant.scopeKey!==current.scopeKey||grant.customerId!==current.customerId)return [];
    return changes.flatMap(type=>{
      const key=JSON.stringify([current.companyId,current.customerId,current.policyVersion,
        current.sourceRunId,type,grant.userId]);
      if(seen.has(key))return [];
      seen.add(key);
      return [{key,type,userId:grant.userId,previousRunId:previous.sourceRunId,currentRunId:current.sourceRunId}];
    });
  });
}

export function matrixSegment(commercial:number|null,score:number|null):"Estratégico saludable"|"Estratégico en riesgo"|"Seguimiento"|null {
  if(commercial==null||score==null||![commercial,score].every(value=>Number.isFinite(value)&&value>=0&&value<=100))return null;
  if(commercial>=75&&score>=75)return "Estratégico saludable";
  if(commercial>=75&&score<60)return "Estratégico en riesgo";
  return "Seguimiento";
}

export const financialActivityLabels:Record<string,string>={new:"Cliente nuevo",active:"Cliente activo",
  reactivated:"Cliente reactivado",inactive:"Cliente inactivo",insufficient:"Información insuficiente"};

export type MatrixPoint={id:string;name:string;score:number|null;commercial:number;pending?:boolean;
  confidence?:number|null;seller?:string|null;route?:string|null;location?:string|null;
  evaluated_at?:string|null;reliability?:string|null;period_start?:string|null;period_end?:string|null;
  activity_state?:string|null;first_purchase?:string|null;last_purchase?:string|null};
export const unknownFinancialRisk="Pendiente de evaluación financiera";

export function filterMatrixPoints(points:MatrixPoint[],filter:string){
  return points
    .map(point=>({...point,segment:matrixSegment(point.commercial,point.score)??unknownFinancialRisk}))
    .filter(point=>filter==="Todos"||point.segment===filter);
}

export function matrixExportRows(points:MatrixPoint[],filter:string){
  return [["Cliente","EVA Commercial","EVA Score","Segmento"],
    ...filterMatrixPoints(points,filter).map(point=>[point.name,point.commercial,point.score,point.segment])];
}
