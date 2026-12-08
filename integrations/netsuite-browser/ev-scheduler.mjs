export const intervals = Object.freeze({customers:30,invoices:5,creditMemos:5,payments:5,salesDetails:5,items:30,inventory:5,customerBalances:15,paymentApplications:5,salesOrders:5,fulfillments:5});
export function nextSource(due, now) {
 return Object.keys(intervals).filter(s => (due[s] ?? 0)<=now).sort((a,b)=>(due[a]??0)-(due[b]??0))[0];
}
export function nextDue(source, now, success) {
 return now + (success ? intervals[source] : 2)*60000;
}
