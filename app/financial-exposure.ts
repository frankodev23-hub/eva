export type FinancialObservation = {
  fresh: boolean;
  open: number | null;
  overdue: number | null;
  missing_due: number;
  age: number | null;
  documents: number;
  period_end: string;
  observed_only?: boolean;
  reliability?: "provisional" | "reconciled" | "certified";
};

export function financialExposure(metrics:FinancialObservation|null|undefined) {
  if(!metrics?.fresh||metrics.open==null||!Number.isFinite(metrics.open)||metrics.open<0)return null;
  const open=metrics.open;
  const overdue=metrics.missing_due===0&&metrics.overdue!=null&&Number.isFinite(metrics.overdue)
    &&metrics.overdue>=0&&metrics.overdue<=open?metrics.overdue:null;
  return {
    open,overdue,current:overdue==null?null:Math.round((open-overdue)*100)/100,
    overduePercent:overdue==null||open===0?null:Math.round(overdue/open*10000)/100,
    age:overdue!=null&&overdue>0&&metrics.age!=null?Math.round(metrics.age*10)/10:null,
    documents:metrics.documents,reference:metrics.period_end||null,
    source:metrics.reliability==="certified"?"Certificada":metrics.reliability==="reconciled"?"Conciliada":"Provisional",
  };
}
