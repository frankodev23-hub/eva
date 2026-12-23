export const intervals = Object.freeze({openInvoices:5,openCreditMemos:5,unappliedPayments:5,customers:5,invoices:5,creditMemos:5,payments:5,salesDetails:2,items:30,inventory:5,customerBalances:5,paymentApplications:5,salesOrders:5,fulfillments:5});
export const financialSources = Object.freeze(["customerBalances","customers","invoices","creditMemos","payments","paymentApplications","unappliedPayments","openInvoices","openCreditMemos"]);
export const backgroundSources = Object.freeze([...financialSources,"items","inventory","salesDetails"]);
// A completed rotation is a scheduling hint only. The database checks each receipt.
export const reconciliationSources = financialSources.filter(name=>name!=="customers");
export const operational = new Set(reconciliationSources);
export function financialTurn(state, ordinary, now, probeDue) {
 const progress=state.financialProgress;
 if(ordinary==="deletedRecords" || state.mode==="intensive" || !progress) return ordinary;
 if(progress.drainUntil>now && (progress.retryAt??0)<=now) return operational.has(ordinary)?ordinary:"openCertificationScore";
 // A restored browser can lose its local rotation. Only ask PostgreSQL
 // for admission after a successful source, never override a known failure.
 const receipts=reconciliationSources.map(name=>progress.completed?.[name]);
 const recover=progress.serverProbe===true && !receipts.includes(0)
   && receipts.some(time=>time>now-300000);
 if(now>=probeDue && now>=(progress.probeAfter??0) &&
   (recover || reconciliationSources.every(name=>progress.completed?.[name]>now-2*intervals[name]*60000)))
   return "openCertificationCapture";
 return ordinary;
}
const incremental = new Set(["invoices","creditMemos","payments","paymentApplications","salesDetails"]);
export function nextBackgroundSource(state, now) {
 const due=state.due??{};
 const sources=state.mode==="financial"?financialSources:backgroundSources;
 // Start new snapshot sources after a full interval on upgrade, so they don't
 // displace the first financial cycle or create a burst on worker restart.
 const ready=sources.filter(source=>Object.hasOwn(due,source) ? due[source]<=now : financialSources.includes(source));
 // Bound starvation without letting a late inventory sweep displace due payments.
 const oldest=nextSource(due,now,ready);
 if(oldest && now-(due[oldest]??now)>=10*60000)return oldest;
 const p0=ready.filter(s=>operational.has(s));
 const first=nextSource(due,now,p0);
 if(first && now-(due[first]??now)>=15000)return first;
 return nextSource(due,now,p0.filter(s=>incremental.has(s)))??first
   ??nextSource(due,now,ready.filter(s=>s==="customers"||s==="salesDetails"))??oldest;
}
export function nextSource(due, now, sources = Object.keys(intervals)) {
 return sources.filter(s => Object.hasOwn(intervals,s) && (due[s] ?? 0)<=now).sort((a,b)=>(due[a]??0)-(due[b]??0))[0];
}
export function nextDue(source, now, success, failures=1, started=now) {
 if(success && operational.has(source))return Math.max(now+15000,started+intervals[source]*60000);
 return now + (success ? intervals[source] : Math.min(15,2**Math.min(4,Math.max(1,failures))))*60000;
}

export async function captureIdControl(read,guard,notify,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 for(let attempt=0;;attempt++){
  await guard();
  try{return await read()}
  catch(error){
   const message=String(error?.message);
   if(attempt>=2||!message.includes('openInvoiceIds')||!message.includes('Failed to fetch'))throw error;
   let detail;
   try{detail=JSON.parse(message.slice(message.indexOf('{')))}catch{throw error}
   if(detail.phase!=='headers'||detail.bytes!==0||detail.status!==null)throw error;
   const delay=2000*2**attempt+Math.floor(Math.random()*500);
   await notify(attempt+1,Date.now()+delay);
   await wait(delay);
  }
 }
}
