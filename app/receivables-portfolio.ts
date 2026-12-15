import type { CustomerBalance } from "./netsuite-sync";

export type PortfolioCustomer = CustomerBalance & { id?: string; terms?: string | null };
export type PortfolioRow = {
  customer: PortfolioCustomer; balance: number; overdue: number; current: number; unknown: number;
  age: number; nextDue: string | null;
};
export const overdueAgeKeys=["days15","days30","days60","days90","days120","days121"] as const;
export type AgingKey = "current" | "unknown" | typeof overdueAgeKeys[number];
export const invoiceAge = (date:string,today:string) =>
  date && Number.isFinite(Date.parse(date)) ? Math.round((Date.parse(today)-Date.parse(date))/86_400_000) : null;
export function agingBucket(date:string,today:string):AgingKey {
  const age=invoiceAge(date,today);
  if(age===null)return "unknown";
  if(age<=0)return "current";
  if(age<=15)return "days15";
  if(age<=30)return "days30";
  if(age<=60)return "days60";
  if(age<=90)return "days90";
  return age<=120?"days120":"days121";
}

export function summarizePortfolio(customers:PortfolioCustomer[],today:string) {
  return customers.map((customer):PortfolioRow=>{
    const row:PortfolioRow={customer,balance:0,overdue:0,current:0,unknown:0,age:0,nextDue:null};
    for(const invoice of customer.invoices) {
      row.balance+=invoice.balance;
      const age=invoiceAge(invoice.due,today);
      if(age===null) row.unknown+=invoice.balance;
      else if(age>0) {row.overdue+=invoice.balance;row.age=Math.max(row.age,age);}
      else {row.current+=invoice.balance;if(!row.nextDue||invoice.due<row.nextDue)row.nextDue=invoice.due;}
    }
    return row;
  });
}
export type PortfolioFilters = {
  customer:string;seller:string;route:string;location:string;terms:string;state:string;
  balanceMin:string;balanceMax:string;overdueMin:string;overdueMax:string;age:string;invoices:string;due:string;
};
export const emptyPortfolioFilters:PortfolioFilters={
  customer:"",seller:"",route:"",location:"",terms:"",state:"",
  balanceMin:"",balanceMax:"",overdueMin:"",overdueMax:"",age:"",invoices:"",due:"",
};
function cents(input:string) {
  const [whole,decimal=""]=input.trim().split(".");
  return Number(whole)*100+Number(decimal.padEnd(2,"0"));
}
export function filterPortfolio(rows:PortfolioRow[],filters:PortfolioFilters) {
  return rows.filter(row=>{
    const {customer}=row;
    return (!filters.customer||customer.name.toLocaleLowerCase().includes(filters.customer.trim().toLocaleLowerCase()))
      && (!filters.seller||customer.seller===filters.seller)
      && (!filters.route||customer.route===filters.route)
      && (!filters.location||customer.location===filters.location)
      && (!filters.terms||customer.terms===filters.terms)
      && (!filters.state||filters.state==="overdue"&&row.overdue>0||filters.state==="current"&&row.current>0&&row.overdue===0&&row.unknown===0||filters.state==="unknown"&&row.unknown>0)
      && (!filters.balanceMin||row.balance>=cents(filters.balanceMin))
      && (!filters.balanceMax||row.balance<=cents(filters.balanceMax))
      && (!filters.overdueMin||row.overdue>=cents(filters.overdueMin))
      && (!filters.overdueMax||row.overdue<=cents(filters.overdueMax))
      && (!filters.age||row.age>=Number(filters.age))
      && (!filters.invoices||customer.invoices.length>=Number(filters.invoices))
      && (!filters.due||Boolean(row.nextDue&&row.nextDue<=filters.due));
  });
}