export const intervals = Object.freeze({openInvoices:5,openCreditMemos:5,unappliedPayments:5,customers:30,invoices:5,creditMemos:5,payments:5,salesDetails:5,items:30,inventory:5,customerBalances:5,paymentApplications:5,salesOrders:5,fulfillments:5});
export const financialSources = Object.freeze(["customerBalances","customers","invoices","creditMemos","payments","paymentApplications","unappliedPayments","openInvoices","openCreditMemos"]);
export function nextSource(due, now, sources = Object.keys(intervals)) {
 return sources.filter(s => Object.hasOwn(intervals,s) && (due[s] ?? 0)<=now).sort((a,b)=>(due[a]??0)-(due[b]??0))[0];
}
export function nextDue(source, now, success, failures=1) {
 return now + (success ? intervals[source] : Math.min(15,2**Math.min(4,Math.max(1,failures))))*60000;
}
