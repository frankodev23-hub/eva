"use client";
import { useFinancialRevision } from "./use-financial-revision";


import { OpsLoader } from "./ops-loader";
import { ActionTooltip } from "./ui/action-tooltip";
import { usePortalText } from "./account-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/shadcn/tabs";
import { FinancialScoreDashboard } from "./financial-score";
import { CommercialBadge } from "./commercial-methodology";
import { useCommercial } from "./commercial-reader";
import { Card, CardContent } from "./ui/shadcn/card";
import { Button } from "./ui/shadcn/button";
import { Input } from "./ui/shadcn/input";
import { Badge } from "./ui/shadcn/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";
import { RecordPagination } from "./ui/record-pagination";
import { ArrowDownUp, BellRing, CalendarClock, CalendarDays, CircleDollarSign, Eye, HeartPulse, ReceiptText, Route, SlidersHorizontal, Truck, Users, Wallet, X } from "lucide-react";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "./ui/shadcn/dropdown-menu";
import { Progress } from "./ui/shadcn/progress";
import { ReceivablesCharts, type ChartFilter } from "./receivables-charts";
import { CustomerStatusFilter, matchesCustomerStatus, type CustomerStatus } from "./customer-status";
import { ReceivablesFilters } from "./receivables-filters";
import { agingBucket, emptyPortfolioFilters, filterPortfolio, summarizePortfolio, type PortfolioCustomer, type PortfolioRow } from "./receivables-portfolio";
import { useCallback, useEffect, useMemo, useState } from "react";
import { message, supabase } from "./client";
import { transactionLink } from "./document-links";
import { DashboardPeriod } from "./dashboard-period";
import { Loading } from "./dashboard-ui";
import { DeliveryResults } from "./driver-workspace";
import { ReceivablesRouteWorkspace, RouteReviewTable } from "./route-review";
import { SalesVisitBoard } from "./sales-visit-board";
import { CustomerCatalog, CustomerDialog, type Customer } from "./customer-catalog";
import { Notifications } from "./notifications";
import { type CustomerBalance, type OpenInvoice, type Snapshot } from "./netsuite-sync";
type Portfolio = Omit<Snapshot,"customers"> & { customers:PortfolioCustomer[];locations?: string[]; provisional?: boolean };
type Slice=Portfolio & {next?:string|null;summary?:{amount:number|null;count:number;clients:number}};
async function readPortfolio(company:string,signal?:AbortSignal){
  let joined:Slice|undefined;
  do{
    let request=supabase!.rpc("eva_receivables_slice",{c:company,after_key:joined?.next??null,overview:false});
    if(signal)request=request.abortSignal(signal);
    const reply=await request;
    if(reply.error)throw reply.error;
    const page=reply.data as Slice|null;
    if(!page)return;
    if(!joined)joined=page;
    else {
      if(joined.updated!==page.updated || page.next===joined.next)throw Error("La cartera cambió durante la lectura.");
      joined.customers.push(...page.customers);
      joined.next=page.next;
    }
  }while(joined.next);
  return joined;
}
const columns=["customer","sales","balance","state","invoice","created","due"] as const;
type Column=typeof columns[number];
async function customerTerms(companyId:string,customers:PortfolioCustomer[],signal?:AbortSignal) {
  const ids=[...new Set(customers.flatMap(customer=>customer.id?[customer.id]:[]))];
  const terms:Record<string,string>={};
  for(let start=0;start<ids.length;start+=150) {
    if(signal?.aborted) return terms;
    let request=supabase!.from("customers").select("internal_id,terms:fields->>Terms").eq("company_id",companyId).in("internal_id",ids.slice(start,start+150));
    if(signal)request=request.abortSignal(signal);
    const result=await request.returns<{internal_id:string;terms:string|null}[]>();
    if(result.error)throw result.error;
    for(const row of result.data)if(row.terms)terms[row.internal_id]=row.terms;
  }
  return terms;
}

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const dateInNY = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York", dateStyle: "short" }).format(new Date());
const dayNumber = (date: string) => Date.parse(date + "T00:00:00Z") / 86_400_000;
function shortDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date.slice(5, 7)}/${date.slice(8, 10)}/${date.slice(2, 4)}` : date || "—";
}
const customerKey = (row: PortfolioCustomer) => row.id ?? JSON.stringify([row.location,row.name,row.seller,row.route,row.invoices[0]?.id]);
const filterOptions = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));

export function ReceivablesDashboard({ companyId, scoped = false, revision = 0, assignedLocations, operator }: {
  companyId: string; scoped?: boolean; revision?: number; assignedLocations?: string[];
  operator: { company: { id: string; netsuite_account: string | null }; user: string; token: string };
}) {
  const today = dateInNY();
  const t = usePortalText();
  const [period, setPeriod] = useState(() => dateInNY().slice(0, 7));
  const [allDates, setAllDates] = useState(true);
  const [tab, setTab] = useState<"invoices" | "visits" | "deliveries" | "notifications" | "agenda" | "health">("invoices");
  const [snapshot, setSnapshot] = useState<Portfolio>();
  const [restoring, setRestoring] = useState(true);
  const [location, setLocation] = useState("");
  const [seller, setSeller] = useState("");
  const [route, setRoute] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [customerStatus,setCustomerStatus]=useState<CustomerStatus>("active");
  const [tableFilters,setTableFilters]=useState({...emptyPortfolioFilters,state:"overdue"});
  const [chartFilter,setChartFilter]=useState<ChartFilter>();
  const [explicitTableFilters,setExplicitTableFilters]=useState(false);
  const [visibleColumns,setVisibleColumns]=useState<Column[]>([...columns]);
  const [sort,setSort]=useState<{key:Column;descending:boolean}>({key:"state",descending:true});
  const [terms,setTerms]=useState<Record<string,string>>({});
  const [termsRequested,setTermsRequested]=useState(false);
  const [detail,setDetail]=useState<Customer>();
  const [detailError,setDetailError]=useState(false);
  const [priority,setPriority]=useState("overdue");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  const publication=useFinancialRevision(companyId,true,"invoices,openInvoices,paymentApplications");
  const [overview,setOverview]=useState<Slice["summary"]>();
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    setRestoring(true);setError("");setSnapshot(undefined);setOverview(undefined);
    void supabase!.rpc("eva_receivables_slice",{c:companyId,after_key:null,overview:true}).abortSignal(signal)
      .then(({data})=>{if(!signal.aborted)setOverview((data as Slice|null)?.summary)});
    void readPortfolio(companyId,signal).then(data=>{if(!signal.aborted)setSnapshot(data)})
      .catch(e=>{if(!signal.aborted)setError(e.code||e.message||"error")})
      .finally(()=>{if(!signal.aborted)setRestoring(false)});
    return ()=>controller.abort();
  },[companyId,revision,publication]);

  useEffect(()=>{
    setTerms({});
    if(!termsRequested||!snapshot?.customers.length)return;
    const controller=new AbortController();
    void customerTerms(companyId,snapshot.customers,controller.signal).then(result=>{
      if(!controller.signal.aborted)setTerms(result);
    }).catch(()=>{ /* Payment terms remain unavailable if the catalog is inaccessible. */ });
    return ()=>controller.abort();
  },[companyId,snapshot,termsRequested]);

  async function openCustomerById(id:string) {
    if(!id)return;
    setDetailError(false);
    const {data,error}=await supabase!.from("customers").select("internal_id,fields").eq("company_id",companyId).eq("internal_id",id).maybeSingle();
    if(error||!data)setDetailError(true);
    else setDetail(data as Customer);
  }
  async function openCustomer(row:PortfolioCustomer) {
    if(row.id)await openCustomerById(row.id);
  }
  const periodCustomers = useCallback((source?: Portfolio | null) => {
    const rows = source?.customers ?? [];
    if (allDates) return rows;
    return rows.flatMap((customer) => {
      const invoices = customer.invoices.filter((invoice) => invoice.created.startsWith(period + "-"));
      return invoices.length ? [{ ...customer, invoices }] : [];
    });
  },[allDates,period]);
  const customers = useMemo(()=>periodCustomers(snapshot),[periodCustomers,snapshot]);
  const locationOptions = useMemo(()=>filterOptions(snapshot?.locations ?? (scoped ? assignedLocations ?? [] : customers.map(item=>item.location))),[snapshot,scoped,assignedLocations,customers]);
  const activeLocation = locationOptions.includes(location) ? location : "";
  const byLocation = customers.filter((item) => (!activeLocation || item.location === activeLocation));
  const bySeller = byLocation.filter((item) => !seller || item.seller === seller);
  const matchesLocation = (item: CustomerBalance) => (!activeLocation || item.location === activeLocation);
  const matchesSeller = (item: CustomerBalance) => !seller || item.seller === seller;
  const matchesCustomer = (item: CustomerBalance) => matchesCustomerStatus(item.route,customerStatus) && (!route || item.route === route) &&
    item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
  const filtered = useMemo(()=>customers.filter(item=>
    (!activeLocation||item.location===activeLocation)&&(!seller||item.seller===seller)&&(!route||item.route===route)&&matchesCustomerStatus(item.route,customerStatus)&&
    item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  ),[customers,scoped,locationOptions,activeLocation,seller,route,search,customerStatus]);

  const overdueDays = (invoice: OpenInvoice) => invoice.due ? Math.max(0, dayNumber(today) - dayNumber(invoice.due)) : 0;
  const invoices = filtered.flatMap((item) => item.invoices);
  const summary=useMemo(()=>summarizePortfolio(filtered,today),[filtered,today]);
  const totals = summary.reduce((total, row) => ({
    balance: total.balance + row.balance,
    current: total.current + row.current,
    overdue: total.overdue + row.overdue,
    unknown: total.unknown + row.unknown,
  }), {balance:0,current:0,overdue:0,unknown:0});
  function chartRows(rows:PortfolioCustomer[]) {
    if(!chartFilter)return rows;
    const {field,key,reference}=chartFilter;
    if(field==="customer")return rows.filter(row=>row.id===key);
    if(field==="seller"||field==="route"||field==="location")return rows.filter(row=>row[field]===key);
    return rows.flatMap(row=>{
      const invoices=row.invoices.filter(item=>field==="due"?item.due===key:
        key==="overdue"?overdueDays(item)>0:agingBucket(item.due,reference??today)===key);
      return invoices.length?[{...row,invoices}]:[];
    });
  }
  function tableRows(rows:PortfolioCustomer[],catalogTerms:Record<string,string>) {
    return filterPortfolio(summarizePortfolio(chartRows(rows).map(row=>({...row,terms:row.id?catalogTerms[row.id]:row.terms})),today),tableFilters);
  }
  const firstInvoice=(row:PortfolioRow)=>row.customer.invoices[0];
  const nextValue=(row:PortfolioRow,key:Column):number|string=>{
    switch(key){
      case "customer":return row.customer.name;
      case "sales":return row.customer.seller;
      case "balance":return row.balance;
      case "state":return row.age;
      case "invoice":return firstInvoice(row)?.number??"";
      case "created":return firstInvoice(row)?.created??"";
      case "due":return row.nextDue??firstInvoice(row)?.due??"";
    }
  };
  const visible=tableRows(filtered,terms).sort((a,b)=>{
    const left=nextValue(a,sort.key),right=nextValue(b,sort.key);
    return (typeof left==="number"&&typeof right==="number"?left-right:String(left).localeCompare(String(right),"es",{numeric:true}))*(sort.descending?-1:1);
  });
  const pageSize=25;
  const currentPage=Math.min(page,Math.max(0,Math.ceil(visible.length/pageSize)-1));
  const visiblePage=visible.slice(currentPage*pageSize,(currentPage+1)*pageSize);
  const commercial=useCommercial(companyId,tab==="invoices"?visiblePage.flatMap(({customer})=>customer.id?[customer.id]:[]):[]);
  const prioritized=[...summary].filter(row=>priority==="upcoming"?row.nextDue:priority==="multiple"?row.customer.invoices.length>1:row.overdue>0)
    .sort((a,b)=>priority==="oldest"?b.age-a.age:priority==="upcoming"?(a.nextDue??"").localeCompare(b.nextDue??""):priority==="multiple"?b.customer.invoices.length-a.customer.invoices.length:b.overdue-a.overdue).slice(0,5);
  const metric = (value: number) => snapshot ? money.format(value / 100) : "—";
  async function exportPortfolio() {
    if (!supabase) return;
    setExporting(true);
    setExportError("");
    try {
      const fresh = await readPortfolio(companyId);
      if (!fresh || fresh.updated !== snapshot?.updated) {
        throw new Error(t("La captura cambió. Actualiza la cartera antes de exportar.","The capture changed. Refresh the portfolio before exporting."));
      }
      const freshRows=periodCustomers(fresh).filter(client=>matchesLocation(client)&&matchesSeller(client)&&matchesCustomer(client));
      const freshTerms=tableFilters.terms?await customerTerms(companyId,freshRows):{};
      const authorized=tableRows(freshRows,freshTerms).map(row=>row.customer);
      if (!authorized.length) throw new Error("La cartera autorizada ya no contiene facturas para estos filtros.");
      downloadPortfolio(authorized, Boolean(fresh?.missing || fresh?.provisional));
    } catch (reason) {
      setExportError(message(reason));
    } finally {
      setExporting(false);
    }
  }

  function downloadPortfolio(portfolio: CustomerBalance[], partial: boolean) {
    const csvText = (value: string) => {
      const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const rows = portfolio.flatMap((client) => client.invoices.map((invoice) => [
      client.name, client.location, client.seller, client.route, invoice.number, invoice.created, invoice.due,
    ].map((value) => csvText(value ?? "")).concat(String(invoice.balance), invoice.due ? String(overdueDays(invoice)) : "").join(",")));
    const file = new Blob(["\uFEFF", [
      "Cliente,Locación,Vendedor,Ruta,Factura,Creación,Vencimiento,Saldo en centavos,Días vencidos",
      ...rows,
    ].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = `cartera-operativa-${today}${partial ? "-parcial" : ""}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const columnLabels={customer:t("Cliente","Customer"),sales:t("Vendedor / Ruta","Sales rep / Route"),balance:t("Saldo","Balance"),
    state:t("Estado","Status"),invoice:t("Factura","Invoice"),created:t("Creación","Created"),due:t("Vencimiento","Due")};
  const tabs = [
    ["invoices", t("Facturas abiertas", "Open invoices"),ReceiptText], ["visits", t("Rutas y visitas", "Routes and visits"),Route],
    ["deliveries", t("Entregas", "Deliveries"),Truck], ["notifications", t("Avisos", "Notices"),BellRing],
    ["agenda", t("Agenda y seguimiento", "Calendar and follow-up"),CalendarDays],
    ["health", t("Salud de clientes", "Customer health"),HeartPulse],
  ] as const;
  return <section data-shadcn-workspace className="grid min-w-0 gap-3" aria-label={t("Cuentas por cobrar","Accounts receivable")}>
    <h1 className="m-0 text-xl font-semibold">{t("Cuentas por cobrar", "Accounts receivable")}</h1>
    <Tabs className="min-w-0" value={tab} onValueChange={(value) => setTab(value as typeof tab)}>
      <div className="min-w-0 max-w-full overflow-x-auto pb-1" style={{contain:"inline-size"}}><TabsList className="h-auto w-max justify-start group-data-[orientation=horizontal]/tabs:h-auto">
        {tabs.map(([value,label,Icon]) => <TabsTrigger key={value} value={value} className="h-auto min-h-9 flex-none data-[state=active]:bg-primary data-[state=active]:text-primary-foreground dark:data-[state=active]:bg-primary dark:data-[state=active]:text-primary-foreground"><Icon aria-hidden="true"/>{label}</TabsTrigger>)}
      </TabsList></div>
    </Tabs>
    {tab === "visits" && <SalesVisitBoard companyId={companyId} canEdit={!scoped} receivables allowedLocations={scoped ? snapshot?.locations ?? assignedLocations ?? [] : undefined} catalogLocations={snapshot?.locations} />}
    {tab === "deliveries" && <ReceivablesRouteWorkspace companyId={companyId} deliveries={<DeliveryResults companyId={companyId} />} />}
    {tab === "notifications" && <Notifications company={companyId} collections />}
    {tab === "agenda" && <Tabs defaultValue="followup" className="min-w-0">
      <TabsList className="max-w-full"><TabsTrigger value="followup">{t("Seguimiento", "Follow-up")}</TabsTrigger><TabsTrigger value="sheets">{t("Hojas de ruta", "Route sheets")}</TabsTrigger></TabsList>
      <TabsContent value="followup"><CustomerCatalog {...operator} mode="shared" view="agenda" catalogRevision={revision} /></TabsContent>
      <TabsContent value="sheets"><RouteReviewTable companyId={companyId} /></TabsContent>
    </Tabs>}
    {tab === "health" && <FinancialScoreDashboard key={companyId} companyId={companyId} onOpenCustomer={id=>void openCustomerById(id)}/>}
    {tab === "invoices" && <>
      {!snapshot && overview && <p role="status">{t("Cartera autorizada sin filtros","Unfiltered portfolio")} · {overview.clients} {t("clientes","customers")} · {overview.count} {t("facturas abiertas","open invoices")} · {overview.amount==null?"—":money.format(overview.amount/100)}</p>}
      {restoring && <Loading>{t("Cargando cartera…", "Loading receivables…")}</Loading>}
      {error && <p role="alert" className="text-sm">{error === "57014" ? t("EVA tardó demasiado en leer la cartera.", "EVA timed out reading the portfolio.")
        : t("No se pudo consultar la cartera de Cobranzas.", "Could not load the receivables portfolio.")}</p>}
      {!restoring && !error && !snapshot && <p role="status">{t("No hay una cartera disponible.", "No portfolio is available.")}</p>}
      {snapshot?.provisional && <Badge variant="outline" className="w-fit max-w-full whitespace-normal">{t("Cartera provisional · última captura de facturas abiertas", "Provisional portfolio · latest open-invoice capture")}</Badge>}
      {snapshot && <>
        <p className="m-0 text-xs text-muted-foreground">{t("Alcance de indicadores, gráficos y CSV","Scope of metrics, charts and CSV")}: {customerStatus==="all"?t("todos los clientes autorizados","all authorized customers"):customerStatus==="inactive"?t("clientes inactivos","inactive customers"):t("clientes activos","active customers")}</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {[
            { label:t("Saldo abierto","Open balance"),value:metric(totals.balance),tone:"open",Icon:Wallet },
            { label:t("Saldo corriente","Current balance"),value:metric(totals.current),tone:"current",Icon:CircleDollarSign },
            { label:t("Saldo vencido","Overdue balance"),value:metric(totals.overdue),tone:"overdue",Icon:CalendarClock },
            { label:t("Saldo sin vencimiento","Balance without due date"),value:metric(totals.unknown),tone:"unknown",Icon:CalendarClock },
            { label:t("Clientes con saldo","Customers with balance"),value:filtered.length,tone:"customer",Icon:Users },
            { label:t("Facturas abiertas","Open invoices"),value:invoices.length,tone:"invoice",Icon:ReceiptText },
          ].map(({label,value,tone,Icon}) => <Card key={tone} data-finance={tone} className="gap-0 py-3 shadow-none">
            <CardContent className="flex min-w-0 items-center gap-2 px-3">
              <span data-finance-icon className="grid size-8 shrink-0 place-items-center rounded-md"><Icon className="size-4" aria-hidden="true"/></span>
              <div className="grid min-w-0 gap-0.5"><span className="text-xs text-muted-foreground">{label}</span>
                <strong className="break-words text-base tabular-nums">{value}</strong></div>
            </CardContent>
          </Card>)}
        </div>
        <Card className="gap-2 py-3 shadow-none"><CardContent className="flex flex-wrap items-end gap-2 px-3">
          {!allDates && <DashboardPeriod compact value={period} onChange={(value) => { setPeriod(value); setPage(0); }} />}
          <CustomerStatusFilter value={customerStatus} onChange={status=>{setCustomerStatus(status);setPage(0);}}/>
          <PortfolioSelect label={t("Período","Period")} value={allDates ? "all" : "month"} options={[["all",t("Todas las fechas","All dates")],["month",t("Mes de creación","Creation month")]]}
            onChange={(value) => { setAllDates(value==="all"); setPage(0); }} />
          <PortfolioSelect label={t("Locación","Location")} value={activeLocation} disabled={locationOptions.length<=1}
            options={[...(locationOptions.length!==1 ? [["",locationOptions.length ? t("Todas","All") : t("Sin locaciones","No locations")]] : []), ...locationOptions.map((value)=>[value,value])]}
            onChange={(value)=>{setLocation(value);setSeller("");setRoute("");setPage(0);}} />
          <PortfolioSelect label={t("Vendedor","Sales rep")} value={seller} options={[["",t("Todos","All")],...filterOptions(byLocation.map(item=>item.seller)).map(value=>[value,value])]}
            onChange={(value)=>{setSeller(value);setRoute("");setPage(0);}} />
          <PortfolioSelect label={t("Ruta","Route")} value={route} options={[["",t("Todas","All")],...filterOptions(bySeller.map(item=>item.route)).map(value=>[value,value])]}
            onChange={(value)=>{setRoute(value);setPage(0);}} />
          <label className="grid min-w-40 flex-1 gap-1 text-xs">{t("Buscar cliente","Find customer")}
            <Input type="search" value={search} onChange={(event)=>{setSearch(event.target.value);setPage(0);}} /></label>
        </CardContent></Card>
        {!allDates && !snapshot.customers.some(customer=>customer.invoices.some(invoice=>invoice.created)) &&
          <p role="status" className="text-sm text-muted-foreground">{t("La cartera no contiene fechas de creación.","The portfolio does not contain creation dates.")}</p>}
        <ReceivablesCharts rows={summary} today={today} onFilter={filter=>{setChartFilter(filter);if(!explicitTableFilters)setTableFilters(previous=>({...previous,state:""}));setPage(0);}}/>
        <div className="grid min-w-0 items-start gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
          <section className="min-w-0">
          <Card className="min-w-0 gap-3 py-3 shadow-none"><CardContent className="grid min-w-0 gap-3 px-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="m-0 mr-auto text-sm font-semibold">{t("Cartera de clientes","Customer portfolio")}</h2>
              <DropdownMenu><DropdownMenuTrigger asChild><Button type="button" variant="outline" size="sm"><SlidersHorizontal/>{t("Columnas","Columns")}</Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">{columns.map(column=><DropdownMenuCheckboxItem key={column} checked={visibleColumns.includes(column)} disabled={column==="customer"}
                  onCheckedChange={checked=>setVisibleColumns(previous=>checked?[...previous,column]:previous.filter(item=>item!==column))}>{columnLabels[column]}</DropdownMenuCheckboxItem>)}</DropdownMenuContent>
              </DropdownMenu>
              <Button type="button" variant="outline" size="sm" disabled={exporting || !visible.length} onClick={()=>void exportPortfolio()}>{exporting?<OpsLoader>{t("Exportando…","Exporting…")}</OpsLoader>:t("Exportar cartera CSV","Export portfolio CSV")}</Button>
            </div>
            <ReceivablesFilters onOpen={()=>setTermsRequested(true)} value={tableFilters} rows={summarizePortfolio(filtered.map(row=>({...row,terms:row.id?terms[row.id]:row.terms})),today)}
              onChange={next=>{setExplicitTableFilters(true);setTableFilters(next);setPage(0);}}/>
            {chartFilter&&<Badge variant="secondary" asChild><button type="button" className="w-fit" onClick={()=>{setChartFilter(undefined);if(!explicitTableFilters)setTableFilters(previous=>({...previous,state:"overdue"}));setPage(0);}}
              aria-label={t("Quitar filtro del gráfico","Remove chart filter")+" "+chartFilter.label}>{t("Gráfico","Chart")}: {chartFilter.label}{chartFilter.reference&&" · "+chartFilter.reference}<X/></button></Badge>}
            {exportError && <p role="alert">{exportError}</p>}
            <p className="m-0 text-xs text-muted-foreground">{visible.length} {t("clientes en la tabla","customers in this table")}</p>
            {visible.length ? <Table aria-label={t("Cartera de clientes","Customer portfolio")}>
              <TableHeader><TableRow>{columns.filter(column=>visibleColumns.includes(column)).map(column=>
                <TableHead key={column} className={column==="balance"?"hidden text-right sm:table-cell":column==="customer"||column==="sales"?undefined:"hidden sm:table-cell"} aria-sort={sort.key===column?(sort.descending?"descending":"ascending"):"none"}>
                  <Button type="button" variant="ghost" size="sm" onClick={()=>{setSort({key:column,descending:sort.key===column?!sort.descending:column==="balance"||column==="state"});setPage(0);}}>
                    {columnLabels[column]}<ArrowDownUp/></Button>
                </TableHead>)}<TableHead>{t("Acciones","Actions")}</TableHead></TableRow></TableHeader>
              <TableBody>{visiblePage.map(row=>{
                const item=row.customer;
                const cells={
                  customer:<><Button type="button" variant="link" className="h-auto whitespace-normal px-0 text-left" disabled={!item.id} onClick={()=>void openCustomer(item)}>{item.name}</Button>
                    {item.id&&commercial?.rows?.has(item.id)&&<span className="hidden sm:inline"><CommercialBadge score={commercial.rows.get(item.id)?.score??null}/></span>}</>,
                  sales:<><ActionTooltip label={item.seller}><span className="hidden sm:inline" tabIndex={item.seller?0:undefined}>{item.seller.trim().split(/\s+/)[0]||"—"}</span></ActionTooltip>
                    <span className="block text-xs text-muted-foreground">{item.route||"—"}</span></>,
                  balance:metric(row.balance),
                  state:<Badge variant="outline" data-tone={row.overdue?"danger":row.unknown?"neutral":"success"}>
                    {row.overdue?row.age+" "+t("días vencidos","days overdue"):row.unknown?t("Sin fecha","No date"):t("Al día","Current")}</Badge>,
                  invoice:item.invoices.map(invoice=><div key={invoice.number}><InvoiceLink invoice={invoice}/></div>),
                  created:item.invoices.map(invoice=><div key={invoice.number}>{shortDate(invoice.created)}</div>),
                  due:item.invoices.map(invoice=><div key={invoice.number}>{shortDate(invoice.due)}</div>),
                };
                return <TableRow key={customerKey(item)}>{columns.filter(column=>visibleColumns.includes(column)).map(column=><TableCell key={column}
                  className={column==="balance"?"hidden text-right tabular-nums sm:table-cell":column==="customer"?"min-w-24 whitespace-normal":column==="sales"?"whitespace-normal":"hidden sm:table-cell"}>{cells[column]}</TableCell>)}
                  <TableCell><ActionTooltip label={t("Abrir ficha","Open customer")}><Button type="button" variant="ghost" size="icon" disabled={!item.id}
                    onClick={()=>void openCustomer(item)} aria-label={t("Abrir ficha de","Open customer")+" "+item.name}><Eye/></Button></ActionTooltip></TableCell>
                </TableRow>;
              })}</TableBody>
            </Table> : <p role="status" className="text-sm text-muted-foreground">{t("Sin facturas abiertas para estos filtros.","No open invoices match these filters.")}</p>}
            {visible.length>pageSize && <RecordPagination page={currentPage} hasNext={(currentPage+1)*pageSize<visible.length} busy={restoring} onChange={setPage} />}
          </CardContent></Card>
          </section>
          <Card className="min-w-0 gap-2 py-3 shadow-none"><CardContent className="grid gap-2 px-3">
            <h2 className="m-0 text-sm font-semibold">{t("Prioridades","Priorities")}</h2>
            <PortfolioSelect label={t("Orden de prioridad","Priority order")} value={priority} options={[
              ["overdue",t("Mayor saldo vencido","Largest overdue balance")],["oldest",t("Mayor antigüedad","Oldest debt")],
              ["upcoming",t("Próximos vencimientos","Upcoming due dates")],["multiple",t("Múltiples facturas","Multiple invoices")],
            ]} onChange={setPriority}/>
            {prioritized.map(row=><div key={customerKey(row.customer)} className="grid gap-1 border-t border-border py-2 text-xs">
              <Button type="button" variant="link" className="h-auto justify-start whitespace-normal px-0 text-left" disabled={!row.customer.id} onClick={()=>void openCustomer(row.customer)}>
                <Eye/>{row.customer.name}</Button>
              <span className="tabular-nums">{priority==="upcoming"?shortDate(row.nextDue??""):priority==="multiple"?row.customer.invoices.length+" "+t("facturas","invoices"):metric(row.overdue)+" · "+row.age+" "+t("días","days")}</span>
              {row.overdue>0 && <Progress value={100*row.overdue/row.balance} aria-label={t("Proporción del saldo vencido","Overdue share of balance")}/>}
            </div>)}
            {!prioritized.length&&<p className="m-0 text-xs text-muted-foreground">{t("Sin clientes para esta prioridad.","No customers for this priority.")}</p>}
          </CardContent></Card>
        </div>
      </>}
    </>}
    {detailError && <p role="alert">{t("No se pudo abrir la ficha del cliente.","Could not open customer record.")}</p>}
    {detail&&<CustomerDialog customer={detail} companyId={companyId} account={operator.company.netsuite_account} internalOnly showHistory onClose={()=>setDetail(undefined)}/>}
  </section>;
}

function PortfolioSelect({label,value,options,onChange,disabled}: {
  label:string;value:string;options:string[][];onChange:(value:string)=>void;disabled?:boolean;
}) {
  return <div className="grid min-w-28 gap-1 text-xs"><span>{label}</span>
    <Select value={value || "*"} onValueChange={next=>onChange(next==="*" ? "" : next)} disabled={disabled}>
      <SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>{options.map(([key,text])=><SelectItem key={key} value={key || "*"}>{text}</SelectItem>)}</SelectContent>
    </Select>
  </div>;
}
function InvoiceLink({ invoice }: { invoice: OpenInvoice }) {
  const t = usePortalText();
  const href = transactionLink(invoice.number, invoice.id);
  return href ? <ActionTooltip label={invoice.id ? "Abrir factura en NetSuite" : "Buscar este número exacto en NetSuite"}><a target="_blank" rel="noreferrer" href={href}>{invoice.number}</a></ActionTooltip> : <span>{invoice.number}</span>;
}
