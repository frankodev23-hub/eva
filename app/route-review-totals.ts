type PaymentReview = {
  customer_id:string;amount:number|null;checked_amount:number|null;payment:string|null;
  checked_method:string|null;reference:string|null;checked_reference:string|null;state:string|null;
};

export function reviewPaymentTotals<T extends PaymentReview>(rows:T[]) {
  const positive=rows.filter(row=>Number(row.amount)>0||Number(row.checked_amount)>0);
  const associated=new Map<string,Set<T>>();
  for(const row of positive) {
    const keys=[row.customer_id?"customer:"+row.customer_id:"",row.reference?.trim()?"reference:"+row.reference.trim().toLowerCase():"",
      row.checked_reference?.trim()?"reference:"+row.checked_reference.trim().toLowerCase():""].filter(Boolean);
    for(const key of keys) {
      const set=associated.get(key)??new Set<T>();
      set.add(row);
      associated.set(key,set);
    }
  }
  const ambiguous=new Set([...associated.values()].filter(group=>group.size>1).flatMap(group=>[...group]));
  const grouped=new Map<string,{method:string;reported:number;checked:number|null;unknown:number;reportedCount:number;pending:number;approved:number}>();
  const get=(method:string)=>{
    const existing=grouped.get(method)??{method,reported:0,checked:null,unknown:0,reportedCount:0,pending:0,approved:0};
    grouped.set(method,existing);
    return existing;
  };
  for(const row of positive) {
    if(ambiguous.has(row))continue;
    if(Number(row.amount)>0) {
      const item=get(row.payment??"unknown");
      item.reported+=Math.round(Number(row.amount)*100);
      item.reportedCount++;
      if(row.checked_amount==null)item.unknown++;
      if(row.state==="approved")item.approved++;else item.pending++;
    }
    if(row.checked_amount!=null) {
      const checked=get(row.checked_method??row.payment??"unknown");
      checked.checked=(checked.checked??0)+Math.round(Number(row.checked_amount)*100);
    }
  }
  return {groups:[...grouped.values()].sort((a,b)=>a.method.localeCompare(b.method)),excluded:ambiguous.size};
}
