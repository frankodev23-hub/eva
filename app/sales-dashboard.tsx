"use client";

import { demoMode } from "./demo-read";
import { OpsLoader } from "./ops-loader";
import { CommercialBadge, CommercialMethodology } from "./commercial-methodology";
import { useCommercial } from "./commercial-reader";

import { Archive, ArrowDown, ArrowDownUp, ArrowUp, Calculator, ChartNoAxesCombined, ChartPie, DollarSign, Download, Eye, LayoutDashboard, Package, Percent, ReceiptText, SlidersHorizontal, TrendingUp, UsersRound, X } from "lucide-react";
import { ActionTooltip } from "./ui/action-tooltip";
import { usePortalText } from "./account-menu";
import { InternalTab } from "./internal-tab";
import { PageHeader } from "./executive-components";
import { SharedModal } from "./shared-modal";
import { Button } from "./ui/shadcn/button";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "./ui/shadcn/combobox";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "./ui/shadcn/sheet";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabase } from "./client";
import { Card, CardContent } from "./ui/shadcn/card";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";
import { SalesDataTable as Table } from "./sales-data-table";
import { DateRangePicker } from "./ui/date-picker";
import { CommercialTrend } from "./commercial-trend";
import { DashboardPeriod } from "./dashboard-period";
import { Loading } from "./dashboard-ui";
import { Badge } from "./ui/shadcn/badge";
import { Input } from "./ui/shadcn/input";
import { Tabs, TabsList, TabsTrigger } from "./ui/shadcn/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "./ui/shadcn/dropdown-menu";
import { RecordPagination } from "./ui/record-pagination";
import { ExactDocumentDialog, findExactDocuments, type ExactDocument } from "./exact-documents";
import { GeneralSalesTrend, SalesBarChart } from "./general-sales-charts";
import { SalesReportControls, type SalesView } from "./sales-report-controls";
import { SalesChartLayout } from "./sales-chart-layout";
import type { ChartDataset } from "./sales-chart-export";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "./ui/shadcn/command";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/shadcn/popover";
import { Icon } from "./eva-icon";
import { CompactSalesHistory } from "./compact-sales-history";
import { WorkbenchChart } from "./workbench-chart";
import { type SalesInvoice as Invoice } from "./netsuite-sync";
import { SalesCustomerLink, SalesCustomerProvider } from "./sales-customer-link";
import { SalesVisitBoard } from "./sales-visit-board";
import { salesCsv } from "./sales-trend";
import { comparisonRange, intervalDays, type ComparisonMode, type ComparisonRange } from "./sales-analysis";
import { SalesPeriodComparison } from "./sales-period-comparison";
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "./ui/shadcn/breadcrumb";

type CrossDimension="seller"|"location"|"route"|"customer"|"product"|"day";

type PeriodAmount = Pick<Summary,"total"|"count"|"pending">;
type Summary = {
  count: number; available: number; customers_count: number; total: number;
  months: Record<string, number>; pending: string[];
  customers: { name: string; amount: number; count: number; first: string; last: string }[];
  routes: { name: string; amount: number; count: number; customers: number }[];
  sellers: Record<string, number>; locations: Record<string, number>;
  period_customers: Record<string, number>; options: Record<string, string[]>;
};
type SalesSync = {
  day: string;
  modified_day: string | null;
  baseline_day: string | null;
  priority_day?: string | null;
  current_covered: boolean;
  observed_at: string | null;
  data_version: string | null;
  last_closed_block: string | null;
};
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const today = () => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "America/New_York" }).format(new Date());
const monthLabel = new Intl.DateTimeFormat("es", { month: "short", year: "numeric", timeZone: "UTC" });
const pageSize = 25;
const paymentLabels: Record<string, string> = {
  cash: "Efectivo", check: "Cheque", transfer: "Transferencia", invoice: "Factura",
  pending: "Pendiente", unpaid: "No pagó", other: "Otro",
};
const normalized = (value: string) => (value ?? "").trim().toLocaleLowerCase();
function SortHeader({ label, active, direction, onClick, compact }: { label: string; active: boolean; direction: "asc" | "desc"; onClick: () => void; compact?: boolean }) {
  if (compact) {
    const Indicator = !active ? ArrowDownUp : direction==="asc" ? ArrowUp : ArrowDown;
    return <TableHead scope="col" className="h-8 px-1" aria-sort={active ? (direction==="asc"?"ascending":"descending") : "none"}>
      <Button type="button" variant="ghost" size="xs" className="h-auto min-h-8 max-w-full whitespace-normal break-words border-0 bg-transparent px-0 text-left text-foreground" onClick={onClick}>
        {label}<Indicator aria-hidden="true" />
      </Button>
    </TableHead>;
  }
  return <th scope="col" aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : "none"}>
    <button type="button" className="eva-sort-button" onClick={onClick}>{label}<span aria-hidden="true">{active ? direction === "asc" ? " ↑" : " ↓" : " ↕"}</span></button>
  </th>;
}
type ProductBreakdown = {
  documents: number; matched: number; line_count: number; cost_lines: number; profit_lines: number;
  cost: number | null; profit: number | null; margin: number | null;
  products: { item_id: number | null; label: string; unit: string | null; quantity: number | null; amount: number;
    cost: number | null; profit: number | null; margin: number | null; line_count: number; cost_lines: number; profit_lines: number }[];
};

function ProductSummary({ data, profitability, unit }: { data: ProductBreakdown;profitability:boolean;unit:string }) {
  const [page,setPage]=useState(0);
  const [order,setOrder]=useState<"desc"|"asc">("desc");
  const ordered=[...data.products].sort((a,b)=>order==="asc"?a.amount-b.amount:b.amount-a.amount);
  const currentPage=Math.min(page,Math.max(0,Math.ceil(ordered.length/12)-1));
  const unitRows=data.products.filter(product=>unit&&product.unit===unit&&product.quantity!=null);
  return <>
    <p>{data.matched} de {data.documents} facturas con líneas comprobadas.
      {profitability&&data.cost_lines < data.line_count && " La cobertura de costos es parcial."}
      {profitability&&data.profit_lines < data.line_count && " La utilidad y el margen solo incluyen las líneas con estimación."}</p>
    {profitability&&<dl className="m-0 grid grid-cols-2 gap-2 sm:grid-cols-3">{[
      {label:"Costo estimado",Icon:DollarSign,tone:"invoice",value:data.cost==null?"—":money.format(data.cost)},
      {label:"Utilidad estimada",Icon:TrendingUp,tone:data.profit!=null&&data.profit<0?"overdue":"current",value:data.profit==null?"—":money.format(data.profit)},
      {label:"Margen estimado",Icon:Percent,tone:data.margin!=null&&data.margin<0?"overdue":"promise",value:data.margin==null?"—":data.margin+"%"},
    ].map(({label,Icon,tone,value})=><Card key={label} data-finance={tone} className="gap-0 py-2 shadow-none">
      <CardContent className="flex min-w-0 items-center gap-2 px-2.5"><span data-finance-icon className="grid size-7 shrink-0 place-items-center rounded-md"><Icon className="size-4" aria-hidden="true"/></span>
        <div className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="m-0 break-words font-semibold tabular-nums">{value}</dd></div></CardContent>
    </Card>)}</dl>}
    {!profitability&&unitRows.length>0&&<Card data-finance="payment" className="w-fit gap-0 py-2 shadow-none"><CardContent className="flex items-center gap-2 px-2.5">
      <span data-finance-icon className="grid size-7 place-items-center rounded-md"><Package className="size-4" aria-hidden="true"/></span>
      <div><p className="m-0 text-xs text-muted-foreground">Unidades vendidas · muestra · {unit}</p>
        <p className="m-0 font-semibold tabular-nums">{unitRows.reduce((sum,row)=>sum+(row.quantity??0),0).toLocaleString()}</p></div>
    </CardContent></Card>}
    {!!data.products.length && <Table aria-label="Productos comerciales">
      <TableHeader><TableRow><TableHead>Producto</TableHead><TableHead>Unidad</TableHead><TableHead className="text-right">Cantidad</TableHead>
        <TableHead aria-sort={order==="asc"?"ascending":"descending"} className="text-right">
          <Button variant="ghost" size="sm" onClick={()=>{setOrder(order==="asc"?"desc":"asc");setPage(0);}}>Importe {order==="asc"?<ArrowUp/>:<ArrowDown/>}</Button>
        </TableHead>
        {profitability&&["Costo est.","Utilidad est.","Margen est."].map(label=><TableHead className="text-right" key={label}>{label}</TableHead>)}
      </TableRow></TableHeader>
      <TableBody>{ordered.slice(currentPage*12,currentPage*12+12).map(product=><TableRow key={JSON.stringify([product.item_id,product.label,product.unit])}>
        <TableCell className="whitespace-normal">{product.label}</TableCell><TableCell>{product.unit??"—"}</TableCell>
        <TableCell className="text-right tabular-nums">{product.quantity?.toLocaleString("es",{maximumFractionDigits:6})??"—"}</TableCell>
        <TableCell className="text-right tabular-nums">{money.format(product.amount)}</TableCell>
        {profitability&&<>
          <TableCell className="text-right">{product.cost===null?"—":money.format(product.cost)}{product.cost!==null&&product.cost_lines<product.line_count&&" · parcial"}</TableCell>
          <TableCell className="text-right">{product.profit===null?"—":money.format(product.profit)}{product.profit!==null&&product.profit_lines<product.line_count&&" · parcial"}</TableCell>
          <TableCell className="text-right">{product.margin===null?"—":product.margin+"%"}{product.margin!==null&&product.profit_lines<product.line_count&&" · parcial"}</TableCell>
        </>}
      </TableRow>)}</TableBody>
    </Table>}
    {ordered.length>12&&<RecordPagination page={currentPage} hasNext={(currentPage+1)*12<ordered.length} onChange={setPage}/>}
  </>;
}

