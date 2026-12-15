"use client";

import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Label, Pie, PieChart, XAxis, YAxis } from "recharts";
import { usePortalText } from "./account-menu";
import { agingBucket, overdueAgeKeys, type PortfolioRow } from "./receivables-portfolio";
import { Card, CardContent } from "./ui/shadcn/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/shadcn/tabs";
import { DatePicker } from "./ui/date-picker";
import { Button } from "./ui/shadcn/button";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "./ui/shadcn/chart";

export type ChartFilter = { field:"aging"|"overdueAge"|"seller"|"route"|"location"|"customer"|"due"; key:string; label:string; reference?:string };
const money = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const formatMoney = (value:number) => money.format(value/100);
const compact = new Intl.NumberFormat("en-US",{notation:"compact",style:"currency",currency:"USD",maximumFractionDigits:1});
type Group = { key:string;name:string;current:number;overdue:number;unknown:number;balance:number };
const chartHeight = "aspect-auto h-52 w-full";
export function ReceivablesCharts({rows,today,onFilter}:{rows:PortfolioRow[];today:string;onFilter:(filter:ChartFilter)=>void}) {
  const t=usePortalText();
  const [reference,setReference]=useState(today);
  const labels={
    current:t("Corriente","Current"),overdue:t("Vencido","Overdue"),unknown:t("Sin vencimiento","No due date"),balance:t("Saldo abierto","Open balance"),
  };
  const config={
    current:{label:labels.current,color:"var(--finance-current-chart)"},
    overdue:{label:labels.overdue,color:"var(--finance-overdue)"},
    unknown:{label:labels.unknown,color:"var(--chrome-muted)"},
    balance:{label:labels.balance,color:"var(--finance-open)"},
  };
  const totals=useMemo(()=>{
    let open=0,currentTotal=0,overdueTotal=0,unknownTotal=0,invoiceCount=0,overdueCount=0,overdueCustomers=0,unknownCount=0;
    const aging=new Map<string,{balance:number;count:number;customers:Set<string>}>();
    let classifiedOverdue=0;
    const groups={seller:new Map<string,Group>(),route:new Map<string,Group>(),location:new Map<string,Group>()};
    const due=new Map<string,number>();
    const customers:Group[]=[];
    for(const [index,row] of rows.entries()) {
      open+=row.balance;currentTotal+=row.current;overdueTotal+=row.overdue;unknownTotal+=row.unknown;
      if(row.overdue>0)overdueCustomers++;
      for(const invoice of row.customer.invoices) {
        if(invoice.balance<=0)continue;
        invoiceCount++;
        const todayBucket=agingBucket(invoice.due,today);
        if(todayBucket==="unknown")unknownCount++;
        else if(todayBucket!=="current")overdueCount++;
        const range=agingBucket(invoice.due,reference);
        if(range!=="current"&&range!=="unknown"){
          const bucket=aging.get(range)??{balance:0,count:0,customers:new Set<string>()};
          bucket.balance+=invoice.balance;
          bucket.count++;
          bucket.customers.add(row.customer.id??String(index));
          aging.set(range,bucket);
          classifiedOverdue+=invoice.balance;
        }
        if(invoice.due>=today) due.set(invoice.due,(due.get(invoice.due)??0)+invoice.balance);
      }
      const {current,overdue,unknown,balance}=row;
      for(const field of ["seller","route","location"] as const) {
        const key=row.customer[field];
        const previous=groups[field].get(key);
        groups[field].set(key,{key,name:key,current:(previous?.current??0)+current,overdue:(previous?.overdue??0)+overdue,
          unknown:(previous?.unknown??0)+unknown,balance:(previous?.balance??0)+balance});
      }
      if(row.customer.id) customers.push({key:row.customer.id,name:row.customer.name,current,overdue,unknown,balance});
    }
    return {open,currentTotal,overdueTotal,unknownTotal,invoiceCount,overdueCount,overdueCustomers,unknownCount,aging,classifiedOverdue,groups,due,customers};
  },[rows,today,reference]);
  if(!rows.length) return null;
  const tooltip=<ChartTooltip content={<ChartTooltipContent formatter={(value,name)=><span className="flex grow justify-between gap-2"><span>{labels[name as keyof typeof labels]??name}</span><strong>{formatMoney(Number(value))}</strong></span>}/>}/>;
  const ageLabels=["1–15","16–30","31–60","61–90","91–120",t("Más de 120","Over 120")];
  const ageColors=["#eab308","#d97706","#ea580c","#dc2626","#b91c1c","#7f1d1d"];
  const ageData=overdueAgeKeys.map((key,index)=>{
    const item=totals.aging.get(key);
    return {key,name:ageLabels[index],balance:item?.balance??0,count:item?.count??0,customers:item?.customers.size??0,fill:ageColors[index]};
  });
  const percent=(amount:number,total:number)=>total?new Intl.NumberFormat(t("es","en"),{style:"percent",maximumFractionDigits:1}).format(amount/total):"—";
  const donut=[
    {key:"current",name:labels.current,balance:totals.currentTotal,fill:"var(--finance-current-chart)"},
    {key:"overdue",name:labels.overdue,balance:totals.overdueTotal,fill:"var(--finance-overdue)"},
    {key:"unknown",name:labels.unknown,balance:totals.unknownTotal,fill:"var(--chrome-muted)"},
  ];
  function buttons(field:ChartFilter["field"],data:{key:string;name:string;balance:number}[]) {
    return <ul className="m-0 max-h-40 list-none divide-y divide-border overflow-auto p-0">
      {data.map(item=><li key={item.key}>
        <Button type="button" variant="ghost" size="sm" className="w-full justify-between gap-2 text-left" onClick={()=>onFilter({field,key:item.key,label:item.name})}>
          <span className="min-w-0 truncate">{item.name}</span><span className="shrink-0 tabular-nums">{formatMoney(item.balance)}</span>
        </Button>
      </li>)}
    </ul>;
  }
  function horizontal(field:ChartFilter["field"],title:string,data:Group[],stack=false) {
    if(!data.length) return null;
    return <Card key={field} className="min-w-0 gap-2 py-3 shadow-none">
      <CardContent className="grid min-w-0 gap-2 px-3">
        <h3 className="m-0 text-sm font-semibold">{title}</h3>
        <ChartContainer config={config} className={chartHeight}>
          <BarChart accessibilityLayer data={data} layout="vertical" margin={{right:12}}>
            <CartesianGrid horizontal={false}/><XAxis type="number" tickFormatter={value=>compact.format(value/100)} />
            <YAxis type="category" width={90} dataKey="name" tickFormatter={value=>value.length>13?value.slice(0,12)+"…":value}/>
            {tooltip}
            {stack && <ChartLegend content={<ChartLegendContent />}/>}
            {(stack?["current","overdue","unknown"]:["balance"]).map(key=><Bar key={key} isAnimationActive={false} dataKey={key} stackId={stack?"debt":undefined}
              fill={`var(--color-${key})`} onClick={(_,index)=>{const item=data[index];if(item)onFilter({field,key:item.key,label:item.name});}} className="cursor-pointer"/>)}
          </BarChart>
        </ChartContainer>
        {buttons(field,data)}
      </CardContent>
    </Card>;
  }
  const ranking=(field:"seller"|"route"|"location")=>[...totals.groups[field].values()].sort((a,b)=>b.balance-a.balance).slice(0,6)
    .map(group=>({...group,name:group.name||t("Sin asignación","Unassigned")}));
  return <section aria-label={t("Distribución de cartera","Portfolio breakdown")} className="grid min-w-0 gap-3">
    <Tabs defaultValue="balance">
      <TabsList className="max-w-full"><TabsTrigger value="balance">{t("Saldos","Balances")}</TabsTrigger>
        <TabsTrigger value="segments">{t("Segmentos","Segments")}</TabsTrigger>
        <TabsTrigger value="customers">{t("Clientes","Customers")}</TabsTrigger>
      </TabsList>
      <TabsContent value="balance" className="grid min-w-0 gap-3 md:grid-cols-2">
    <Card className="min-w-0 gap-2 py-3 shadow-none"><CardContent className="grid min-w-0 gap-2 px-3">
      <h3 className="m-0 text-sm font-semibold">{t("Composición de cartera","Portfolio composition")}</h3>
      <ChartContainer config={config} className={chartHeight}><PieChart accessibilityLayer aria-label={formatMoney(totals.open)}>
        <ChartTooltip content={<ChartTooltipContent hideLabel formatter={(value)=><span className="tabular-nums">{formatMoney(Number(value))} · {percent(Number(value),totals.open)}</span>}/>}/>
        <Pie isAnimationActive={false} data={donut} dataKey="balance" nameKey="name" innerRadius="55%" outerRadius="84%"
          onClick={(_,index)=>{const item=donut[index];if(item)onFilter({field:"aging",key:item.key,label:item.name});}}>
          {donut.map(item=><Cell key={item.key} fill={item.fill} className="cursor-pointer"/>)}
          <Label position="center" content={({ viewBox }) => {
            if (!viewBox || !("cx" in viewBox) || viewBox.innerRadius == null) return null;
            const value = formatMoney(totals.open);
            const fontSize = Math.min(16, (viewBox.innerRadius * 1.7) / (value.length * 0.64));
            return <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="central"
              fontSize={fontSize} className="fill-foreground font-semibold tabular-nums"><title>{value}</title>{value}</text>;
          }}/>
        </Pie>
        <ChartLegend content={<ChartLegendContent nameKey="key"/>}/>
      </PieChart></ChartContainer>
      <dl className="m-0 grid grid-cols-2 gap-2 text-xs">
        {[[t("Clientes con saldo","Customers with balance"),rows.length],[t("Clientes vencidos","Overdue customers"),totals.overdueCustomers],
          [t("Facturas abiertas","Open invoices"),totals.invoiceCount],[t("Facturas vencidas","Overdue invoices"),totals.overdueCount]].map(([label,value])=>
          <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="m-0 font-semibold tabular-nums">{value}</dd></div>)}
      </dl>
      {buttons("aging",donut.map(item=>({...item,name:item.name+" · "+percent(item.balance,totals.open)})))}
    </CardContent></Card>
    <Card className="min-w-0 gap-2 py-3 shadow-none"><CardContent className="grid min-w-0 gap-2 px-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-sm font-semibold">{t("Antigüedad de las facturas vencidas","Overdue invoice aging")}</h3>
        <DatePicker value={reference} onChange={day=>setReference(day||today)} label={t("Fecha de referencia","Reference date")}/>
      </div>
      <p className="m-0 text-xs text-muted-foreground">{t("Saldo actual clasificado por atraso en la fecha de referencia.","Current balances classified by days overdue on the reference date.")}</p>
      {totals.classifiedOverdue>0?<ChartContainer config={config} className={chartHeight}>
        <BarChart accessibilityLayer data={ageData} layout="vertical" margin={{right:14}}>
          <CartesianGrid horizontal={false}/><XAxis type="number" tickFormatter={value=>compact.format(value/100)}/><YAxis type="category" dataKey="name" width={82}/>
          <ChartTooltip content={<ChartTooltipContent formatter={(value,_name,item)=><span className="tabular-nums">{formatMoney(Number(value))} · {item.payload.count} {t("facturas","invoices")} · {item.payload.customers} {t("clientes","customers")} · {percent(Number(value),totals.classifiedOverdue)}</span>}/>}/>
          <Bar dataKey="balance" isAnimationActive={false} onClick={(_,index)=>{const item=ageData[index];if(item?.balance)onFilter({field:"overdueAge",key:item.key,label:item.name,reference});}}>
            {ageData.map(item=><Cell key={item.key} fill={item.fill} className="cursor-pointer"/>)}
          </Bar>
        </BarChart>
      </ChartContainer>:<p className="m-0 text-xs text-muted-foreground">{t("Sin facturas vencidas para esa fecha.","No overdue invoices for this date.")}</p>}
      <ul className="m-0 list-none divide-y divide-border p-0">{ageData.map(item=><li key={item.key}>
        <Button type="button" variant="ghost" size="sm" disabled={!item.count} className="h-auto w-full flex-wrap justify-between gap-x-2 text-xs"
          onClick={()=>onFilter({field:"overdueAge",key:item.key,label:item.name,reference})}>
          <span>{item.name} {t("días","days")}</span><span className="tabular-nums">{formatMoney(item.balance)} · {item.count} {t("facturas","invoices")} · {item.customers} {t("clientes","customers")} · {percent(item.balance,totals.classifiedOverdue)}</span>
        </Button>
      </li>)}</ul>
      {totals.unknownCount>0&&<p className="m-0 text-xs text-muted-foreground">{totals.unknownCount} {t("facturas sin vencimiento conocido","invoices with no known due date")} · {formatMoney(totals.unknownTotal)}</p>}
    </CardContent></Card>
      </TabsContent>
      <TabsContent value="segments" className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3">
    {horizontal("seller",t("Cartera por vendedor · 6 principales","Portfolio by sales rep · top 6"),ranking("seller"),true)}
    {horizontal("route",t("Cartera por ruta · 6 principales","Portfolio by route · top 6"),ranking("route"))}
    {horizontal("location",t("Cartera por locación · 6 principales","Portfolio by location · top 6"),ranking("location"),true)}
      </TabsContent>
      <TabsContent value="customers" className="grid min-w-0 gap-3 md:grid-cols-2">
    {horizontal("customer",t("Clientes con mayor deuda · 6 principales","Customers with largest balances · top 6"),totals.customers.sort((a,b)=>b.balance-a.balance).slice(0,6))}
    {horizontal("due",t("Próximos vencimientos · 6 fechas","Upcoming due dates · 6 dates"),[...totals.due].sort(([a],[b])=>a.localeCompare(b)).slice(0,6)
      .map(([key,balance])=>({key,name:key,balance,current:0,overdue:0,unknown:0})))}
      </TabsContent>
    </Tabs>
  </section>;
}