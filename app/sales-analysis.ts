export type AnalysisPoint = { label: string; value: number | null; comparison?: number | null; comparisonLabel?: string };
export type Interval = "daily" | "weekly" | "monthly" | "quarterly" | "semiannual" | "annual";
export type TrendRow = { period: string; cents: number | string | null; invoices: number | string | null };
const DAY = 86_400_000;
const utc = (day: string) => new Date(day + "T00:00:00Z");
const iso = (date: Date) => date.toISOString().slice(0, 10);
const shift = (day: string, days: number) => iso(new Date(utc(day).getTime() + days * DAY));

export function trendWindow(mode: Interval, from: string, to: string, today: string) {
  const date = utc(to);
  let start = from;
  let end = to;
  const daily = !["quarterly", "semiannual", "annual"].includes(mode);
  if (mode === "monthly") {
    start = to.slice(0, 7) + "-01";
    end = iso(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)));
  } else if (!daily) {
    start = to.slice(0, 4) + "-01-01";
    end = to.slice(0, 4) + "-12-31";
  }
  end = end > today ? today : end;
  return { start, end, daily, eligible: start <= end && (utc(end).getTime() - utc(start).getTime()) / DAY <= 366 };
}

export function trendSeries(rows: TrendRow[], mode: Interval, start: string, end: string, metric: "cents" | "invoices") {
  const bucket = (date: Date) => {
    switch (mode) {
      case "weekly": return shift(iso(date), -(date.getUTCDay() + 6) % 7);
      case "annual": return iso(date).slice(0, 7);
      case "quarterly": return date.getUTCFullYear() + "-T" + (Math.floor(date.getUTCMonth() / 3) + 1);
      case "semiannual": return date.getUTCFullYear() + "-S" + (Math.floor(date.getUTCMonth() / 6) + 1);
      default: return iso(date);
    }
  };
  const series = new Map<string, number | null>();
  for (let day = start; day <= end; day = shift(day, 1)) series.set(bucket(utc(day)), null);
  for (const row of rows) {
    const date = utc(row.period);
    const number = Number(row[metric]);
    if (!Number.isFinite(date.getTime()) || row[metric] == null || row[metric] === "" || !Number.isSafeInteger(number)) continue;
    // Monthly points are dated on the first; a comparison may start later in that month.
    const label = bucket(date);
    if (series.has(label)) series.set(label, (series.get(label) ?? 0) + number);
  }
  return [...series].map(([label, value]) => ({label,value}));
}

export function previousWindow(start: string, end: string) {
  const length = Math.round((utc(end).getTime() - utc(start).getTime()) / DAY) + 1;
  return { start: shift(start, -length), end: shift(start, -1) };
}

export type ComparisonMode="none"|"previous"|"last-month"|"last-year"|"full-month"|"full-year"|"custom";
export type ComparisonRange={start:string;end:string};

export function intervalDays({start,end}:ComparisonRange) {
  return Math.round((utc(end).getTime()-utc(start).getTime())/DAY)+1;
}

function shiftMonth(day:string,months:number) {
  const date=utc(day);
  const first=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+months,1));
  const last=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
  first.setUTCDate(Math.min(date.getUTCDate(),last));
  return iso(first);
}

export function comparisonRange(mode:ComparisonMode,start:string,end:string,custom?:ComparisonRange):ComparisonRange|undefined {
  switch(mode){
    case "previous": return previousWindow(start,end);
    case "last-month": return {start:shiftMonth(start,-1),end:shiftMonth(end,-1)};
    case "last-year": return {start:shiftMonth(start,-12),end:shiftMonth(end,-12)};
    case "full-month": {
      const boundary=start.slice(0,7)+"-01";
      return {start:shiftMonth(boundary,-1),end:shift(boundary,-1)};
    }
    case "full-year": {
      const year=Number(start.slice(0,4))-1;
      return {start:year+"-01-01",end:year+"-12-31"};
    }
    case "custom": return custom;
    default: return undefined;
  }
}

export function drillPeriod(mode:Interval,label:string):{start:string;end:string;mode:Interval}|null {
  if(mode==="weekly"&&/^\d{4}-\d{2}-\d{2}$/.test(label))return {start:label,end:shift(label,6),mode:"daily"};
  if(mode==="annual"&&/^\d{4}-\d{2}$/.test(label)) {
    const date=utc(label+"-01");
    return {start:label+"-01",end:iso(new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0))),mode:"monthly"};
  }
  const match=/^(\d{4})-([TS])([1-4])$/.exec(label);
  if((mode==="quarterly"||mode==="semiannual")&&match&&Number(match[3])<=(mode==="quarterly"?4:2)){
    const year=Number(match[1]),months=mode==="quarterly"?3:6,first=(Number(match[3])-1)*months;
    return {start:iso(new Date(Date.UTC(year,first,1))),end:iso(new Date(Date.UTC(year,first+months,0))),mode:"daily"};
  }
  return null;
}

export function difference(current: number | null, prior: number | null) {
  if (current == null || prior == null) return { absolute: null, percent: null };
  return { absolute: current-prior, percent: prior === 0 ? null : (current-prior)/Math.abs(prior)*100 };
}

export function rankAnalysis(rows: AnalysisPoint[], search: string, order: "asc" | "desc", limit: number, others?: string) {
  const match = search.trim().toLocaleLowerCase();
  const sorted = rows.filter(row=>row.label.toLocaleLowerCase().includes(match)).sort((a,b)=>{
    if(a.value===null) return b.value===null?a.label.localeCompare(b.label):1;
    if(b.value===null) return -1;
    return (order==="asc"?a.value-b.value:b.value-a.value)||a.label.localeCompare(b.label);
  });
  if (!limit || sorted.length<=limit) return sorted;
  const first=sorted.slice(0,limit);
  const rest=sorted.slice(limit);
  if (others && rest.every(row=>row.value!==null)) first.push({label:others,value:rest.reduce((sum,row)=>sum+row.value!,0)});
  return first;
}
