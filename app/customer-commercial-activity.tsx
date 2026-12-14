"use client";

import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { usePortalText } from "./account-menu";
import { supabase } from "./client";
import { businessDay } from "./credit-availability";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/shadcn/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "./ui/shadcn/chart";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";

type Month = { month: string; cents: number | null; invoices: number; latest: string; days: number };
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const dollars = (cents: number | null | undefined) => cents == null ? "—" : money.format(cents / 100);

export function CustomerCommercialActivity({ companyId, customerId }: { companyId: string; customerId: string }) {
  const t = usePortalText();
  const today = businessDay();
  const currentYear = Number(today.slice(0,4));
  const [year, setYear] = useState(currentYear);
  const key = JSON.stringify([companyId, customerId, year, today]);
  const [data, setData] = useState<{ key: string; rows: Month[] | null }>();
  const rows = data?.key === key ? data.rows : undefined;
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("eva_customer_commercial_months", {
      c: companyId, k: customerId, first_day: `${year}-01-01`, last_day: year === currentYear ? today : `${year}-12-31`,
    }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      setData({ key, rows: error ? null : data ?? [] });
    });
    return () => controller.abort();
  }, [companyId, customerId, year, currentYear, today, key]);
  const currentMonth = rows?.find((row) => row.month === `${today.slice(0,7)}-01`);
  const total = rows?.length && rows.every((row)=>row.cents != null) ? rows.reduce((sum,row)=>sum+Number(row.cents),0) : null;
  const count = rows?.reduce((sum,row)=>sum+Number(row.invoices),0) || null;
  const purchaseDays = rows?.reduce((sum,row)=>sum+Number(row.days),0);
  const latest = rows?.at(-1)?.latest;
  const months = rows?.filter((row)=>row.cents != null).map((row)=>({ month: row.month.slice(0,7), sales: Number(row.cents)/100 }));
  const label = t("Facturación","Invoiced sales");
  return <Card className="gap-3 py-3">
    <CardHeader className="flex flex-wrap items-center justify-between gap-2 px-3">
      <CardTitle>{t("Actividad del cliente","Customer activity")}</CardTitle>
      <Select value={String(year)} onValueChange={(value)=>setYear(Number(value))}>
        <SelectTrigger size="sm" aria-label={t("Año comercial","Sales year")}><SelectValue/></SelectTrigger>
        <SelectContent>{Array.from({length:10},(_,i)=>currentYear-i).map((value)=>
          <SelectItem value={String(value)} key={value}>{value}</SelectItem>)}</SelectContent>
      </Select>
    </CardHeader>
    <CardContent className="min-w-0 space-y-3 px-3">
      <p className="text-xs text-muted-foreground">{t("Importes sobre la actividad registrada del período.", "Amounts reflect recorded activity for the period.")}</p>
      {rows === undefined ? <p role="status">{t("Consultando actividad…","Loading activity…")}</p>
        : rows === null ? <p role="alert">{t("No se pudo consultar la actividad comercial.","Could not load sales activity.")}</p>
        : !rows.length ? <p>{t("Sin actividad comercial disponible para este año.","No sales activity available for this year.")}</p>
        : <>
          <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
            {[
              ...(year===currentYear ? [[t("Ventas del mes","Sales this month"),dollars(currentMonth?.cents)]] : []),
              [t("Ventas del año","Annual sales"),dollars(total)],
              [t("Última compra del período","Latest purchase in period"),latest ?? "—"],
              [t("Facturas","Invoices"),count ?? "—"],
              [t("Ticket promedio","Average invoice"),dollars(total != null && count ? total / count : null)],
              [t("Frecuencia","Frequency"),purchaseDays ? `${purchaseDays} ${t("días con compras","purchase days")}` : "—"],
            ].map(([label,value])=><div key={label} className="min-w-0 rounded-md border p-2">
              <dt className="text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{value}</dd>
            </div>)}
          </dl>
          {months?.length ? <ChartContainer className="h-44 w-full" config={{sales:{label,color:"var(--chart-1, currentColor)"}}}>
            <BarChart accessibilityLayer data={months}>
              <CartesianGrid vertical={false}/><XAxis dataKey="month" tickLine={false} axisLine={false}/>
              <YAxis width={50} tickLine={false} axisLine={false} tickFormatter={(value)=>money.format(value)}/>
              <ChartTooltip content={<ChartTooltipContent formatter={(value)=>`${label} · ${money.format(Number(value))}`}/>}/>
              <Bar dataKey="sales" fill="var(--color-sales)" radius={[4,4,0,0]}/>
            </BarChart>
          </ChartContainer> : <p>{t("Sin importes confirmados para graficar.","No confirmed amounts available to chart.")}</p>}
        </>}
    </CardContent>
  </Card>;
}
