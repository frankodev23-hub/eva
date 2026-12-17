"use client";

import { ArrowUpRight, Building2, Ellipsis, Truck, UserRound, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import { usePortalText } from "./account-menu";
import { supabase } from "./client";
import {UsersRound as Clients,Wallet,TriangleAlert,Receipt,TrendingUp,Truck as RouteTruck} from "lucide-react";
import {AdminActivity} from "./admin-activity";
import { Badge } from "./ui/shadcn/badge";
import { Button } from "./ui/shadcn/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/shadcn/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/shadcn/dropdown-menu";
import { Separator } from "./ui/shadcn/separator";
import { Skeleton } from "./ui/shadcn/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/shadcn/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/shadcn/tooltip";

type BusinessStats = {
  customers: number;
  activeCustomers:number; receivable:number|null; overdue:number|null; monthCredits:number;
  employees: number;
  sales: number;
  drivers: number;
  sales_unassigned: number;
  inactive: number;
  pending: number;
  last_import: { name: string; date: string } | null;
};

type DashboardTarget = "sales" | "customers" | "team" | "sellers" | "drivers" | "receivables" | "credits";

export function BusinessDashboard({ company, onNavigate }: {
  company: string;
  onNavigate: (panel: DashboardTarget) => void;
}) {
  const t = usePortalText();
  const locale = t("es-US", "en-US");
  const [result, setResult] = useState<{ company: string; stats?: BusinessStats; error?: string }>();

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const { data, error } = await supabase!.rpc("business_dashboard", { target_company: company }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error || !data) setResult({ company, error: error?.message || "" });
        else setResult({ company, stats: data });
      } catch {
        if (!controller.signal.aborted) setResult({ company, error: "" });
      }
    })();
    return () => controller.abort();
  }, [company]);

  const current = result?.company === company ? result : undefined;
  const stats = current?.stats;
  const metrics = [
    { label: t("Clientes", "Customers"), icon: Building2, value: stats?.customers, target: "customers" },
    { label: t("Empleados activos", "Active employees"), icon: UsersRound, value: stats?.employees, target: "team" },
    { label: t("Vendedores activos", "Active sales reps"), icon: UserRound, value: stats?.sales, target: "sellers" },
    { label: t("Conductores activos", "Active drivers"), icon: Truck, value: stats?.drivers, target: "drivers" },
  ] as const;
  const tasks = stats ? [
    { name: t("Invitaciones", "Invitations"), label: t("Invitaciones pendientes", "Pending invitations"), count: stats.pending },
    { name: t("Cuentas", "Accounts"), label: t("Cuentas inactivas", "Inactive accounts"), count: stats.inactive },
    { name: t("Vendedores", "Sales reps"), label: t("Vendedores sin asignar", "Unassigned sales reps"), count: stats.sales_unassigned },
  ] : [];
  const activity = stats?.last_import;
  const count = t("Cantidad", "Count");

  return <section aria-labelledby="business-home-title" className="eva-executive @container min-w-0 space-y-4">
    <div className="flex min-h-10 items-center justify-between gap-3">
      <h1 id="business-home-title" className="m-0 text-xl font-semibold tracking-tight">{t("Inicio", "Home")}</h1>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label={t("Accesos administrativos", "Administrative shortcuts")}><Ellipsis /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {metrics.map(({ label, icon: Icon, target }) => <DropdownMenuItem key={target} onSelect={() => onNavigate(target)}>
            <Icon />{label}
          </DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    <Separator />
    {current?.error !== undefined ? <p role="alert" className="text-sm text-destructive">
      {current.error || t("No se pudieron cargar los indicadores.", "Could not load metrics.")}
    </p> : <>
      <div className="grid grid-cols-2 gap-3 @4xl:grid-cols-4" aria-label={t("Indicadores de la empresa", "Company metrics")} aria-busy={!stats}>
        {metrics.map(({ label, icon: Icon, value, target }) => <Card data-signal={target==="drivers"?"logistics":target==="team"?"system":"commercial"} key={target} className="relative min-w-0 gap-0 border-border py-3.5">
          <CardHeader className="gap-1.5 px-3.5">
            <Icon aria-hidden="true" className="eva-kpi-icon" />
            <CardDescription className="pr-6 text-xs leading-tight">{label}</CardDescription>
            <CardTitle className="eva-kpi-value text-xl tabular-nums @sm:text-2xl">
              {value === undefined ? <Skeleton className="h-6 w-14" /> : value.toLocaleString(locale)}
            </CardTitle>
          </CardHeader>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" className="absolute top-2 right-2 size-9 border-transparent"
                aria-label={t(`Abrir ${label.toLowerCase()}`, `Open ${label.toLowerCase()}`)}
                onClick={() => onNavigate(target)}>
                <ArrowUpRight />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("Abrir módulo", "Open module")}</TooltipContent>
          </Tooltip>
        </Card>)}
      </div>
      <div className="grid grid-cols-2 gap-3 @4xl:grid-cols-4">
        {([["Clientes activos",stats?.activeCustomers,"customers"],["Por cobrar",stats?.receivable,"receivables"],["Vencido",stats?.overdue,"receivables"],["Créditos del mes",stats?.monthCredits,"credits"]] as const).map(([label,value,target],index)=>
          <button data-signal={["commercial","pending","alert","credit"][index]} key={label} type="button" className="eva-home-stat rounded-xl border border-border bg-card p-3 text-left text-card-foreground hover:bg-muted" onClick={()=>onNavigate(target)}>
            <span className="flex items-center gap-2 text-xs">{[Clients,Wallet,TriangleAlert,Receipt].map((Symbol,i)=>index===i?<Symbol aria-hidden="true" key={i} className="eva-kpi-icon"/>:null)}{label}</span>
            {!stats?<Skeleton className="h-6 w-14"/>:<strong className="block text-lg tabular-nums">{value==null?"—":target==="receivables"?value.toLocaleString(locale,{style:"currency",currency:"USD"}):value.toLocaleString(locale)}</strong>}
          </button>)}
      </div>
      <CompanyActivity key={company} company={company} onNavigate={onNavigate}/>
      <AdminActivity key={"activity"+company} company={company}/>
      <Tabs defaultValue="team" className="gap-3">
        <TabsList aria-label={t("Información administrativa", "Administrative information")} className="grid w-full grid-cols-2 @sm:w-fit">
          <TabsTrigger value="team">{t("Equipo", "Team")}</TabsTrigger>
          <TabsTrigger value="activity">{t("Actividad reciente", "Recent activity")}</TabsTrigger>
        </TabsList>
        <TabsContent value="team">
          <Card className="gap-3 border-border py-4">
            <CardHeader className="px-4">
              <CardTitle>{t("Cuentas y asignaciones", "Accounts and assignments")}</CardTitle>
              <CardAction><Button size="sm" variant="outline" onClick={() => onNavigate("team")}>
                {t("Administrar equipo", "Manage team")}
              </Button></CardAction>
            </CardHeader>
            <Separator />
            <CardContent className="px-4" aria-busy={!stats}>
              {stats ? <Table aria-label={t("Pendientes del equipo", "Team to-dos")}>
                <TableHeader><TableRow>
                  <TableHead>{t("Pendiente", "Item")}</TableHead>
                  <TableHead className="text-right">{count}</TableHead>
                </TableRow></TableHeader>
                <TableBody>{tasks.map((task) => <TableRow key={task.name}>
                  <TableCell className="whitespace-normal">{task.label}</TableCell>
                  <TableCell className="text-right"><Badge variant="outline" className="tabular-nums">{task.count.toLocaleString(locale)}</Badge></TableCell>
                </TableRow>)}</TableBody>
              </Table> : <Skeleton className="h-28 w-full" />}
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="activity">
          <Card className="gap-3 border-border py-4">
            <CardHeader className="px-4">
              <CardTitle>{t("Actualización de clientes", "Customer updates")}</CardTitle>
              <CardAction><Button size="sm" variant="outline" onClick={() => onNavigate("customers")}>
                {t("Administrar clientes", "Manage customers")}
              </Button></CardAction>
            </CardHeader>
            <Separator />
            <CardContent className="px-4" aria-busy={!stats}>
              {!stats ? <Skeleton className="h-16 w-full" /> : activity ? <Table aria-label={t("Actualización de clientes", "Customer updates")}>
                <TableHeader><TableRow>
                  <TableHead>{t("Última importación", "Last import")}</TableHead>
                  <TableHead className="text-right">{t("Fecha", "Date")}</TableHead>
                </TableRow></TableHeader>
                <TableBody><TableRow>
                  <TableCell className="min-w-0 whitespace-normal break-all font-medium">{activity.name}</TableCell>
                  <TableCell className="text-right whitespace-normal tabular-nums">
                    <time dateTime={activity.date}>{new Date(activity.date).toLocaleString(locale)}</time>
                  </TableCell>
                </TableRow></TableBody>
              </Table> : <p className="text-sm text-muted-foreground">{t("Sin importaciones registradas.", "No imports recorded.")}</p>}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </>}
  </section>;
}