export function SalesDashboard({ companyId, cad, revision = 0, personal = false, account = null, canEditVisits = true, management = false, scopedGeneral = false, assignedLocations = [], viewer }: { companyId: string; cad: boolean; revision?: number; personal?: boolean; account?: string | null; canEditVisits?: boolean; management?: boolean; scopedGeneral?: boolean; assignedLocations?: string[]; viewer?:string }) {
  const t = usePortalText();
  const showDiagnostics = management && !personal;
  const general = showDiagnostics || scopedGeneral;
  const [generalTab,setGeneralTab]=useState("summary");
  const [chartRevision,setChartRevision]=useState(0);
  const [salesDates,setSalesDates]=useState<{from:string;to:string}>();
  const [columns,setColumns]=useState(["number","date","customer","seller","location","amount"]);
  const [openedDocument,setDocument]=useState<ExactDocument>();
  const [documentError,setDocumentError]=useState(false);
  const [unit,setUnit]=useState("");
  const [productSearch,setProductSearch]=useState("");
  async function openInvoice(number:string) {
    setDocumentError(false);
    try{
      const documents=await findExactDocuments(companyId,number,"sales");
      if(documents.length!==1){setDocumentError(true);return;}
      setDocument(documents[0]);
    }catch{setDocumentError(true);}
  }
  const [period, setPeriod] = useState(() => today().slice(0, 7));
  const [viewEnd, setViewEnd] = useState(period);
  const [range, setRange] = useState("month");
  const [appliedRange, setAppliedRange] = useState<{ from: string; to: string }>();
  const [rangeOpen,setRangeOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(period);
  const [draftTo, setDraftTo] = useState(viewEnd);
  function openRange() { setDraftFrom(period); setDraftTo(viewEnd); setRangeOpen(true); }
  const [retry, setRetry] = useState(0);
  const [summary, setSummary] = useState<Summary>();
  const lastSummaryQuery = useRef("");
  const lastDetailQuery = useRef("");
  const [salesSync, setSalesSync] = useState<{ companyId: string; status: SalesSync }>();
  const [visible, setVisible] = useState<Invoice[]>([]);
  const commercial=useCommercial(companyId,general?
    [...new Set(visible.flatMap(row=>typeof row.customerId==="string"&&row.customerId?[row.customerId]:[]))]:[]);
  const [detailError, setDetailError] = useState("");
  const [detailLoading, setDetailLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [tab, setTab] = useState<"sales" | "visits" | "history">(cad || personal || general ? "sales" : "visits");
  const [cross,setCross]=useState<Partial<Record<CrossDimension,string>>>({});
  const [baseSeller, setSeller] = useState("");
  const seller=cross.seller??baseSeller;
  const [selectedLocation, setLocation] = useState("");
  const locations = [...new Map(assignedLocations.map((name) => [normalized(name), name])).values()];
  const restrictLocations=personal;
  const requestedLocation=cross.location??selectedLocation;
  const location = restrictLocations && locations.length === 1 ? locations[0] :
    restrictLocations && !locations.includes(requestedLocation) ? "" : requestedLocation;
  const [baseRoute, setRoute] = useState("");
  const route=cross.route??baseRoute;
  const [payment, setPayment] = useState("");
  const [baseCustomer, setCustomer] = useState("");
  const customer=cross.customer??baseCustomer;
  const [minimum, setMinimum] = useState("");
  const [maximum, setMaximum] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("date-desc");
  const [routeSort, setRouteSort] = useState<"amount-desc" | "amount-asc" | "name-asc" | "count-desc" | "customers-desc">("amount-desc");
  const [page, setPage] = useState(0);
  const [advanced, setAdvanced] = useState(false);
  const [sellerFiltersOpen,setSellerFiltersOpen] = useState(false);
  const [customerOptionsPortal,setCustomerOptionsPortal] = useState<HTMLDivElement | null>(null);

  const activeFilters = [location && locations.length !== 1, route, payment, customer, minimum, maximum, query].filter(Boolean).length;
  const minimumCents = minimum === "" ? -Infinity : Math.round(Number(minimum) * 100);
  const maximumCents = maximum === "" ? Infinity : Math.round(Number(maximum) * 100);
  const invalidAmount = minimumCents > maximumCents || (minimum !== "" && !Number.isFinite(minimumCents)) || (maximum !== "" && !Number.isFinite(maximumCents));
  const businessDay = today();
  const rolling = new Date(businessDay + "T00:00:00Z");
  rolling.setUTCDate(rolling.getUTCDate() - (range === "week" && personal ? (rolling.getUTCDay() + 6) % 7 : range === "week" ? 6 : 29));
  const customFrom = management && appliedRange ? appliedRange.from : period;
  const customTo = management && appliedRange ? appliedRange.to : viewEnd;
  const requestedFrom = range==="custom"&&general&&salesDates ? salesDates.from : range === "custom" ? customFrom + "-01" : range === "day" ? businessDay : range === "year" ? businessDay.slice(0,4) + "-01-01" :
    range === "month" ? businessDay.slice(0,7) + "-01" : rolling.toISOString().slice(0,10);
  const firstMonth = cross.day??(requestedFrom < "2025-01-01" ? "2025-01-01" : requestedFrom);
  const [year, month] = customTo.split("-").map(Number);
  const endOfMonth = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const lastDate = cross.day??(range==="custom"&&general&&salesDates ? salesDates.to : range !== "custom" || endOfMonth > businessDay ? businessDay : endOfMonth);
  const archiveStart = firstMonth;
  const archiveEnd = lastDate;
  const filters = useMemo(() => ({
    seller, location, route, payment, customer, query,
    minimum: invalidAmount || minimum === "" ? null : Math.round(Number(minimum) * 100),
    maximum: invalidAmount || maximum === "" ? null : Math.round(Number(maximum) * 100),
  }), [seller, location, route, payment, customer, query, minimum, maximum, invalidAmount]);
  const commercialStatus = salesSync?.companyId === companyId ? salesSync.status : undefined;
  const commercialVersion = commercialStatus?.data_version;
  const comparisonKey = JSON.stringify([companyId, firstMonth, lastDate, filters, commercialVersion, revision]);
  const [trendReport,setTrendReport]=useState<{key:string;data?:ChartDataset}>();
  const reportTrend=useCallback((data:ChartDataset|undefined)=>setTrendReport({key:comparisonKey,data}),[comparisonKey]);
  const [products, setProducts] = useState<{ key: string; data?: ProductBreakdown; error?: string }>();
  const [periodTotals, setPeriodTotals] = useState<{ key: string; entries: Record<string, PeriodAmount> }>();
  const quickPeriods = useMemo(() => {
    const monday = new Date(businessDay + "T00:00:00Z");
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
    return {
      day: businessDay, week: monday.toISOString().slice(0, 10),
      month: businessDay.slice(0, 7) + "-01", year: businessDay.slice(0, 4) + "-01-01",
    };
  }, [businessDay]);
  const periodKey = JSON.stringify([companyId, filters, businessDay, commercialVersion, revision, retry]);
  useEffect(() => {
    if (!personal || !cad || !supabase || tab !== "sales") return;
    const client = supabase;
    const controller = new AbortController();
    async function loadPeriods() {
      const byStart = new Map<string, PeriodAmount>();
      const entries: Record<string, PeriodAmount> = {};
      for (const [periodId, from] of Object.entries(quickPeriods)) {
        if (controller.signal.aborted) return;
        let result = byStart.get(from);
        if(!result&&demoMode&&periodId==="year"){
          // Anonymous read sessions have a shorter query budget. Only combine disjoint periods.
          const sum:PeriodAmount={total:0,count:0,pending:[]};
          let cursor=from;
          while(cursor<=businessDay){
            const boundary=new Date(cursor+"T00:00:00Z");
            boundary.setUTCMonth(boundary.getUTCMonth()+3);
            const next=boundary.toISOString().slice(0,10);
            boundary.setUTCDate(boundary.getUTCDate()-1);
            const end=next>businessDay?businessDay:boundary.toISOString().slice(0,10);
            const {data,error}=await client.rpc("eva_sales_summary",{target_company:companyId,
              first_day:cursor,last_day:end,portfolio_from:cursor,portfolio_to:end,filters}).abortSignal(controller.signal);
            if(controller.signal.aborted)return;
            if(error||!Number.isSafeInteger(data?.total)||!Number.isSafeInteger(data?.count))return;
            sum.total+=data.total;sum.count+=data.count;sum.pending.push(...(data.pending??[]));
            cursor=next;
          }
          result=sum;
        }
        if (!result) {
          const response = await client.rpc("eva_sales_summary", {
            target_company: companyId, first_day: from, last_day: businessDay,
            portfolio_from: from, portfolio_to: businessDay, filters,
          }).abortSignal(controller.signal);
          if (controller.signal.aborted) return;
          if (response.error || !response.data) continue;
          result = response.data as Summary;
          byStart.set(from, result);
        }
        entries[periodId] = result;
        setPeriodTotals({ key: periodKey, entries: { ...entries } });
      }
    }
    const timer = window.setTimeout(() => void loadPeriods(), 300);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [personal, cad, tab, companyId, filters, businessDay, periodKey, quickPeriods]);

  async function loadProducts() {
    if (!supabase || !general) return;
    setProducts({ key: comparisonKey });
    const { data, error } = await supabase.rpc("eva_sales_products", { c: companyId, first_day: firstMonth, last_day: lastDate, filters });
    setProducts({ key: comparisonKey, data: data ?? undefined, error: error?.message });
  }
  const breakdown = products?.key === comparisonKey ? products : undefined;
  const productLabel=(product:ProductBreakdown["products"][number])=>[product.label,product.unit].filter(Boolean).join(" · ");
  const displayedProducts=breakdown?.data?.products.filter(product=>normalized(product.label).includes(normalized(productSearch))
    && (!cross.product||productLabel(product)===cross.product))??[];
  const [comparisonMode,setComparisonMode]=useState<ComparisonMode>("none");
  const [customComparison,setCustomComparison]=useState<ComparisonRange>();
  const reference=comparisonRange(comparisonMode,firstMonth,lastDate,customComparison);
  const previousFrom=reference?.start,previousTo=reference?.end;
  const requestedComparisonKey=JSON.stringify([comparisonKey,previousFrom,previousTo]);
  const [comparison, setComparison] = useState<{ key: string; status: "loading" | "incomplete" | "error" | "ready"; total?: number; customers?: Record<string, number> }>();
  useEffect(()=>{
    if(!supabase||!previousFrom||!previousTo||invalidAmount||tab!=="sales")return;
    const key=requestedComparisonKey;
    if(previousFrom<"2025-01-01"||previousTo>businessDay||previousFrom>previousTo||
        intervalDays({start:previousFrom,end:previousTo})>367){
      setComparison({key,status:"incomplete"});return;
    }
    const controller=new AbortController();
    setComparison({key,status:"loading"});
    void supabase.rpc("eva_sales_summary",{target_company:companyId,first_day:previousFrom,last_day:previousTo,
      portfolio_from:previousFrom,portfolio_to:previousTo,filters}).abortSignal(controller.signal).then(({data,error})=>{
      if(controller.signal.aborted)return;
      if(error)setComparison({key,status:"error"});
      else if(!data||!Number.isSafeInteger(data.total))setComparison({key,status:"incomplete"});
      else setComparison({key,status:data.pending?.length||previousTo===businessDay?"incomplete":"ready",total:data.total,customers:data.period_customers});
    });
    return ()=>controller.abort();
  },[previousFrom,previousTo,requestedComparisonKey,businessDay,companyId,filters,invalidAmount,tab]);
  const referenceResult=comparison?.key===requestedComparisonKey&&reference?comparison:undefined;

  useEffect(() => {
    if (!cad || tab !== "sales" || !supabase) return;
    const client = supabase;
    const controller = new AbortController();
    let checking = false;
    async function refreshCommercialStatus() {
      if (checking || document.hidden || controller.signal.aborted) return;
      checking = true;
      try {
        const request = !showDiagnostics
          ? client.rpc("eva_seller_sales_health", { c: companyId })
          : client.rpc("eva_sales_live_status", { target_company: companyId });
        const { data } = await request.abortSignal(controller.signal);
        if (!controller.signal.aborted && data) setSalesSync({ companyId, status: data as SalesSync });
      } finally { checking = false; }
    }
    void refreshCommercialStatus();
    const timer = window.setInterval(refreshCommercialStatus, 30_000);
    document.addEventListener("visibilitychange", refreshCommercialStatus);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshCommercialStatus);
    };
  }, [companyId, cad, tab, showDiagnostics]);

  useEffect(() => {
    if (!cad || tab !== "sales" || !supabase) return;
    const controller = new AbortController();
    const queryKey = JSON.stringify([companyId, firstMonth, lastDate, archiveStart, archiveEnd, filters]);
    if (lastSummaryQuery.current !== queryKey) setSummary(undefined);
    lastSummaryQuery.current = queryKey;
    setLoading(true); setError("");
    void supabase.rpc("eva_sales_summary", {
      target_company: companyId, first_day: firstMonth, last_day: lastDate,
      portfolio_from: archiveStart, portfolio_to: archiveEnd, filters,
    }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error) setError(error.message);
      else setSummary(data as Summary);
      setLoading(false);
    });
    return () => controller.abort();
  }, [companyId, firstMonth, lastDate, archiveStart, archiveEnd, cad, tab, revision, retry, filters, commercialVersion]);

  const count = summary?.count ?? 0;
  const currentPage = Math.max(0, Math.min(page, Math.max(0, Math.ceil(count / pageSize) - 1)));
  useEffect(() => {
    if (!cad || tab !== "sales" || !supabase) return;
    const controller = new AbortController();
    const queryKey = JSON.stringify([companyId, firstMonth, lastDate, filters, sort, currentPage]);
    if (lastDetailQuery.current !== queryKey) setVisible([]);
    lastDetailQuery.current = queryKey;
    setDetailError(""); setDetailLoading(true);
    void supabase.rpc("eva_sales_page", {
      target_company: companyId, first_day: firstMonth, last_day: lastDate,
      filters, sort_by: sort, page_number: currentPage,
    }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error) setDetailError(error.message);
      else setVisible((data ?? []) as Invoice[]);
      setDetailLoading(false);
    });
    return () => controller.abort();
  }, [companyId, firstMonth, lastDate, cad, tab, revision, retry, filters, sort, currentPage, commercialVersion]);

  const openMonth = businessDay.slice(0, 7) + "-01";
  const partialMonths = summary?.pending ?? [];
  const pendingMonths = commercialStatus?.current_covered && commercialStatus.day === lastDate
    ? partialMonths.filter((month) => month !== openMonth) : partialMonths;
  const periodHasMeasuredAmounts = pendingMonths.length === 0 || count > 0;
  async function exportSales() {
    if (!supabase) return;
    setExporting(true);
    setExportError("");
    try {
      const { data, error } = await supabase.rpc("eva_sales_csv_rows", {
        target_company: companyId, first_day: firstMonth, last_day: lastDate, filters,
      });
      if (error) throw new Error(error.message);
      const url = URL.createObjectURL(new Blob(["\uFEFF", salesCsv(data)], {type:"text/csv;charset=utf-8"}));
      const link = document.createElement("a");
      link.href = url;
      link.download = `ventas-${firstMonth}-${lastDate}${partialMonths.length ? "-disponibles" : ""}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "No se pudo exportar el período.");
    } finally { setExporting(false); }
  }
  const hasData = Boolean(summary?.available);
  const saleRoute = (row: Invoice) => row.route?.trim() || "";
  const salePayment = (row: Invoice) => row.paymentMethod?.trim().toLowerCase() || "";
  const options = (field: string) => summary?.options[field] ?? [];
  const routes = options("route");
  const payments = options("payment");
  const customers = options("customer");
  const periodRanking: [string,number][] = (personal
    ? (summary?.customers ?? []).map(({name,amount}): [string,number] => [name,amount])
    : Object.entries(summary?.period_customers ?? {})).sort((a,b) => b[1]-a[1]).slice(0,10);
  const comparisonCustomers = referenceResult?.status==="ready"&&!pendingMonths.length?referenceResult.customers:undefined;
  const currentCustomers = summary?.period_customers ?? {};
  const customerChanges = comparisonCustomers ? Object.keys(currentCustomers).filter((label) => Object.hasOwn(comparisonCustomers, label))
    .map((label) => ({label,value:currentCustomers[label] - comparisonCustomers[label]}))
    .filter(({value}) => value !== 0).sort((a,b) => Math.abs(b.value) - Math.abs(a.value)).slice(0,10) : [];
  const formatCents = (value: number) => money.format(value / 100);
  const total = summary?.total ?? 0;
  const rankedRoutes = summary?.routes ?? [];
  const sortedRoutes = [...rankedRoutes].sort((a,b) => routeSort === "amount-asc" ? a.amount-b.amount : routeSort === "name-asc" ? a.name.localeCompare(b.name) : routeSort === "count-desc" ? b.count-a.count : routeSort === "customers-desc" ? b.customers-a.customers : b.amount-a.amount);
  const rank = (field: "seller" | "location") =>
    Object.entries((field === "seller" ? summary?.sellers : summary?.locations) ?? {})
      .sort((a,b) => b[1]-a[1]).map(([label,value]) => ({label,value}));
  const viewKey=viewer?JSON.stringify(["eva:bi",viewer,companyId,management?"management":"scoped"]):undefined;
  const chartKey=(suffix:string)=>viewKey?viewKey+":"+suffix:undefined;
  const reportPeriod=`${firstMonth} – ${lastDate}`;
  const chartFilters=Object.values(filters).filter(value=>value!==null&&value!=="").map(String);
  const customerRows=Object.entries(currentCustomers).map(([label,value])=>({label,value}));
  const routeRows=rankedRoutes.map(row=>({label:row.name,value:row.amount}));
  const dataset=(title:string,rows:ChartDataset["rows"]):ChartDataset=>({
    title,rows,period:reportPeriod,filters:chartFilters,metric:t("Importe facturado","Invoiced amount"),format:formatCents,scale:100,
  });
  const reportData=summary&&!loading&&!error?[
    ...(trendReport?.key===comparisonKey&&trendReport.data?[trendReport.data]:[]),
    dataset(t("Indicadores de facturación","Invoicing metrics"),[{label:t("Facturación","Invoiced amount"),value:total}]),
    dataset(t("Ventas por vendedor","Sales by rep"),rank("seller")),
    dataset(t("Ventas por locación","Sales by location"),rank("location")),
    dataset(t("Ventas por ruta","Sales by route"),routeRows),
    dataset(t("Ventas por cliente","Sales by customer"),customerRows),
    ...(reference&&referenceResult?.total!==undefined?[{...dataset(t("Comparativa de períodos","Period comparison"),[
      {label:`${firstMonth} – ${lastDate}`,value:total},{label:`${reference.start} – ${reference.end}`,value:referenceResult.total},
    ]),period:`${firstMonth} – ${lastDate} / ${reference.start} – ${reference.end}`,additive:false,
      filters:[...chartFilters,...(pendingMonths.length||referenceResult.status!=="ready"?[t("Cobertura parcial","Partial coverage")]:[])]}]:[]),
    ...(breakdown?.data?[dataset(t("Productos por importe · muestra disponible","Products by amount · available sample"),
      breakdown.data.products.map(product=>({label:[product.label,product.unit].filter(Boolean).join(" · "),value:Math.round(product.amount*100)})))]:[]),
  ].filter(item=>item.rows.length):[];
  const restoreView=(view:SalesView)=>{
    if(typeof view.from==="string"&&typeof view.to==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(view.from)&&/^\d{4}-\d{2}-\d{2}$/.test(view.to)&&view.from<=view.to&&view.to<=businessDay){
      setSalesDates({from:view.from,to:view.to});setRange("custom");
    }
    setSeller(typeof view.seller==="string"?view.seller:"");
    setLocation(typeof view.location==="string"&&(!personal||locations.includes(view.location))?view.location:"");
    setRoute(typeof view.route==="string"?view.route:"");
    setCustomer(typeof view.customer==="string"?view.customer:"");
    setPayment(typeof view.payment==="string"?view.payment:"");
    setQuery(typeof view.query==="string"?view.query:"");
    setMinimum(typeof view.minimum==="string"?view.minimum:"");
    setMaximum(typeof view.maximum==="string"?view.maximum:"");
    setPage(0);setChartRevision(value=>value+1);
  };
  function switchCross(dimension:CrossDimension,value?:string) {
    setCross(previous=>({...previous,[dimension]:previous[dimension]===value?undefined:value}));
    setPage(0);
  }
  function selectChartLocation(label:string) {
    if(!personal){switchCross("location",label);return;}
    const exact=locations.find(name=>normalized(name)===normalized(label));
    const short=locations.filter(name=>normalized(name.split(":").at(-1)??"")===normalized(label));
    const authorized=exact??(short.length===1?short[0]:undefined);
    if(authorized&&locations.length>1)switchCross("location",authorized);
  }
  const clearFilters = () => { setCross({});setSeller(""); setLocation(""); setRoute(""); setPayment(""); setCustomer(""); setMinimum(""); setMaximum(""); setQuery(""); setSort("date-desc"); setPage(0); };
  const crossLabels:Record<CrossDimension,[string,string]>={
    seller:[t("Vendedor","Sales rep"),t("Todos los vendedores","All sales reps")],
    location:[t("Locación","Location"),t("Todas las locaciones autorizadas","All authorized locations")],
    route:[t("Ruta","Route"),t("Todas las rutas","All routes")],
    customer:[t("Cliente","Customer"),t("Todos los clientes","All customers")],
    product:[t("Producto","Product"),t("Todos los productos","All products")],
    day:[t("Período","Period"),t("Período general","Dashboard period")],
  };
  const crossEntries=(Object.entries(cross) as [CrossDimension,string|undefined][]).filter(([,value])=>value);
  const generalTabs=[
    {id:"summary",label:t("Resumen","Summary"),Icon:LayoutDashboard},{id:"segments",label:t("Segmentos","Segments"),Icon:ChartPie},
    {id:"customers",label:t("Clientes","Customers"),Icon:UsersRound},{id:"products",label:t("Productos","Products"),Icon:Package},
    ...(showDiagnostics?[{id:"profit",label:t("Rentabilidad","Profitability"),Icon:ChartNoAxesCombined}]:[]),
  ];
  const toggleInvoiceSort = (key: "date" | "number" | "customer" | "route" | "payment" | "amount" | "seller" | "location") => {
    const next = sort === `${key}-asc` ? `${key}-desc` : `${key}-asc`;
    setSort(next); setPage(0);
  };

  const InvoicePanel = personal || general ? Card : "section";
  return <SalesCustomerProvider companyId={companyId} account={account ?? (cad ? "5616726" : null)} personal={personal}><section data-shadcn-workspace={general?"":undefined} className={`eva-dashboard eva-sales-pro${personal ? " eva-personal-sales" : ""}`}>
    <PageHeader title={personal ? t("Mis ventas", "My sales") : t("Ventas General", "Company sales")}
      actions={general&&<div className="flex flex-wrap justify-end gap-2"><CommercialMethodology/><SalesReportControls storageKey={viewKey} filters={{from:firstMonth,to:lastDate,seller,location,route,customer,payment,query,minimum,maximum}}
        onRestore={view=>{setCross({});restoreView(view);}} datasets={reportData} documentCsv={()=>void exportSales()} documentCsvDisabled={exporting||loading||Boolean(error)||!count}/>
        {showDiagnostics&&<ActionTooltip label={tab==="history"?t("Volver a ventas","Back to sales"):t("Histórico compacto","Compact history")}>
          <Button variant="ghost" size="icon" aria-label={tab==="history"?t("Volver a ventas","Back to sales"):t("Histórico compacto","Compact history")}
            onClick={()=>setTab(tab==="history"?"sales":"history")}><Archive/></Button></ActionTooltip>}</div>}/>
    {cad && !personal && !general && <nav className="eva-sales-nav" aria-label="Ventas">
      <InternalTab active={tab === "sales"} onClick={() => setTab("sales")}><Icon name="sales" />{t("Facturación", "Invoicing")}</InternalTab>
      <InternalTab active={tab === "visits"} onClick={() => setTab("visits")}><Icon name="route" />{t("Visitas", "Visits")}</InternalTab>
      {showDiagnostics && <InternalTab active={tab === "history"} onClick={() => setTab("history")}><Icon name="folder" />{t("Histórico compacto", "Compact history")}</InternalTab>}
    </nav>}
    {tab === "history" ? <CompactSalesHistory companyId={companyId} /> : tab === "visits" ? <SalesVisitBoard companyId={companyId} account={account} canEdit={canEditVisits} personal={personal} showSummary /> : <>

      {personal && <>
        <dl className="m-0 grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6" aria-label={t("Indicadores de ventas","Sales metrics")}>{[
          ...Object.entries({day:t("Hoy","Today"),week:t("Semana","Week"),month:t("Mes","Month"),year:t("Año","Year")}).map(([key,label])=>{
            const item=periodTotals?.key===periodKey ? periodTotals.entries[key] : undefined;
            const unverified=item?.pending?.some((month)=>month!==openMonth||!commercialStatus?.current_covered);
            return {label,value:item && (!unverified||item.count>0) ? formatCents(item.total) : "—"};
          }),
          {label:t("Facturas","Invoices"),value:summary&&periodHasMeasuredAmounts?count:"—"},
          {label:t("Clientes activos","Active customers"),value:summary&&periodHasMeasuredAmounts?summary.customers_count:"—"},
        ].map(({label,value})=><Card key={label} className="min-w-0 gap-0 border-border py-2 shadow-none">
          <CardContent className="grid min-w-0 content-start gap-0.5 px-2.5">
            <dt className="text-xs leading-tight text-muted-foreground">{label}</dt>
            <dd className="m-0 break-words text-sm leading-tight font-semibold tabular-nums sm:text-base">{value}</dd>
          </CardContent>
        </Card>)}</dl>
        <div className="grid min-w-0 items-start gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <CommercialTrend company={companyId} day={businessDay} filters={filters} revision={commercialVersion}/>
          {hasData && periodRanking.length > 0 && <SellerRanking title={t("Principales clientes del período","Top customers for the period")}
            rows={periodRanking} format={formatCents} />}
        </div>
        <div className="eva-dense-sales-actions">
          <small>{firstMonth} – {lastDate}</small>
          <Button type="button" variant="outline" className="border-border" onClick={() => setSellerFiltersOpen(true)}>
            <SlidersHorizontal />{t("Filtros","Filters")}{activeFilters>0&&" ("+activeFilters+")"}
          </Button>
          <ActionTooltip label={t("Exportar CSV","Export CSV")}><Button type="button" size="icon" variant="outline" className="border-border" aria-label={t("Exportar CSV","Export CSV")}
            disabled={exporting||loading||Boolean(error)||!count} onClick={() => void exportSales()}><Download /></Button></ActionTooltip>
        </div>
        {exportError && <p role="alert">{t("No se pudo exportar el período.","Could not export this period.")}</p>}
      </>}
      {general&&<>
        <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
          <Tabs value={generalTab} onValueChange={setGeneralTab}><div className="min-w-0 max-w-full overflow-x-auto pb-1" style={{contain:"inline-size"}}><TabsList className="h-auto w-max justify-start group-data-[orientation=horizontal]/tabs:h-auto">
            {generalTabs.map(({id,label,Icon})=><TabsTrigger key={id} value={id}><Icon aria-hidden="true"/>{label}</TabsTrigger>)}
          </TabsList></div></Tabs>
          <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
            <span className="text-xs text-muted-foreground tabular-nums">{firstMonth} – {lastDate}</span>
            <Button variant="outline" size="sm" onClick={()=>setSellerFiltersOpen(true)}><SlidersHorizontal/>{t("Filtros de ventas","Sales filters")}</Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {personal&&locations.length===1&&<Badge variant="secondary">{t("Locación","Location")}: {locations[0]}</Badge>}
          {([[!cross.seller&&baseSeller,setSeller,"Vendedor"],[!cross.location&&locations.length!==1&&selectedLocation,setLocation,"Locación"],[!cross.route&&baseRoute,setRoute,"Ruta"],[!cross.customer&&baseCustomer,setCustomer,"Cliente"],[payment,setPayment,"Pago"],
            [minimum,setMinimum,"Mín."],[maximum,setMaximum,"Máx."],[query,setQuery,"Búsqueda"]] as const).map(([value,set,label])=>value&&
            <Badge key={label} variant="secondary" asChild><button type="button" onClick={()=>{set("");setPage(0);}}>{label}: {value}<X/></button></Badge>)}
          {crossEntries.map(([dimension,value])=><Badge key={dimension} variant="outline" asChild>
            <button type="button" className="max-w-full whitespace-normal" aria-label={`${t("Quitar selección","Remove selection")}: ${crossLabels[dimension][0]}: ${value}`}
              onClick={()=>switchCross(dimension)}>{crossLabels[dimension][0]}: {value}<X aria-hidden="true"/></button></Badge>)}
          {crossEntries.length>0&&<Button variant="ghost" size="sm" onClick={()=>{setCross({});setPage(0);}}>{t("Limpiar selecciones de gráficos","Clear chart selections")}</Button>}
        </div>
        {crossEntries.map(([dimension,value])=><Breadcrumb key={dimension} aria-label={crossLabels[dimension][0]}>
          <BreadcrumbList className="m-0 list-none p-0"><BreadcrumbItem><Button variant="link" className="h-auto p-0 text-xs" onClick={()=>switchCross(dimension)}>{crossLabels[dimension][1]}</Button></BreadcrumbItem>
            <BreadcrumbSeparator/><BreadcrumbItem><BreadcrumbPage className="text-xs">{value}</BreadcrumbPage></BreadcrumbItem></BreadcrumbList>
        </Breadcrumb>)}
        <SalesFilters personal open={sellerFiltersOpen} onOpenChange={setSellerFiltersOpen} title={t("Filtros de ventas","Sales filters")}>
          <div className="grid gap-3 sm:grid-cols-2">
            <GeneralSelect label={t("Período","Period")} value={range} onChange={value=>{switchCross("day");if(value==="custom"&&!salesDates)setSalesDates({from:firstMonth,to:lastDate});setRange(value);setPage(0);}}
              choices={[["day","Hoy"],["week","Últimos 7 días"],["month","Este mes"],["year","Este año"],["rolling","Últimos 30 días"],["custom","Personalizado"]]}/>
            <DateRangePicker from={firstMonth} to={lastDate} min="2025-01-01" max={businessDay} clearable={false}
              onApply={(from,to)=>{switchCross("day");setSalesDates({from,to});setRange("custom");setPage(0);}} />
            {([["Locación",location,setLocation,personal?locations:options("location")],["Vendedor",seller,setSeller,options("seller")],["Ruta",route,setRoute,routes],
              ["Cliente",customer,setCustomer,customers],["Tipo de pago",payment,setPayment,payments]] as const).map(([label,value,set,list])=><AnalysisFilter key={label} label={label} value={value}
                fixed={label==="Locación"&&personal&&locations.length===1}
                onChange={next=>{const dimension=label==="Locación"?"location":label==="Vendedor"?"seller":label==="Ruta"?"route":label==="Cliente"?"customer":null;if(dimension)switchCross(dimension);set(next);setPage(0);}} choices={[...new Set([...list,value].filter(Boolean))]}/>)}
            {([[minimum,setMinimum,"Importe mínimo"],[maximum,setMaximum,"Importe máximo"]] as const).map(([value,set,label])=>
              <label key={label} className="grid gap-1 text-xs">{label}<Input type="number" min="0" step=".01" value={value} aria-invalid={invalidAmount}
                onChange={event=>{set(event.target.value);setPage(0);}}/></label>)}
            <label className="grid gap-1 text-xs">{t("Cliente o documento","Customer or document")}<Input type="search" value={query} onChange={event=>{setQuery(event.target.value);setPage(0);}}/></label>
            {invalidAmount&&<p role="alert">{t("Revisa los importes mínimo y máximo.","Check minimum and maximum amounts.")}</p>}
          </div>
          <div className="flex gap-2"><Button variant="ghost" onClick={clearFilters}>{t("Limpiar filtros","Clear filters")}</Button>
            <Button onClick={()=>setSellerFiltersOpen(false)}>{t("Listo","Done")}</Button></div>
        </SalesFilters>
      </>}
      {!general&&      <SalesFilters personal={personal} open={sellerFiltersOpen} onOpenChange={setSellerFiltersOpen} title={t("Filtros de ventas","Sales filters")}>
        {!personal && <div className="eva-sales-toolbar"><h2>{t("Filtros de ventas","Sales filters")}</h2>
          <button type="button" className="secondary" aria-expanded={advanced} onClick={()=>setAdvanced(!advanced)}>
            {advanced?t("Ocultar avanzados","Hide advanced"):t("Avanzados","Advanced")}</button></div>}
        <div className="eva-sales-filter-grid">
          {personal && <label>Locación<select value={location} disabled={locations.length <= 1} onChange={(event) => { setLocation(event.target.value); setCustomer(""); setRoute(""); setPayment(""); setPage(0); }}>
            {locations.length !== 1 && <option value="">{locations.length ? "Todas mis locaciones" : "Sin locaciones asignadas"}</option>}
            {locations.map(name => <option key={name}>{name}</option>)}
          </select></label>}
          <label>Período<select value={range} onChange={(event) => { if (event.target.value === "custom") openRange(); else { setRange(event.target.value); setPage(0); } }}>
            {personal && <option value="day">{t("Hoy", "Today")}</option>}
            <option value="month">Este mes</option><option value="week">{personal ? t("Esta semana", "This week") : "Últimos 7 días"}</option>
            {personal && <option value="year">{t("Este año", "This year")}</option>}<option value="rolling">Últimos 30 días</option><option value="custom">Rango de meses</option>
          </select></label>
          {range === "custom" && <button type="button" className="secondary" onClick={openRange}>{period} — {viewEnd} · Editar</button>}
          {rangeOpen && personal && <SharedModal title={t("Rango de meses","Month range")} onClose={()=>setRangeOpen(false)}>
            <DateRangePicker from={period+"-01"} to={viewEnd+"-01"} min="2025-01-01" max={businessDay} clearable={false}
              onApply={(from,to)=>{
                const startMonth=from.slice(0,7), endMonth=to.slice(0,7);
                setPeriod(startMonth);setViewEnd(endMonth);setAppliedRange({from:startMonth,to:endMonth});
                setRange("custom");setPage(0);setRetry(value=>value+1);setRangeOpen(false);
              }} />
          </SharedModal>}
          {rangeOpen && !personal && <SharedModal title={t("Rango de meses","Month range")} onClose={() => setRangeOpen(false)}><div className="eva-range-grid">
              <div role="group" aria-label="Desde"><strong>Desde</strong><DashboardPeriod value={draftFrom} onChange={setDraftFrom} /></div>
              <div role="group" aria-label="Hasta"><strong>Hasta</strong><DashboardPeriod value={draftTo} onChange={setDraftTo} /></div>
            </div>
            {draftFrom > draftTo && <p role="alert">El inicio debe ser anterior o igual al final.</p>}
            <div className="eva-range-actions"><button type="button" className="secondary" onClick={() => setRangeOpen(false)}>Cancelar</button><button type="button" disabled={draftFrom < "2025-01" || draftFrom > draftTo} onClick={() => { setPeriod(draftFrom); setViewEnd(draftTo); setAppliedRange({from:draftFrom,to:draftTo}); setRange("custom"); setPage(0); setRetry(value => value+1); setRangeOpen(false); }}>Consultar rango</button></div>
          </SharedModal>}
          {personal && (customers.length > 0 || customer) && <div>
            <span>{t("Cliente","Customer")}</span>
            <Combobox items={customers} value={customer || null} onValueChange={(name) => { setCustomer(name ?? ""); setPage(0); }}>
              <ComboboxInput aria-label={t("Cliente","Customer")} placeholder={t("Todos los clientes","All customers")} showClear/>
              <div ref={setCustomerOptionsPortal}/>
              {customerOptionsPortal && <ComboboxContent container={customerOptionsPortal}>
                <ComboboxEmpty>{t("Sin coincidencias","No matches")}</ComboboxEmpty>
                <ComboboxList>{(name: string) => <ComboboxItem key={name} value={name}>{name}</ComboboxItem>}</ComboboxList>
              </ComboboxContent>}
            </Combobox>
          </div>}
          {(!personal || routes.length > 0 || route) && <label>Territorio / ruta comercial<select value={route} onChange={(event) => { setRoute(event.target.value); setPage(0); }}>
            <option value="">Todas las rutas</option>{routes.map((value) => <option key={value}>{value}</option>)}
          </select></label>}
          {personal && (payments.length > 0 || payment) && <label>Tipo de pago (si está registrado)<select value={payment} onChange={(event) => { setPayment(event.target.value); setPage(0); }}>
            <option value="">Todos (cuando esté disponible)</option>{payments.map((value) => <option key={value} value={value}>{paymentLabels[value] || value}</option>)}
          </select></label>}
          {!personal && <label>Vendedor<select value={seller} onChange={(event) => { setSeller(event.target.value); setPage(0); }}>
            <option value="">Todos</option>{options("seller").map((name) => <option key={name}>{name}</option>)}
          </select></label>}
          {!personal && <label>Locación<select value={location} onChange={(event) => { setLocation(event.target.value); setPage(0); }}>
            <option value="">Todas</option>{options("location").map((name) => <option key={name}>{name}</option>)}
          </select></label>}
          <label hidden={!personal && !advanced}>Importe mínimo (USD)<input type="number" min="0" step="0.01" value={minimum} aria-invalid={invalidAmount} onChange={(event) => { setMinimum(event.target.value); setPage(0); }} /></label>
          <label hidden={!personal && !advanced}>Importe máximo (USD)<input type="number" min="0" step="0.01" value={maximum} aria-invalid={invalidAmount} onChange={(event) => { setMaximum(event.target.value); setPage(0); }} /></label>
          <label hidden={!personal && !advanced}>Ordenar por<select value={sort} onChange={(event) => { setSort(event.target.value); setPage(0); }}>
            <option value="date-desc">Fecha: más reciente</option><option value="date-asc">Fecha: más antigua</option>
            <option value="amount-desc">Importe: mayor a menor</option><option value="amount-asc">Importe: menor a mayor</option><option value="customer-asc">Cliente: A–Z</option><option value="customer-desc">Cliente: Z–A</option><option value="number-asc">Factura: ascendente</option><option value="number-desc">Factura: descendente</option>
            {personal && <>
              <option value="route-asc">Ruta: A–Z</option><option value="route-desc">Ruta: Z–A</option>
              <option value="location-asc">Locación: A–Z</option><option value="location-desc">Locación: Z–A</option>
              <option value="payment-asc">Pago registrado: A–Z</option><option value="payment-desc">Pago registrado: Z–A</option>
            </>}
          </select></label>
          <label>Buscar cliente o factura<input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label>
          {(seller || (location && (!personal || locations.length > 1)) || route || payment || customer || minimum || maximum || query || sort !== "date-desc") && <button type="button" className="secondary" onClick={clearFilters}>Limpiar filtros</button>}
        </div>
        <div className="eva-sales-chips">{([ [seller,setSeller], [personal && locations.length === 1 ? "" : location,setLocation], [route,setRoute], [payment,setPayment], [customer,setCustomer], [minimum,setMinimum], [maximum,setMaximum], [query,setQuery] ] as const).map(([value,set], index) => value && <button key={index} type="button" className="secondary" onClick={() => { set(""); setPage(0); }}>{["Vendedor", "Locación", "Ruta", "Pago", "Cliente", "Mín.", "Máx.", "Búsqueda"][index]}: {value} ×</button>)}</div>
        {invalidAmount && <p role="alert">Revisa el rango: el importe mínimo no puede superar el máximo y ambos deben ser números válidos.</p>}
        {personal && <footer><Button type="button" variant="outline" onClick={()=>setSellerFiltersOpen(false)}>{t("Listo","Done")}</Button></footer>}
      </SalesFilters>}
      {loading && <Loading>{"Consultando ventas…"}</Loading>}
      {error && <div className="eva-feedback" role="alert">
        <strong>{/statement timeout/i.test(error) ? "La consulta excedió el tiempo de espera." : "No se pudo consultar el período."}</strong>
        {showDiagnostics && <p>{error}</p>}<button type="button" className="secondary" onClick={() => setRetry((value) => value + 1)}>Reintentar</button>
      </div>}
      {showDiagnostics && pendingMonths.length > 0 && <p className="eva-feedback" role="status">
        {!showDiagnostics ? t("Hay ventas pendientes de incorporar en el período seleccionado. Los totales pueden cambiar.", "Some sales are pending for this period. Totals may change.") : <>
        {pendingMonths.length === 1 ? "1 mes" : `${pendingMonths.length} meses`} con cobertura o caché pendiente ({pendingMonths.map((date) => monthLabel.format(new Date(date + "T00:00Z"))).join(", ")}).
        {" "}Los totales pueden estar incompletos. El histórico se importa por días cerrados en Nueva York.
        </>}
      </p>}
      {showDiagnostics && commercialStatus && <p className="muted">
        {commercialStatus.last_closed_block && <>Último bloque histórico consolidado hasta {commercialStatus.last_closed_block}. </>}
        {commercialStatus.observed_at
          ? <>Última captura comercial provisional: {new Intl.DateTimeFormat("es", {dateStyle:"medium",timeStyle:"short",timeZone:"America/New_York"}).format(new Date(commercialStatus.observed_at))} (Nueva York). {commercialStatus.modified_day !== commercialStatus.day && (commercialStatus.priority_day === commercialStatus.day ? "Recuperación de ventanas anteriores pendiente." : "Captura del día pendiente.")}</>
          : "Primera captura comercial intradía pendiente."}
      </p>}
      {!loading && !error && !hasData && <p className="eva-feedback" role="status">{t("Sin ventas disponibles para este período.", "No sales available for this period.")}</p>}
      {(loading || error) && hasData && <p role="status">{error ? "Se muestran los últimos resultados disponibles para estos filtros." : "Actualizando ventas. Se muestran los últimos resultados disponibles."}</p>}
      {hasData && <>
      {!personal && <>{(!general||exportError)&&<div className="eva-sales-toolbar">
        {!general&&<Button type="button" variant="outline" size="sm" disabled={exporting || loading || Boolean(error) || !count} onClick={() => void exportSales()}>
          {exporting ? <OpsLoader>Exportando…</OpsLoader> : "Exportar ventas CSV"}
        </Button>}
        {exportError && <span role="alert">{showDiagnostics ? exportError : t("No se pudo exportar el período.", "Could not export this period.")}</span>}
      </div>}
      <dl className="m-0 grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[
          {label:t("Ventas facturadas","Invoiced sales"),value:periodHasMeasuredAmounts?money.format(total/100):"—",Icon:DollarSign,tone:"current"},
          {label:t("Facturas emitidas","Invoices issued"),value:periodHasMeasuredAmounts?count.toLocaleString():"—",Icon:ReceiptText,tone:"open"},
          {label:t("Clientes activos","Active customers"),value:periodHasMeasuredAmounts?summary?.customers_count.toLocaleString()??"—":"—",Icon:UsersRound,tone:"customer"},
          {label:t("Factura promedio","Average invoice"),value:count&&periodHasMeasuredAmounts?money.format(total/count/100):"—",Icon:Calculator,tone:"invoice"},
        ].map(({label,value,Icon,tone})=>
          <Card key={label} data-finance={tone} className="gap-0 py-2 shadow-none"><CardContent className="flex min-w-0 items-center gap-2 px-2.5">
            <span data-finance-icon className="grid size-7 shrink-0 place-items-center rounded-md"><Icon className="size-4" aria-hidden="true"/></span>
            <div className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="m-0 break-words text-sm font-semibold tabular-nums sm:text-base">{value}</dd></div>
          </CardContent></Card>)}
      </dl>
      </>}
      <SalesPeriodComparison mode={comparisonMode} onMode={setComparisonMode} custom={customComparison} onCustom={setCustomComparison}
        current={{start:firstMonth,end:lastDate}} reference={reference} currentAmount={periodHasMeasuredAmounts?total:null}
        referenceAmount={referenceResult?.total??null} referenceState={referenceResult?.status} today={businessDay}
        pending={pendingMonths.length>0||lastDate===businessDay} format={formatCents}/>
      {personal && customerChanges.length > 0 && <SellerRanking
        title={t("Clientes presentes en ambas clasificaciones","Customers ranked in both periods")}
        rows={customerChanges.map(({label,value})=>[label,value])} format={formatCents} />}
      {general&&(generalTab==="products"||generalTab==="profit")&&<Card className="min-w-0 px-3 py-3 shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-sm font-semibold">{generalTab==="profit"?t("Rentabilidad estimada","Estimated profitability"):t("Productos facturados","Invoiced products")}</h2>
          <Button variant="outline" size="sm" disabled={loading||Boolean(error)||Boolean(breakdown&&!breakdown.data&&!breakdown.error)} onClick={()=>void loadProducts()}>{t("Consultar desglose","Load breakdown")}</Button>
        </div>
        {breakdown?.error&&<p role="alert">{breakdown.error}</p>}
        {breakdown&&!breakdown.data&&!breakdown.error&&<Loading>Consultando líneas comerciales…</Loading>}
        {breakdown?.data&&<>
          <Input type="search" className="max-w-xs" aria-label={t("Buscar producto en el desglose","Search breakdown products")}
            placeholder={t("Buscar producto","Search product")} value={productSearch} onChange={event=>setProductSearch(event.target.value)}/>
          {generalTab==="products"&&<div className="grid gap-3 lg:grid-cols-2">
            <SalesBarChart title={t("Productos por importe · muestra disponible","Products by amount · available sample")}
              key={"product-amount"+chartRevision} storageKey={chartKey("product-amount")} period={reportPeriod} filters={cross.product?[...chartFilters,"Producto: "+cross.product]:chartFilters}
              rows={displayedProducts.map(product=>({label:productLabel(product),value:Math.round(product.amount*100)}))}
              onSelect={label=>switchCross("product",label)} color="var(--finance-payment)"/>
            <div className="grid min-w-0 gap-2">
              <GeneralSelect label={t("Unidad de medida","Unit of measure")} value={unit} onChange={setUnit}
                choices={[["",t("Elegir unidad","Select unit")],...[...new Set(breakdown.data.products.flatMap(product=>product.unit?[product.unit]:[]))].map(value=>[value,value])]}/>
              <SalesBarChart title={t("Cantidad · productos de la muestra","Quantity · products in sample")} format={value=>value.toLocaleString()}
                key={"product-quantity"+chartRevision} storageKey={chartKey("product-quantity")} period={reportPeriod} filters={unit?[...chartFilters,unit]:chartFilters}
                rows={displayedProducts.filter(product=>unit&&product.unit===unit&&product.quantity!=null).sort((a,b)=>(b.quantity??0)-(a.quantity??0))
                  .map(product=>({label:productLabel(product),value:product.quantity!}))} onSelect={label=>switchCross("product",label)} color="var(--finance-promise)"/>
            </div>
          </div>}
          {generalTab==="profit"&&<SalesBarChart title={t("Margen estimado por producto · muestra disponible","Estimated margin by product · available sample")}
            key={"product-margin"+chartRevision} storageKey={chartKey("product-margin")} period={reportPeriod} filters={chartFilters}
            additive={false} format={value=>value+"%"} color="var(--finance-customer)" rows={displayedProducts.filter(product=>product.margin!=null)
              .map(product=>({label:[product.label,product.unit].filter(Boolean).join(" · "),value:product.margin!}))}/>}
          <ProductSummary key={cross.product??productSearch} data={{...breakdown.data,products:displayedProducts}} profitability={generalTab==="profit"} unit={unit}/>
        </>}
      </Card>}
      {general&&generalTab==="summary"&&<GeneralSalesTrend key={"trend"+chartRevision} storageKey={chartKey("trend")} company={companyId} from={firstMonth} to={lastDate}
        filters={filters} current={total} revision={JSON.stringify([commercialVersion,revision])} provisional={pendingMonths.length>0} onDataset={reportTrend}
        selectedDay={cross.day}
        onOpenDocuments={date=>{switchCross("day",date);document.getElementById("general-sales-documents")?.scrollIntoView({block:"start"});}}
        dashboardReference={reference} dashboardReferencePartial={referenceResult?.status!=="ready"}
        previous={referenceResult?.status==="ready"?referenceResult.total:undefined}/>}
      {!personal&&(!general||generalTab==="segments")&&<SalesChartLayout key={"layout-segments"+chartRevision} storageKey={chartKey("layout-segments")} items={[
        {id:"seller",name:t("Ventas por vendedor","Sales by rep"),chart:<SalesBarChart storageKey={chartKey("seller")} period={reportPeriod} filters={chartFilters} title={t("Ventas por vendedor","Sales by rep")} rows={rank("seller")} color="var(--finance-invoice)" onSelect={label=>switchCross("seller",label)}/>},
        {id:"location",name:t("Ventas por locación","Sales by location"),chart:<SalesBarChart storageKey={chartKey("location")} period={reportPeriod} filters={chartFilters} title={t("Ventas por locación","Sales by location")} rows={rank("location")} color="var(--finance-open)" onSelect={!personal||locations.length>1?selectChartLocation:undefined}/>},
        {id:"route",name:t("Ventas por ruta","Sales by route"),chart:<SalesBarChart storageKey={chartKey("route")} period={reportPeriod} filters={chartFilters} title={t("Ventas por ruta","Sales by route")} rows={routeRows}
          color="var(--finance-customer)" onSelect={label=>switchCross("route",label)}/>},
      ]}/>}
      {general&&generalTab==="customers"&&<div className="grid min-w-0 gap-3 lg:grid-cols-2">
        <SalesBarChart key={"customer"+chartRevision} storageKey={chartKey("customer")} period={reportPeriod} filters={chartFilters} title={t("Ventas por cliente","Sales by customer")} rows={customerRows}
          color="var(--finance-credit)" onSelect={label=>switchCross("customer",label)} renderLabel={label=><SalesCustomerLink name={label}/>}/>
        <SellerRanking title={t("Clientes principales","Top customers")} rows={periodRanking} format={formatCents}/>
      </div>}
      {!personal&&!general&&<WorkbenchChart title={t("Principales clientes del período","Top customers for the period")} format={formatCents}
        items={periodRanking.map(([label,value])=>({label,value}))} renderLabel={label=><SalesCustomerLink name={label}/>}/>}
      {personal && <Card className="min-w-0 gap-2 border-border px-3 py-3 shadow-none">
          <h2 className="m-0 text-sm font-semibold">{t("Ventas por territorio o ruta","Sales by territory or route")}</h2>
          <Table className="table-fixed text-xs"><TableHeader><TableRow className="border-border">
            <SortHeader compact label="Ruta" active={routeSort === "name-asc"} direction="asc" onClick={() => setRouteSort("name-asc")} />
            <SortHeader compact label="Facturación" active={routeSort.startsWith("amount-")} direction={routeSort === "amount-asc" ? "asc" : "desc"} onClick={() => setRouteSort(routeSort === "amount-desc" ? "amount-asc" : "amount-desc")} />
            <SortHeader compact label="Facturas" active={routeSort === "count-desc"} direction="desc" onClick={() => setRouteSort("count-desc")} />
            <SortHeader compact label="Clientes" active={routeSort === "customers-desc"} direction="desc" onClick={() => setRouteSort("customers-desc")} />
          </TableRow></TableHeader><TableBody>{sortedRoutes.slice(0,10).map((row) => <TableRow key={row.name} className="border-border">
            <TableCell className="whitespace-normal break-words">{routes.includes(row.name) ?
              <Button type="button" variant="link" className="h-auto whitespace-normal break-words border-0 bg-transparent p-0 text-left text-xs text-foreground"
                aria-pressed={route === row.name} onClick={()=>{setRoute(route===row.name?"":row.name);setPage(0);}}>{row.name}</Button> : row.name}</TableCell>
            <TableCell className="break-words whitespace-normal tabular-nums">{formatCents(row.amount)}</TableCell>
            <TableCell>{row.count}</TableCell><TableCell>{row.customers}</TableCell>
          </TableRow>)}
            {!sortedRoutes.length && <TableRow><TableCell colSpan={4}>{t("Sin datos para estas rutas.","No data for these routes.")}</TableCell></TableRow>}</TableBody></Table>
      </Card>}
      {(!general||generalTab==="summary"||generalTab==="customers")&&<InvoicePanel id={general?"general-sales-documents":undefined} className={personal || general ? "min-w-0 gap-2 border-border px-3 py-3 shadow-none" : "card"}><div className="eva-sales-toolbar"><h2>{t("Facturas", "Invoices")}</h2><span className="muted">{count.toLocaleString()} registros</span></div>
        {detailError && <p role="alert">{detailError}</p>}
        {detailLoading && <Loading>Consultando facturas…</Loading>}
        {visible.length ? <>
          {personal ? <Table className="table-fixed border-collapse text-xs" aria-label={t("Facturas","Invoices")}>
            <TableHeader><TableRow className="border-border">
              <SortHeader compact label={t("Factura","Invoice")} active={sort.startsWith("number-")} direction={sort.endsWith("asc")?"asc":"desc"} onClick={()=>toggleInvoiceSort("number")} />
              <SortHeader compact label={t("Cliente","Customer")} active={sort.startsWith("customer-")} direction={sort.endsWith("asc")?"asc":"desc"} onClick={()=>toggleInvoiceSort("customer")} />
              <SortHeader compact label={t("Importe","Amount")} active={sort.startsWith("amount-")} direction={sort.endsWith("asc")?"asc":"desc"} onClick={()=>toggleInvoiceSort("amount")} />
            </TableRow></TableHeader>
            <TableBody>{visible.map((row)=><TableRow key={JSON.stringify([row.number,row.date,row.customer])} className="border-border">
              <TableCell className="break-words whitespace-normal"><strong>{row.number}</strong><span className="block text-muted-foreground">{row.date}</span></TableCell>
              <TableCell className="break-words whitespace-normal"><SalesCustomerLink name={row.customer} />
                <span className="block text-muted-foreground">{[!personal&&row.location,saleRoute(row),paymentLabels[salePayment(row)] || salePayment(row) || t("Pago no registrado","Payment unrecorded")].filter(Boolean).join(" · ")}</span>
              </TableCell>
              <TableCell className="break-words whitespace-normal tabular-nums">{formatCents(row.amount)}</TableCell>
            </TableRow>)}</TableBody>
          </Table> : <>
            <div className="flex justify-end"><DropdownMenu><DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm"><SlidersHorizontal/>{t("Columnas","Columns")}</Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">{[["number","Factura"],["date","Fecha"],["customer","Cliente"],["seller","Vendedor / Ruta"],["location","Locación"],["amount","Importe"]].map(([id,label])=>
                <DropdownMenuCheckboxItem key={id} checked={columns.includes(id)} disabled={id==="number"}
                  onCheckedChange={checked=>setColumns(previous=>checked?[...previous,id]:previous.filter(value=>value!==id))}>{label}</DropdownMenuCheckboxItem>)}
              </DropdownMenuContent></DropdownMenu>
            </div>
            <Table aria-label={t("Facturas comerciales","Commercial invoices")}><TableHeader><TableRow>
              {[["number","Factura"],["date","Fecha"],["customer","Cliente"],["seller","Vendedor / Ruta"],["location","Locación"],["amount","Importe"]].filter(([id])=>columns.includes(id)).map(([id,label])=>
                <SortHeader compact key={id} label={label} active={sort.startsWith(id+"-")} direction={sort.endsWith("asc")?"asc":"desc"}
                  onClick={()=>{setSort(id+"-"+(sort===id+"-asc"?"desc":"asc"));setPage(0);}}/>)}
              <TableHead>{t("Acciones","Actions")}</TableHead>
            </TableRow></TableHeader><TableBody>{visible.map(row=><TableRow key={row.id??JSON.stringify([row.number,row.date,row.customer])}>
              {columns.includes("number")&&<TableCell><Button type="button" variant="link" size="sm" className="px-0" onClick={()=>void openInvoice(row.number)}>{row.number}</Button></TableCell>}
              {columns.includes("date")&&<TableCell>{row.date}</TableCell>}
              {columns.includes("customer")&&<TableCell className="whitespace-normal"><SalesCustomerLink name={row.customer}/>
                {row.customerId&&commercial?.rows?.has(row.customerId)&&<CommercialBadge score={commercial.rows.get(row.customerId)?.score??null}/>}
              </TableCell>}
              {columns.includes("seller")&&<TableCell><ActionTooltip label={row.seller || "—"}><span tabIndex={row.seller?0:undefined}>{row.seller?.trim().split(/\s+/)[0]||"—"}</span></ActionTooltip><span className="block text-xs text-muted-foreground">{saleRoute(row)||"—"}</span></TableCell>}
              {columns.includes("location")&&<TableCell>{row.location||"—"}</TableCell>}
              {columns.includes("amount")&&<TableCell className="text-right tabular-nums">{formatCents(row.amount)}</TableCell>}
              <TableCell><ActionTooltip label={t("Ver factura","Open invoice")}><Button type="button" size="icon" variant="ghost" aria-label={t("Ver factura","Open invoice")+" "+row.number}
                onClick={()=>void openInvoice(row.number)}><Eye/></Button></ActionTooltip></TableCell>
            </TableRow>)}</TableBody></Table>
            {documentError&&<p role="alert">{t("No se pudo abrir el documento autorizado.","Could not open the authorized document.")}</p>}
            {openedDocument&&<ExactDocumentDialog companyId={companyId} document={openedDocument} reference={openedDocument.number} context="sales" allowNetSuite onClose={()=>setDocument(undefined)}/>}
          </>}
          <RecordPagination page={currentPage} hasNext={(currentPage+1)*pageSize<count} busy={detailLoading} onChange={setPage}/>
        </> : !loading && !detailLoading && !detailError && <p>{hasData ? "Sin facturas para estos filtros." : "No hay facturas guardadas en EVA para este período."}</p>}
      </InvoicePanel>}
      </>}
    </>}
  </section></SalesCustomerProvider>;
}

function AnalysisFilter({label,value,choices,fixed,onChange}:{label:string;value:string;choices:string[];fixed:boolean;onChange:(value:string)=>void}) {
  const [open,setOpen]=useState(false);
  const t=usePortalText();
  function choose(value:string) {onChange(value);setOpen(false);}
  return <div className="grid min-w-0 gap-1 text-xs"><span>{label}</span>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button variant="outline" className="min-w-0 justify-start" aria-label={label} disabled={fixed}>
        <span className="truncate">{value||t("Todos","All")}</span>
      </Button></PopoverTrigger>
      <PopoverContent align="start" className="w-[min(17rem,calc(100vw-2rem))] p-0">
        <Command><CommandInput placeholder={t("Buscar opciones","Find options")}/><CommandList>
          <CommandEmpty>{t("Sin opciones","No options")}</CommandEmpty>
          <CommandItem value={t("Todos","All")} onSelect={()=>choose("")}>{t("Todos","All")}</CommandItem>
          {choices.map(option=><CommandItem key={option} value={option} onSelect={()=>choose(option)}>{option}</CommandItem>)}
        </CommandList></Command>
      </PopoverContent>
    </Popover>
  </div>;
}

function GeneralSelect({label,value,choices,onChange}:{label:string;value:string;choices:string[][];onChange:(value:string)=>void}) {
  return <div className="grid gap-1 text-xs"><span>{label}</span>
    <Select value={value||"*"} onValueChange={next=>onChange(next==="*"?"":next)}>
      <SelectTrigger className="w-full" aria-label={label}><SelectValue/></SelectTrigger>
      <SelectContent>{choices.map(([key,text])=><SelectItem key={key} value={key||"*"}>{text}</SelectItem>)}</SelectContent>
    </Select>
  </div>;
}

function SellerRanking({title,rows,format}: {title:string; rows:[string,number][]; format:(amount:number)=>string}) {
  const t=usePortalText();
  return <Card className="min-w-0 gap-2 border-border px-3 py-3 shadow-none">
    <h2 className="m-0 text-sm font-semibold">{title}</h2>
    <Table className="text-xs" aria-label={title}>
      <TableHeader><TableRow className="border-border"><TableHead>{t("Cliente","Customer")}</TableHead><TableHead className="text-right">{t("Importe","Amount")}</TableHead></TableRow></TableHeader>
      <TableBody>{rows.map(([name,amount])=><TableRow key={name} className="border-border">
        <TableCell className="whitespace-normal break-words"><SalesCustomerLink name={name} /></TableCell>
        <TableCell className="text-right tabular-nums">{format(amount)}</TableCell>
      </TableRow>)}</TableBody>
    </Table>
  </Card>;
}

function SalesFilters({personal,open,onOpenChange,title,children}: {
  personal: boolean; open: boolean; onOpenChange:(open:boolean)=>void; title:string; children:ReactNode;
}) {
  if (!personal) return <div className="card eva-sales-controls" aria-label={title}>{children}</div>;
  return <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent side="bottom" aria-describedby={undefined} className="eva-filter-sheet max-h-[80dvh] overflow-y-auto p-4">
      <SheetHeader className="p-0 pr-8"><SheetTitle>{title}</SheetTitle></SheetHeader>
      {children}
    </SheetContent>
  </Sheet>;
}