function CompanyActivity({company,onNavigate}:{company:string;onNavigate:(target:DashboardTarget)=>void}){
  const t=usePortalText();
  const [trend,setTrend]=useState<{period:string;cents:number}[]|null>();
  const [totals,setTotals]=useState<{today:number;week:number;month:number;invoices:number}>();
  const [requested,request]=useState(false);
  useEffect(()=>{const timer=window.setTimeout(()=>request(true),1400);return ()=>window.clearTimeout(timer)},[]);
  const [delivery,setDelivery]=useState<{routes:number;completed:number;pending:number;incidents:number;assigned:number}|null>();
  const day=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/New_York"}).format(new Date());
  useEffect(()=>{
    const abort=new AbortController();
    void supabase!.rpc("eva_logistics_routes",{c:company,d:day}).abortSignal(abort.signal).then(({data,error})=>{
      if(abort.signal.aborted)return;
      const rows=data as {status:string;delivered:number;stops:number;recorded:number;incidents:number}[];
      setDelivery(error||!rows?.length||!rows.every(r=>[r.delivered,r.stops,r.recorded,r.incidents].every(Number.isFinite))?null:{
        assigned:rows.filter(r=>r.status==="assigned").length,
        incidents:rows.reduce((sum,r)=>sum+r.incidents,0),
        pending:rows.reduce((sum,r)=>sum+r.stops-r.recorded,0),
        routes:rows.filter(r=>r.status==="in_progress").length,completed:rows.reduce((v,r)=>v+r.delivered,0)
      });
    });
    return ()=>abort.abort();
  },[company,day]);
  useEffect(()=>{
    if(!requested)return;
    const [year,month]=day.split("-").map(Number);
    const first=new Date(Date.UTC(year,month-6,1)).toISOString().slice(0,10);
    const abort=new AbortController();
    void supabase!.rpc("eva_sales_trend",{c:company,first_day:first,last_day:day,filters:{},daily:true}).abortSignal(abort.signal).then(({data,error})=>{
      if(abort.signal.aborted)return;
      setTotals(undefined);
      if(error||!Array.isArray(data)||data.some(r=>!r.period||r.cents==null||!Number.isFinite(Number(r.cents))||!Number.isInteger(r.invoices))){
        setTrend(null);return;
      }
      const start=new Date(day+"T00:00:00Z");
      start.setUTCDate(start.getUTCDate()-(start.getUTCDay()+6)%7);
      const week=start.toISOString().slice(0,10),currentMonth=day.slice(0,7);
      const grouped=new Map<string,number>();
      const counts={today:0,week:0,month:0,invoices:0};
      for(const row of data){
        const key=row.period.slice(0,7),amount=Number(row.cents);
        grouped.set(key,(grouped.get(key)??0)+amount);
        if(row.period===day)counts.today+=amount;
        if(row.period>=week)counts.week+=amount;
        if(key===currentMonth){counts.month+=amount;counts.invoices+=row.invoices}
      }
      setTrend(Array.from(grouped,([period,cents])=>({period,cents})));
      if(data.length)setTotals(counts);
    });
    return ()=>abort.abort();
  },[requested,company,day]);
  const max=Math.max(1,...(trend??[]).map(r=>Math.abs(Number(r.cents))));
  return <div className="grid gap-2 sm:grid-cols-2">
    {totals&&<div className="grid grid-cols-2 gap-2 sm:col-span-2 lg:grid-cols-4">
      {([["Ventas de hoy",totals.today],["Semana",totals.week],["Mes",totals.month],["Facturas del mes",totals.invoices]] as const).map(([label,value],index)=>
        <button type="button" data-signal="success" className="eva-home-stat rounded-xl p-3 text-left text-xs" key={label} onClick={()=>onNavigate("sales")}>
          {label}<strong className="block text-base tabular-nums">{index===3?value:(value/100).toLocaleString("en-US",{style:"currency",currency:"USD"})}</strong>
        </button>)}
    </div>}
    <button type="button" className="eva-home-stat rounded-xl border border-border bg-card p-3 text-left" onClick={()=>onNavigate("drivers")}>
      <strong data-signal="logistics" className="mb-3 flex items-center gap-2"><RouteTruck size={18}/>Logística de hoy</strong>
      <span className="grid grid-cols-2 gap-3">
        {([ [t("Rutas en curso","Routes in progress"),delivery?.routes],
          [t("Entregas completadas hoy","Deliveries completed today"),delivery?.completed],
          [t("Rutas asignadas","Assigned routes"),delivery?.assigned],
          [t("Sin registrar","Unrecorded"),delivery?.pending],
          [t("Incidencias","Incidents"),delivery?.incidents]
        ] as const).map(([label,value],i)=><span data-signal={["logistics","success","logistics","pending","alert"][i]} key={label} className="text-xs">{label}
          <strong className="block text-xl tabular-nums">{delivery===undefined?"…":value??"—"}</strong></span>)}
      </span>
    </button>
    {!requested?<Button variant="outline" onClick={()=>request(true)}>{t("Ver ventas de los últimos seis meses","View six months of sales")}</Button>:
      trend===undefined?<Skeleton className="h-16 w-full"/>:trend===null?<p role="alert">{t("Ventas no disponibles","Sales unavailable")}</p>:
      !trend.length?<p>{t("Sin ventas documentadas","No sales records")}</p>:<button className="eva-home-stat grid gap-1 rounded-xl p-3 text-xs" type="button" onClick={()=>onNavigate("sales")}>
        <strong data-signal="success" className="flex items-center gap-2 text-left text-sm"><TrendingUp size={18}/>{t("Ventas · últimos seis meses","Sales · past six months")}</strong>
        {trend.map(r=><span key={r.period} className="grid grid-cols-[auto_1fr_auto] items-center gap-2">
          {r.period.slice(0,7)}<span className="eva-track-sales"><span className="block h-2 rounded" data-signal={Number(r.cents)<0?"alert":"success"} style={{background:"var(--signal)",width:Math.abs(Number(r.cents))*100/max+"%"}}/></span>
          {(Number(r.cents)/100).toLocaleString("en-US",{style:"currency",currency:"USD"})}
        </span>)}
      </button>}
  </div>
}
