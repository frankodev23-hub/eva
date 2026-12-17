"use client";
import { useFinancialRevision } from "./use-financial-revision";



import { CustomerStatusFilter, type CustomerStatus } from "./customer-status";
import { SharedModal } from "./shared-modal";
import {assessmentColor} from "./customer-assessment-gauge";
import {commercialBands,commercialBand} from "./customer-financial-intelligence";
import { CommercialMethodology } from "./commercial-methodology";
import { useCommercial } from "./commercial-reader";
import { CustomerProductSales } from "./customer-product-sales";
import { CustomerCommercialActivity } from "./customer-commercial-activity";

import { usePortalText } from "./account-menu";
import { DashboardMetrics, Loading } from "./dashboard-ui";
import { Settings, ArrowDownUp, ChevronDown, Eye, ExternalLink, MessageSquare, Pencil, Search, SlidersHorizontal, Store } from "lucide-react";
import styles from "./customer-catalog.module.css";
import { CustomerDocumentPage } from "./customer-document-page";
import { CustomerFinances, type DriverFinanceStop } from "./customer-finances";
import { CustomerRow } from "./executive-components";
import { CustomerCard, CustomerTabPanel, FinanceIndicators, type CustomerTab } from "./customer-card";
import { FinancialScoreDetail } from "./financial-score";
import { ActionTooltip } from "./ui/action-tooltip";
import { RecordPagination } from "./ui/record-pagination";
import { Field, FieldLabel } from "./ui/shadcn/field";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/shadcn/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "./ui/shadcn/sheet";
import { Separator } from "./ui/shadcn/separator";
import { useIsMobile } from "./ui/shadcn/use-mobile";
import { Input } from "./ui/shadcn/input";
import { Badge } from "./ui/shadcn/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/shadcn/collapsible";
import { Card } from "./ui/shadcn/card";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "./ui/shadcn/accordion";
import cardStyles from "./customer-card.module.css";
import { Textarea } from "./ui/shadcn/textarea";
import { Button } from "./ui/shadcn/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { CustomerCue } from "./customer-cue";
import { Icon } from "./eva-icon";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { action, message, supabase } from "./client";
import { FollowupCalendar, FollowupDialog } from "./followup";

export type Customer = { internal_id: string; overdue_count?: number; overdue_cents?: number; oldest_due?: string; fields: Record<string, string | number | boolean | null> };
type Totals = { created: number; updated: number; unchanged: number };
type History = { id: string; file_name: string; imported_at: string; created_count: number; updated_count: number; unchanged_count: number };
const PAGE_SIZE = 25;
const emptyFilters = { location: "", route: "", seller: "", terms: "" };
const filterLabels = emptyFilters;
type FilterOptions = Record<keyof typeof emptyFilters, string[]>;

function Summary({ totals }: { totals: Totals }) {
  const t = usePortalText();
  return <p>Nuevos <strong>{totals.created}</strong> · Actualizados <strong>{totals.updated}</strong> · Sin cambios <strong>{totals.unchanged}</strong></p>;
}

export function CustomerCatalog({ readOnly = false, company, token, user, mode, catalogRevision = 0, profile, view = "both", sellerFilterScope }: {
  company: { id: string; netsuite_account: string | null }; token: string; user: string;
  mode: "business" | "employee" | "sales" | "shared"; catalogRevision?: number; profile?: ReactNode; view?: "both" | "clients" | "agenda"; assignedLocations?: string[]; sellerFilterScope?: string; readOnly?: boolean;
}) {
  const t = usePortalText();
  const id = company.id;
  const shared = mode === "shared";
  const [followup, setFollowup] = useState<{ internal_id: string; name: string; phone?: string | null } | "global">();
  const [revision, setRevision] = useState(0);
  const [agendaDate, setAgendaDate] = useState<string>();
  const [newEventDate, setNewEventDate] = useState<string>();
  const [account, setAccount] = useState(company.netsuite_account || "");
  const [savedAccount, setSavedAccount] = useState(account);
  const [query, setQuery] = useState("");
  const filterKey = mode==="sales" && sellerFilterScope ? "eva:seller-customer-filters:"+sellerFilterScope : null;
  const [initialFilters] = useState(()=>readSellerFilters(filterKey));
  const [filters, setFilters] = useState(()=>({...emptyFilters,route:initialFilters.route,terms:initialFilters.terms}));
  const [options, setOptions] = useState<FilterOptions>();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [customerTableSort, setCustomerTableSort] = useState<CustomerSort>(initialFilters.sort);
  const [overdueDays, setOverdueDays] = useState(initialFilters.overdue);
  const [filtersOpen,setFiltersOpen] = useState(false);
  const [filterDraft,setFilterDraft] = useState<SellerFilters>(initialFilters);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [portfolioMetrics, setPortfolioMetrics] = useState<Record<string, {
    balance: number | null; overdue: number | null; invoice_count: number | null;
    credit: number | null; credit_count: number | null; discount: number | null;
    last_purchase: string | null; followup_pending: boolean;
  }>>({});
  const [history, setHistory] = useState<History[]>([]);
  const [detail, setDetail] = useState<Customer>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [listError,setListError] = useState("");
  const [listRetry,setListRetry] = useState(0);
  const ageOrder=customerTableSort.key==="age"?customerTableSort.direction:null;
  const [status, setStatus] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [paging, setPaging] = useState(view!=="agenda");
  const [metrics, setMetrics] = useState<{ customers: number; locations: number; routes: number; withoutSeller: number }>();
  const metricsRevision=useFinancialRevision(id,mode==="sales"&&customers.length>0);
  const [behavior,setBehavior]=useState<{scores:Record<string,number>|null;bands:[number,string,string][]}>();
  const portfolioIds = useMemo(() => mode === "sales" || mode === "business" ? customers.map(({internal_id}) => internal_id).slice(0,26) : [], [customers,mode]);
  useEffect(() => {
    setPortfolioMetrics({});setBehavior(undefined);
    if (!portfolioIds.length) return;
    const controller = new AbortController();
    void supabase!.rpc(mode==="business"?"eva_catalog_payment_scores":"eva_seller_payment_scores",{c:id,customers:portfolioIds}).abortSignal(controller.signal)
      .then(({data,error})=>{if(!controller.signal.aborted&&!error)setBehavior(data)});
    if(mode!=="sales"||window.matchMedia("(max-width:639px)").matches)return ()=>controller.abort();
    void supabase!.rpc("eva_seller_customer_metrics", { c: id, customers: portfolioIds })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (!controller.signal.aborted && !error) setPortfolioMetrics(Object.fromEntries(
          (data ?? []).map((row: {customer_id: string}) => [row.customer_id,row])));
      });
    return () => controller.abort();
  }, [id, portfolioIds, metricsRevision,mode]);

  const [customerStatus,setCustomerStatus]=useState<CustomerStatus>("all");
  const filterStatus = mode==="business" || mode==="sales";
  const commercial=useCommercial(id,filterStatus?customers.map(customer=>customer.internal_id):[]);
  const prefKey="eva:exclusions:"+id+":"+user;
  const [pref,setPref]=useState({key:"",mask:0});
  const [draftStatus,setDraftStatus]=useState<CustomerStatus>("all");
  const [draftMask,configure]=useState<number>();
  const mask=pref.key===prefKey?pref.mask:0;
  useEffect(()=>{
    let value=0;
    let saved:string|null=null;
    try{saved=localStorage.getItem(prefKey+":status");value=Number(localStorage.getItem(prefKey))&15}catch{}
    setCustomerStatus(saved==="active"||saved==="inactive"?saved:"all");
    setPref({key:prefKey,mask:value});configure(undefined);setPage(0);
  },[prefKey]);
  function applyMask(value:number,next:CustomerStatus){
    try{localStorage.setItem(prefKey,String(value));localStorage.setItem(prefKey+":status",next)}catch{setError("No fue posible guardar las preferencias.");return}
    setCustomerStatus(next);setDetail(undefined);setPref({key:prefKey,mask:value});setPage(0);configure(undefined);
  }
  const loadCustomers = useCallback(async (signal: AbortSignal) => {
    if(pref.key!==prefKey)return;
    const options={exclude_mask:mask,status_filter:filterStatus?customerStatus:"all"};
    const generic = (pageNumber:number) => supabase!.rpc("eva_catalog_filtered", {...options,
      target_company: id, query_text: search, page_number: pageNumber, shared_catalog: shared,
      filter_location: filters.location, filter_route: filters.route, filter_seller: filters.seller, filter_terms: filters.terms,
    }).abortSignal(signal);
    const request = (pageNumber:number) => mode==="sales" ? supabase!.rpc(ageOrder?"eva_catalog_seller_age":"eva_catalog_seller", {...options,...(ageOrder?{oldest_first:ageOrder==="desc"}:{}),
      target_company:id,query_text:search,page_number:pageNumber,filter_route:filters.route,
      filter_terms:filters.terms,overdue_days:overdueDays,
    }).abortSignal(signal) : generic(pageNumber);
    const result=await request(page);
    if(signal.aborted)return;
    if(result.error){
      setCustomers([]);
      throw new Error(result.error.code==="P0484"?"Pendiente de actualización de facturas abiertas":result.error.message);
    }
    setCustomers((result.data??[]) as Customer[]);
    setLoaded(true);
  }, [id, search, page, shared, filters, mode, overdueDays,filterStatus,customerStatus,mask,pref.key,prefKey,ageOrder]);

  const loadHistory = useCallback(async () => {
    const result = await supabase!.from("customer_imports")
      .select("id,file_name,imported_at,created_count,updated_count,unchanged_count")
      .eq("company_id", id).order("imported_at", { ascending: false }).limit(10);
    if (result.error) throw new Error(result.error.message);
    setHistory(result.data);
  }, [id]);

  useEffect(() => {
    if (view === "agenda") return;
    const controller = new AbortController();
    setPaging(true);
    setListError("");
    void loadCustomers(controller.signal).catch((reason) => {
      if (!controller.signal.aborted) setListError(message(reason));
    }).finally(() => { if (!controller.signal.aborted) setPaging(false); });
    return () => controller.abort();
  }, [loadCustomers, catalogRevision, view, listRetry]);

  useEffect(() => {
    if (mode === "business") void loadHistory().catch((reason) => setError(message(reason)));
  }, [loadHistory, mode, catalogRevision]);

  useEffect(() => {
    if (view === "agenda") return;
    let current = true;
    setMetrics(undefined);
    void supabase!.rpc("customer_dashboard_counts", { target_company: id, full_catalog: mode === "business" || shared })
      .then(({ data, error }) => {
        if (!current) return;
        if (error) setError(error.message);
        else setMetrics(data);
      });
    return () => { current = false; };
  }, [id, mode, shared, view, catalogRevision]);

  useEffect(() => {
    if (view === "agenda") return;
    const controller = new AbortController();
    setOptions(undefined);
    void supabase!.rpc("customer_catalog_filter_options", { target_company: id, shared_catalog: shared })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) setError(error.message);
        else setOptions(data as FilterOptions);
      });
    return () => controller.abort();
  }, [id, shared, view, catalogRevision]);

  function ratings(key:string){
    const score=commercial?.rows?.get(key)?.score??null;
    const payment=behavior?.scores?.[key]??null;
    return <div className="flex flex-wrap gap-2 text-xs font-semibold">
      <span title="EVA Commercial" style={{color:assessmentColor(score,commercialBands)}}>{score??"—"} {commercialBand(score)?.[1]}</span>
      <span title={payment==null?"Sin evidencia suficiente":"Comportamiento de pagos"}>{t("Pagos","Payments")} <b style={{color:assessmentColor(payment,behavior?.bands??[])}}>{payment??"—"}</b></span>
    </div>;
  }
  const sortedCustomers = [...customers.slice(0, PAGE_SIZE)].sort((a, b) => {
    const { key, direction } = customerTableSort;
    if(key==="age") return 0; // Globally ordered before pagination.
    const av = key === "name" ? customerName(a) : key === "route" ? fieldValue(a, "CAD Territory") : key === "location" ? fieldValue(a, "Customer Location") : key === "salesrep" ? fieldValue(a, "Sales Rep") : key === "phone" ? fieldValue(a, "Phone") : key === "terms" ? fieldValue(a, "Terms") : Number(a.overdue_cents || 0);
    const bv = key === "name" ? customerName(b) : key === "route" ? fieldValue(b, "CAD Territory") : key === "location" ? fieldValue(b, "Customer Location") : key === "salesrep" ? fieldValue(b, "Sales Rep") : key === "phone" ? fieldValue(b, "Phone") : key === "terms" ? fieldValue(b, "Terms") : Number(b.overdue_cents || 0);
    const compare = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv), "es", { numeric: true, sensitivity: "base" });
    return direction === "asc" ? compare : -compare;
  });
  const toggleCustomerSort = (key: typeof customerTableSort.key) => setCustomerTableSort((current) => ({ key, direction: current.key === key && current.direction === "asc" ? "desc" : "asc" }));
  const customerSortHeader = (label: string, key: typeof customerTableSort.key) => <th scope="col" aria-sort={customerTableSort.key === key ? customerTableSort.direction === "asc" ? "ascending" : "descending" : "none"}><button type="button" className="eva-sort-button" onClick={() => toggleCustomerSort(key)}>{label}<span aria-hidden="true">{customerTableSort.key === key ? customerTableSort.direction === "asc" ? " ↑" : " ↓" : " ↕"}</span></button></th>;

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError("");
    setStatus("");
    try { await operation(); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const value = account.trim().toLowerCase();
      await action(token, "set_netsuite_account", { target_company: id, account: value });
      setSavedAccount(value);
      setStatus("Cuenta de NetSuite guardada.");
    });
  }

  const [highlightedCustomer, setHighlightedCustomer] = useState<string>();
  const highlighted = sortedCustomers.find((customer) => customer.internal_id === highlightedCustomer);

  function netSuiteLink(customer: Customer) {
    return savedAccount && <a target="_blank" rel="noopener noreferrer"
      href={`https://${savedAccount}.app.netsuite.com/app/common/entity/custjob.nl?id=${encodeURIComponent(customer.internal_id)}&whence=`}>
      Abrir en NetSuite
    </a>;
  }

  const [businessFiltersOpen,setBusinessFiltersOpen]=useState(false);
  const businessFilterControls=mode==="business" && <div className="flex flex-wrap items-end gap-2">
    {(Object.keys(filterLabels) as (keyof typeof filterLabels)[]).map(key=>{
      const label={location:t("Locación","Location"),route:t("Ruta","Route"),seller:t("Vendedor","Sales rep"),terms:t("Términos de pago","Payment terms")}[key];
      return <div key={key} className="grid min-w-32 gap-1 text-xs"><span>{label}</span>
        <Select value={filters[key] || "*"} disabled={!options} onValueChange={value=>{setFilters(previous=>({...previous,[key]:value==="*"?"":value}));setPage(0);}}>
          <SelectTrigger aria-label={label}><SelectValue/></SelectTrigger>
          <SelectContent><SelectItem value="*">{t("Sin filtro","Any")}</SelectItem>
            {[...new Set([...(options?.[key]??[]),filters[key]].filter(Boolean))].map(value=><SelectItem value={value} key={value}>{value}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>;
    })}
    <Button type="button" variant="ghost" size="sm" onClick={()=>{setSearch("");setQuery("");setFilters(emptyFilters);setPage(0);}}>{t("Limpiar filtros","Clear filters")}</Button>
  </div>;
  const CatalogPanel = mode==="sales" || mode==="business" ? Card : "section";
  return <>
  <div className={mode === "business" ? "business-catalog" : view === "both" ? "customer-dashboard" : "customer-dashboard customer-dashboard-single"}>
  {view !== "agenda" && <div className="customer-dashboard-main">
  {mode!=="sales" && <DashboardMetrics items={[
    { label: "Clientes", icon: "people", value: metrics?.customers.toLocaleString("es") ?? "—" },
    { label: "Locaciones", icon: "mapPin", value: metrics?.locations.toLocaleString("es") ?? "—" },
    { label: "Rutas", icon: "route", value: metrics?.routes.toLocaleString("es") ?? "—" },
    { label: "Sin vendedor", icon: "sales", value: metrics?.withoutSeller.toLocaleString("es") ?? "—" },
  ]} />}
  <CatalogPanel data-shadcn-workspace={mode==="business" ? "" : undefined} className={mode==="sales" || mode==="business" ? "min-w-0 gap-3 border-border p-3 shadow-none" : "card"} aria-labelledby="customer-heading">
    <div className={mode==="sales" ? "eva-customer-head flex flex-wrap items-center justify-between gap-2" : "row followup-heading"}>
      <h2 id="customer-heading" className={mode==="sales" ? "m-0 text-base font-semibold" : undefined}>{mode === "business" ? t("Catálogo de clientes", "Customer catalog") : mode === "sales" ? t("Mis clientes", "My customers") : t("Clientes de la empresa", "Company customers")}</h2>
      {mode==="business"&&<CommercialMethodology/>}
      <Button type="button" size="sm" variant="outline" className={mode==="sales"?"ml-auto order-last":""} title="Configuración del listado" aria-label="Configuración del listado" onClick={()=>{setDraftStatus(customerStatus);configure(mask)}}><Settings/>{mask>0&&<Badge>{mask.toString(2).split("1").length-1}</Badge>}</Button>
      {draftMask!==undefined&&<SharedModal title="Configuración del listado" onClose={()=>configure(undefined)} mobileSheet>
        {filterStatus&&<CustomerStatusFilter value={draftStatus} onChange={setDraftStatus}/>}
        {["ruta","locación","términos de pago","vendedor asignado"].map((name,i)=><label key={name} className="flex items-center gap-2 py-2"><input type="checkbox" checked={!!(draftMask&(1<<i))} onChange={()=>configure(draftMask^(1<<i))}/>Excluir clientes sin {name}</label>)}
        <div className="flex flex-wrap gap-2"><Button type="button" onClick={()=>applyMask(draftMask,draftStatus)}>Aplicar configuración</Button><Button type="button" variant="outline" onClick={()=>applyMask(0,"all")}>Restablecer valores predeterminados</Button></div>
      </SharedModal>}
      {mode==="sales" && metrics && <div className="flex flex-wrap gap-1">
        <Badge variant="outline" className="border-border">{metrics.customers.toLocaleString(t("es","en"))} {metrics.customers===1?t("cliente","customer"):t("clientes","customers")}</Badge>
        <Badge variant="outline" className="border-border">{metrics.routes.toLocaleString(t("es","en"))} {metrics.routes===1?t("ruta","route"):t("rutas","routes")}</Badge>
      </div>}
    </div>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    {mode === "sales" ? <div className="flex min-w-0 flex-wrap items-end gap-2">
      <form data-slot="seller-customer-search" className="flex min-w-0 flex-1 items-center gap-1.5" onSubmit={(event)=>{
        event.preventDefault();setDetail(undefined);setSearch(query.trim());setPage(0);
      }}>
        <Input type="search" aria-label={t("Buscar cliente","Search customers")} placeholder={t("Buscar cliente","Search customer")}
          value={query} onChange={(event)=>setQuery(event.target.value)} maxLength={120} className="min-w-0" />
        <Button type="submit" variant="outline" size="icon" className="eva-customer-search-icon size-10 border-border" disabled={busy} aria-label={t("Buscar cliente","Search customers")}><Search /></Button>
      </form>
      <Button type="button" variant="outline" className="min-h-10 border-border" onClick={()=>{
        setFilterDraft({route:filters.route,terms:filters.terms,overdue:overdueDays,sort:customerTableSort});setFiltersOpen(true);
      }}><SlidersHorizontal />{t("Filtros","Filters")}
        {[filters.route,filters.terms,overdueDays,search].filter(Boolean).length>0 && <Badge variant="secondary" aria-label={t("Filtros activos","Active filters")}>
          {[filters.route,filters.terms,overdueDays,search].filter(Boolean).length}
        </Badge>}
      </Button>
      <SellerCustomerFilters open={filtersOpen} onClose={()=>setFiltersOpen(false)} draft={filterDraft} onChange={setFilterDraft} options={options}
        onApply={()=>{
          setFilters({...emptyFilters,route:filterDraft.route,terms:filterDraft.terms});
          setOverdueDays(filterDraft.overdue);setCustomerTableSort(filterDraft.sort);setPage(0);
          if(filterDraft.clearSearch){setQuery("");setSearch("");}
          if (filterKey) {
            const {route,terms,overdue,sort}=filterDraft;
            try { sessionStorage.setItem(filterKey,JSON.stringify({route,terms,overdue,sort})); } catch { /* Storage is optional. */ }
          }
          setFiltersOpen(false);
        }} />
    </div> : <>
    {mode==="business" ? <>
      <div className="flex flex-wrap items-end gap-2">
        <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={event=>{event.preventDefault();setDetail(undefined);setSearch(query.trim());setPage(0);}}>
          <Input type="search" aria-label={t("Buscar cliente","Search customers")} value={query} maxLength={120}
            onChange={event=>setQuery(event.target.value)} placeholder={t("Nombre, ruta o teléfono","Name, route or phone")} />
          <ActionTooltip label={t("Buscar","Search")}><Button type="submit" variant="ghost" size="icon" className="eva-customer-search-icon" disabled={busy} aria-label={t("Buscar","Search")}><Search/></Button></ActionTooltip>
        </form>
        <Sheet open={businessFiltersOpen} onOpenChange={setBusinessFiltersOpen}>
          <Button type="button" variant="outline" className="md:hidden" onClick={()=>setBusinessFiltersOpen(true)}><SlidersHorizontal/>{t("Filtros","Filters")}</Button>
          <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto">
            <SheetHeader><SheetTitle>{t("Filtros de clientes","Customer filters")}</SheetTitle></SheetHeader>
            <div className="px-4 pb-4">{businessFilterControls}</div>
          </SheetContent>
        </Sheet>
      </div>
      <div className="hidden md:block">{businessFilterControls}</div>
    </> : <>
    <form className="row catalog-block catalog-toolbar eva-catalog-search" onSubmit={(event) => {
      event.preventDefault(); setDetail(undefined); setSearch(query.trim()); setPage(0);
    }}>
      <label>Buscar<input type="search" value={query} maxLength={120} onChange={(event) => setQuery(event.target.value)}
        placeholder="Nombre, ruta o teléfono" /></label>
      <ActionTooltip label="Buscar cliente"><button className="secondary eva-customer-search-icon" disabled={busy} aria-label="Buscar cliente"><Icon name="search" /></button></ActionTooltip>
    </form>
    <div className={styles.filters}>
      {(Object.keys(filterLabels) as (keyof typeof filterLabels)[]).map((key) => <label key={key}>{(key === "location" ? t("Locación", "Location") : key === "route" ? t("Ruta", "Route") : key === "seller" ? t("Vendedor", "Sales rep") : t("Términos de pago", "Payment terms"))}
        <select value={filters[key]} disabled={!options} onChange={(event) => {
          setFilters({ ...filters, [key]: event.target.value }); setPage(0);
        }}>
          <option value="">Sin filtro</option>
          {[...new Set([...(options?.[key] ?? []), ...(filters[key] ? [filters[key]] : [])])].map((value) => <option key={value}>{value}</option>)}
        </select>
      </label>)}
      {(search || query || overdueDays !== 0 || Object.values(filters).some(Boolean)) && <button type="button" className="secondary" onClick={() => {
        setQuery(""); setSearch(""); setFilters(emptyFilters); setOverdueDays(0); setPage(0);
      }}><Icon name="close" /> Limpiar filtros</button>}
    </div>
    </>}
    </>}
    {paging && <Loading>Cargando clientes…</Loading>}
    {!paging && listError && <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
      {listError.includes("Pendiente de actualización")?t("Facturas abiertas pendientes de actualización. Reintenta en unos minutos.","Open invoices are awaiting an update. Try again in a few minutes."):t("No se pudo consultar la lista de clientes.","Could not load the customer list.")}
      <Button type="button" variant="outline" size="sm" className="border-border" onClick={()=>setListRetry(value=>value+1)}>{t("Reintentar","Retry")}</Button>
    </div>}
    <div className={mode!=="sales" && highlighted ? "eva-workbench-pair eva-workbench-directory" : undefined}>
    {mode === "sales" ? <>
    <ul className="eva-portfolio-list sm:hidden" aria-label={t("Mis clientes","My customers")}>
      {sortedCustomers.map(customer=>{
        const key=customer.internal_id,name=customerName(customer);
        const score=commercial?.rows?.get(key)?.score??null,payment=behavior?.scores?.[key]??null;
        const band=commercialBand(score);
        const terms=fieldValue(customer,"Terms"),route=fieldValue(customer,"CAD Territory");
        return <li key={key}>
          <div><strong>{name}</strong><div className="text-xs text-muted-foreground">{route} · {terms}</div>
          <div className="eva-portfolio-points">
            <span style={{color:assessmentColor(score,commercialBands)}} title={band?"EVA Commercial":"EVA Commercial · evidencia insuficiente"} aria-label={"EVA Commercial "+(score??"sin evidencia")}>
              <b style={{borderColor:assessmentColor(score,commercialBands)}}>{score??"—"}</b> {band?.[1]}
            </span>
            <span title={payment==null?"Comportamiento de pagos · evidencia insuficiente":"Comportamiento de pagos"} aria-label={"Comportamiento de pagos "+(payment??"sin evidencia")}>
              {t("Pagos","Payments")} <b style={{color:assessmentColor(payment,behavior?.bands??[]),borderColor:assessmentColor(payment,behavior?.bands??[])}}>{payment??"—"}</b>
            </span>
          </div></div>
          <div className="flex items-center">
           <Button type="button" variant="ghost" size="icon" aria-label={"Ver ficha · "+name} onClick={()=>setDetail(customer)}><Eye/></Button>
           <Button type="button" variant="ghost" size="icon" aria-label={"Registrar seguimiento · "+name} onClick={()=>setFollowup({internal_id:key,name,phone:fieldValue(customer,"Phone")==="—"?null:fieldValue(customer,"Phone")})}><MessageSquare/></Button>
          </div>
        </li>
      })}
    </ul>
    <Table aria-label={t("Mis clientes","My customers")} containerProps={{className:"hidden sm:block rounded-md border border-border","aria-busy":paging}} className="hf-customers table-fixed border-collapse">
      <TableHeader><TableRow className="border-border">
        <TableHead className="w-[45%] sm:w-[40%]" aria-sort={customerTableSort.key==="name"?(customerTableSort.direction==="asc"?"ascending":"descending"):"none"}>
          <Button type="button" variant="ghost" size="xs" className="min-h-9 border-0 bg-transparent px-0 text-foreground" onClick={()=>toggleCustomerSort("name")}>{t("Cliente","Customer")} <ArrowDownUp /></Button>
        </TableHead>
        <TableHead className="px-1 text-right" aria-sort={customerTableSort.key==="overdue"?(customerTableSort.direction==="asc"?"ascending":"descending"):"none"}>
          <Button type="button" variant="ghost" size="xs" className="min-h-9 border-0 bg-transparent px-0 text-foreground" onClick={()=>toggleCustomerSort("overdue")}>{t("Saldo","Balance")} <ArrowDownUp /></Button>
        </TableHead>
        <TableHead className="w-[6.25rem] text-right"><span className="sr-only">{t("Acciones","Actions")}</span></TableHead>
      </TableRow></TableHeader>
      <TableBody>{sortedCustomers.map((customer)=>{
        const finance = portfolioMetrics[customer.internal_id];
        const overdue = finance?.overdue ?? (customer.overdue_count ? Number(customer.overdue_cents)/100 : null);
        const shown = overdue != null && overdue > 0 ? overdue : finance?.balance;
        const open = ()=>setDetail(customer);
        const terms = fieldValue(customer,"Terms");
        const route = fieldValue(customer,"CAD Territory");
        return <TableRow key={customer.internal_id} className="border-border">
          <TableCell colSpan={3} className="px-2.5 py-1 whitespace-normal">
            <Collapsible className="min-w-0">
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 sm:items-center">
                <Button type="button" variant="link" className="h-auto min-h-7! min-w-0 justify-start whitespace-normal break-words border-0 bg-transparent p-0 text-left text-foreground" onClick={open}>{customerName(customer)}</Button>
                {ratings(customer.internal_id)}
                {terms !== "—" ? <Badge variant="outline" className="mt-0.5 hidden max-w-28 sm:inline-flex whitespace-normal sm:max-w-40" data-tone={/^COD(?:\s*-?\s*HOT)?$/i.test(terms)?"success":"neutral"}>{terms}</Badge> : <span />}
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2">
                <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 text-xs text-muted-foreground">
                  <span className="min-w-0 break-words">{route !== "—" ? route : ""}</span>
                  <div className="hidden text-right leading-tight sm:block">
                    <span className={overdue!=null && overdue>0?"font-medium text-red-800 tabular-nums dark:text-red-200":"font-medium text-foreground tabular-nums"}>
                      {shown==null?"—":sellerMoney.format(shown)}
                    </span>
                    {overdue!=null && overdue>0 && <span className="block text-[11px]">{t("Vencido","Overdue")}</span>}
                  </div>
                </div>
                <div className="ml-auto flex shrink-0 items-center">
                  <ActionTooltip label={t("Ver ficha","Open customer")}><Button type="button" variant="ghost" size="icon" className="size-10 border-0 bg-transparent text-foreground" aria-label={t("Ver ficha","Open customer")+" · "+customerName(customer)} onClick={open}><Store /></Button></ActionTooltip>
                  <ActionTooltip label={t("Hablar con EVA","Talk to EVA")}><Button type="button" variant="ghost" size="icon" className="size-10 border-0 bg-transparent text-foreground" aria-label={t("Hablar con EVA","Talk to EVA")+" · "+customerName(customer)} onClick={()=>setFollowup({
                    internal_id:customer.internal_id,name:customerName(customer),phone:fieldValue(customer,"Phone")==="—" ? null : fieldValue(customer,"Phone"),
                  })}><MessageSquare /></Button></ActionTooltip>
                  <CollapsibleTrigger asChild><Button type="button" variant="ghost" size="icon" className="group hidden size-10 border-0 bg-transparent text-foreground sm:inline-flex" aria-label={t("Datos y seguimiento de","Details and follow-up for")+" "+customerName(customer)}>
                    <ChevronDown className="group-data-[state=open]:rotate-180" />
                  </Button></CollapsibleTrigger>
                </div>
              </div>
              <CollapsibleContent className="space-y-1 border-t border-border py-2 text-xs">
                {fieldValue(customer,"Phone") !== "—" && <span>{fieldValue(customer,"Phone")}</span>}
                {finance?.discount != null && <span className="block">{t("Descuento","Discount")} · {finance.discount}%</span>}
                <SellerCustomerMetrics row={finance} />
                {customer.oldest_due && <span className="block">{t("Desde","Since")} {customer.oldest_due}</span>}
              </CollapsibleContent>
            </Collapsible>
          </TableCell>
        </TableRow>;
      })}</TableBody>
    </Table></> : mode==="business" ? <Table className="hf-customers" aria-label={t("Catálogo de clientes","Customer catalog")} containerProps={{"aria-busy":paging}}>
      <TableHeader><TableRow>
        {([["name",t("Cliente","Customer")],["route",t("Ruta","Route")],["location",t("Locación","Location")],
          ["phone",t("Teléfono","Phone")],["terms",t("Términos","Terms")],["salesrep",t("Vendedor","Sales rep")]] as const).map(([key,label])=>
          <TableHead key={key} className={key==="name"||key==="route"?undefined:"hidden sm:table-cell"} aria-sort={customerTableSort.key===key?customerTableSort.direction==="asc"?"ascending":"descending":"none"}>
            <Button type="button" variant="ghost" size="sm" className="px-1" onClick={()=>toggleCustomerSort(key)}>{label}<ArrowDownUp/></Button>
          </TableHead>)}
        <TableHead>{t("Acciones","Actions")}</TableHead>
      </TableRow></TableHeader>
      <TableBody>{sortedCustomers.map(customer=><TableRow key={customer.internal_id}>
        <TableCell className="min-w-36 whitespace-normal"><Button type="button" variant="link" className="h-auto whitespace-normal px-0 text-left" onClick={()=>setDetail(customer)}>{customerName(customer)}</Button>
          <small className="block sm:hidden whitespace-normal">{["Customer Location","Sales Rep","Terms"].map(k=>fieldValue(customer,k)).join(" · ")}</small>{ratings(customer.internal_id)}
        </TableCell>
        {(["CAD Territory","Customer Location","Phone","Terms","Sales Rep"] as const).map(field=><TableCell key={field} className={field==="CAD Territory"?"whitespace-normal":"hidden sm:table-cell"}>
          {field==="Terms" && fieldValue(customer,field)!=="?" ? <Badge variant="outline">{fieldValue(customer,field)}</Badge> : fieldValue(customer,field)}
        </TableCell>)}
        <TableCell><div className="flex items-center gap-1">
          <ActionTooltip label={t("Ver ficha","Open customer")}><Button type="button" variant="ghost" size="icon" onClick={()=>setDetail(customer)} aria-label={t("Ver ficha","Open customer")+" ? "+customerName(customer)}><Eye/></Button></ActionTooltip>
          {savedAccount && <ActionTooltip label={t("Abrir en NetSuite","Open in NetSuite")}><Button asChild variant="ghost" size="icon">
            <a target="_blank" rel="noopener noreferrer" href={`https://${savedAccount}.app.netsuite.com/app/common/entity/custjob.nl?id=${encodeURIComponent(customer.internal_id)}&whence=`}
              aria-label={t("Abrir en NetSuite","Open in NetSuite")}><ExternalLink/></a>
          </Button></ActionTooltip>}
        </div></TableCell>
      </TableRow>)}</TableBody>
    </Table> : <div className="table-scroll" aria-busy={paging}>
      <table className="eva-mobile-records hf-customers">
        <thead><tr>{customerSortHeader("Cliente", "name")}{customerSortHeader("Ruta", "route")}{customerSortHeader("Locación", "location")}{customerSortHeader("Teléfono", "phone")}{customerSortHeader("Términos", "terms")}<th>Acciones</th><th>Seguimiento</th></tr></thead>
        <tbody key={customers.map(({ internal_id }) => internal_id).join(",")} className="eva-page-enter">{sortedCustomers.map((customer) => <CustomerRow key={customer.internal_id}>
          <td data-label="Cliente"><ActionTooltip label="Abrir ficha en EVA"><button type="button" className="link eva-record-select" onClick={() => { setHighlightedCustomer(customer.internal_id); setDetail(customer); }}>
            {customerName(customer)}
          </button></ActionTooltip></td>
          <td data-label="Ruta">{fieldValue(customer, "CAD Territory")}</td>
          <td data-label="Locación" className="max-sm:hidden!">{fieldValue(customer, "Customer Location")}</td>
          <td data-label="Teléfono" className="max-sm:hidden!">{fieldValue(customer, "Phone")}</td>
          <td data-label="Términos" className="max-sm:hidden!">{fieldValue(customer, "Terms")}</td>
          <td data-label="Acciones"><ActionTooltip label="Ver ficha"><button className="link icon-button" aria-label="Ver ficha" onClick={() => setDetail(customer)}><Icon name={"view"} /></button></ActionTooltip> {netSuiteLink(customer)}</td>
          <td data-label="Seguimiento">{!readOnly && <ActionTooltip label="Hablar con EVA"><button className="secondary" onClick={() => setFollowup({
            internal_id: customer.internal_id, name: customerName(customer),
            phone: fieldValue(customer, "Phone") === "—" ? null : fieldValue(customer, "Phone"),
          })} aria-label="Hablar con EVA"><Icon name="message" /></button></ActionTooltip>}</td>
        </CustomerRow>)}</tbody>
      </table>
    </div>}
    {mode!=="sales" && highlighted && <aside className="eva-record-detail" aria-label={t("Detalle del cliente", "Customer details")}>
      <h3>{customerName(highlighted)}</h3>
      <dl className="eva-document-fields">
        {(["Phone", "Terms", "CAD Territory", "Customer Location", "Sales Rep"] as const).map((field, index) => <div key={field}>
          <dt>{[t("Teléfono", "Phone"), t("Términos", "Terms"), t("Ruta", "Route"), t("Locación", "Location"), t("Vendedor", "Sales rep")][index]}</dt>
          <dd>{fieldValue(highlighted, field)}</dd>
        </div>)}
      </dl>
      <button type="button" className="secondary" onClick={() => setDetail(highlighted)}><Icon name="view" />{t("Abrir ficha", "Open customer record")}</button>
    </aside>}
    </div>
    {loaded && !paging && !listError && customers.length === 0 && <p className="muted" role="status">{t("No hay clientes para esta búsqueda.","No customers match this search.")}</p>}
    {!listError && (page > 0 || customers.length > PAGE_SIZE) && (mode==="sales" || mode==="business" ? <RecordPagination page={page} hasNext={customers.length>PAGE_SIZE} busy={busy || paging} onChange={setPage} /> : <div className="row">
      <button className="secondary" disabled={page === 0 || busy || paging} onClick={() => setPage(page - 1)}><Icon name="left" />Anterior</button>
      <span>Página {page + 1}</span>
      <button className="secondary" disabled={customers.length <= PAGE_SIZE || busy || paging} onClick={() => setPage(page + 1)}><Icon name="right" />Siguiente</button>
    </div>)}
    {detail && <CustomerDialog key={detail.internal_id} customer={detail} companyId={id} account={savedAccount} sellerView={mode==="sales"} readOnly={readOnly} internalOnly={readOnly || mode === "sales"} onClose={() => setDetail(undefined)} />}
    {mode === "business" && <div className="catalog-settings catalog-block">
      <form className="stack" onSubmit={saveAccount}>
        <label>ID de cuenta de NetSuite
          <input value={account} onChange={(event) => setAccount(event.target.value)}
            placeholder="5616726" maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9\x2D]{0,39}" />
        </label>
        <button className="secondary" disabled={busy}><Icon name="done" />Guardar cuenta</button>
      </form>
    </div>}
    {mode === "business" && <details className="catalog-block">
      <summary>Últimas importaciones</summary>
      {history.length === 0 && <p className="muted">Aún no hay importaciones.</p>}
      {history.map((item) => <div key={item.id} className="catalog-block">
        <strong>{item.file_name}</strong> · <time dateTime={item.imported_at}>{new Date(item.imported_at).toLocaleString("es")}</time>
        <Summary totals={{ created: item.created_count, updated: item.updated_count, unchanged: item.unchanged_count }} />
      </div>)}
    </details>}
  </CatalogPanel>
  </div>}
  {view !== "clients" && mode !== "business" && <aside className="customer-dashboard-sidebar">
    {profile}
    <FollowupCalendar seller={mode==="sales" || (mode==="shared" && view==="agenda")} company={id} user={user} canManage={false} revision={revision} agendaDate={agendaDate} onOpen={setFollowup}
      onCreate={(date) => { setNewEventDate(date); setFollowup("global"); }} />
  </aside>}
  </div>
  {followup && <FollowupDialog key={followup === "global" ? "global" : followup.internal_id}
    company={id} customer={followup === "global" ? undefined : followup}
    token={token} user={user} canManage={mode === "business"} initialDue={newEventDate}
    onClose={() => { setFollowup(undefined); setNewEventDate(undefined); }}
    onChange={(date) => { setAgendaDate(date); setRevision((previous) => previous + 1); }} />}
  </>;
}

type CustomerSort = { key: "name" | "route" | "location" | "phone" | "terms" | "overdue" | "age" | "salesrep"; direction: "asc" | "desc" };
type SellerFilters = { route:string; terms:string; overdue:number; sort:CustomerSort; clearSearch?:boolean };
const allSellerFilters: SellerFilters = {route:"",terms:"",overdue:0,sort:{key:"overdue",direction:"desc"}};

function readSellerFilters(key: string | null): SellerFilters {
  if (!key || typeof window==="undefined") return allSellerFilters;
  try {
    const value=JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof value?.route==="string" && typeof value.terms==="string" &&
      [0,1,8,31,61,91].includes(value.overdue) &&
      ["name","route","phone","terms","overdue","age"].includes(value.sort?.key) &&
      ["asc","desc"].includes(value.sort?.direction)) {
      return {route:value.route,terms:value.terms,overdue:value.overdue,sort:value.sort};
    }
  } catch { /* Invalid preferences do not limit the portfolio. */ }
  return allSellerFilters;
}

function SellerCustomerFilters({ open,onClose,draft,onChange,onApply,options }: {
  open:boolean; onClose:()=>void; draft:SellerFilters; onChange:(draft:SellerFilters)=>void; onApply:()=>void;
  options?:FilterOptions;
}) {
  const t=usePortalText();
  const mobile=useIsMobile();
  const prefix=useId();
  const noFilter="__all";
  const fields=[
    {key:"route" as const,label:t("Ruta","Route"),values:options?.route},
    {key:"terms" as const,label:t("Términos de pago","Payment terms"),values:options?.terms},
  ];
  const sortOptions=[
    {key:"name", label:t("Cliente","Customer")},{key:"route",label:t("Ruta","Route")},
    {key:"phone",label:t("Teléfono","Phone")},{key:"terms",label:t("Términos de pago","Payment terms")},
    {key:"age",label:t("Factura más atrasada","Most overdue invoice")},
    {key:"overdue",label:t("Saldo vencido","Overdue balance")},
  ] as const;
  const title=t("Filtros de clientes","Customer filters");
  const description=t("Acota los resultados de tu cartera.","Filter results within your portfolio.");
  const form=<>
    <div className="grid min-h-0 gap-3 overflow-y-auto overscroll-contain px-4 py-3 sm:grid-cols-2">
      {fields.map(({key,label,values})=><Field key={key}><FieldLabel htmlFor={prefix+"-"+key}>{label}</FieldLabel>
        <Select value={draft[key] || noFilter} onValueChange={(value)=>onChange({...draft,[key]:value===noFilter?"":value})} disabled={!values}>
          <SelectTrigger id={prefix+"-"+key} className="w-full border-border"><SelectValue /></SelectTrigger>
          <SelectContent className="z-[70]">
            <SelectItem value={noFilter}>{t("Sin filtro","All")}</SelectItem>
            {[...new Set([...(values??[]),draft[key]].filter(Boolean))].map((value)=><SelectItem key={value} value={value}>{value}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>)}
      <Field><FieldLabel htmlFor={prefix+"-overdue"}>{t("Facturas vencidas","Overdue invoices")}</FieldLabel>
        <Select value={String(draft.overdue)} onValueChange={(value)=>onChange({...draft,overdue:Number(value)})}>
          <SelectTrigger id={prefix+"-overdue"} className="w-full border-border"><SelectValue /></SelectTrigger>
          <SelectContent className="z-[70]">
            <SelectItem value="1">{t("Con saldo vencido","With overdue balance")}</SelectItem>
            <SelectItem value="0">{t("Todos los clientes","All customers")}</SelectItem>
            {[7,30,60,90].map((days)=><SelectItem key={days} value={String(days+1)}>{t(`Más de ${days} días`,`Over ${days} days`)}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      <Field><FieldLabel htmlFor={prefix+"-sort"}>{t("Ordenar por","Sort by")}</FieldLabel>
        <Select value={draft.sort.key} onValueChange={(value)=>{
          const selected=sortOptions.find(({key})=>key===value);
          if (selected) onChange({...draft,sort:{...draft.sort,key:selected.key}});
        }}>
          <SelectTrigger id={prefix+"-sort"} className="w-full border-border"><SelectValue /></SelectTrigger>
          <SelectContent className="z-[70]">{sortOptions.map(({key,label})=><SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      <Field><FieldLabel htmlFor={prefix+"-direction"}>{t("Dirección del orden","Sort direction")}</FieldLabel>
        <Select value={draft.sort.direction} onValueChange={(direction)=>{
          if(direction==="asc" || direction==="desc") onChange({...draft,sort:{...draft.sort,direction}});
        }}>
          <SelectTrigger id={prefix+"-direction"} className="w-full border-border"><SelectValue /></SelectTrigger>
          <SelectContent className="z-[70]"><SelectItem value="asc">{t("Ascendente","Ascending")}</SelectItem><SelectItem value="desc">{t("Descendente","Descending")}</SelectItem></SelectContent>
        </Select>
      </Field>
    </div>
    <Separator />
    <footer className="flex shrink-0 justify-between gap-2 px-4 pt-2.5 pb-[max(.75rem,env(safe-area-inset-bottom))]">
      <Button type="button" variant="outline" className="min-h-10 border-border" onClick={()=>onChange({route:"",terms:"",overdue:0,sort:{key:"overdue",direction:"desc"},clearSearch:true})}>
        {t("Limpiar","Clear")}
      </Button>
      <Button type="button" className="min-h-10 border-0" onClick={onApply}>{t("Aplicar filtros","Apply filters")}</Button>
    </footer>
  </>;
  const change=(value:boolean)=>{if(!value) onClose();};
  return mobile ? <Sheet open={open} onOpenChange={change}>
    <SheetContent side="bottom" className="max-h-[calc(100dvh-env(safe-area-inset-top)-.5rem)] gap-0 overflow-hidden rounded-t-xl border-border" closeLabel={t("Cerrar filtros","Close filters")}>
      <SheetHeader className="shrink-0 border-b border-border py-3 pr-16">
        <SheetTitle className="m-0 text-base">{title}</SheetTitle><SheetDescription className="m-0">{description}</SheetDescription>
      </SheetHeader>{form}
    </SheetContent>
  </Sheet> : <Dialog open={open} onOpenChange={change}>
    <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden border-border p-0 sm:max-w-xl" closeLabel={t("Cerrar filtros","Close filters")}>
      <DialogHeader className="shrink-0 border-b border-border px-4 py-3 pr-16">
        <DialogTitle className="m-0 text-base">{title}</DialogTitle><DialogDescription className="m-0">{description}</DialogDescription>
      </DialogHeader>{form}
    </DialogContent>
  </Dialog>;
}

const sellerMoney = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
function SellerCustomerMetrics({row}: {row?: {
  balance: number | null; invoice_count: number | null; credit: number | null;
  credit_count: number | null; last_purchase: string | null; followup_pending: boolean;
}}) {
  const t = usePortalText();
  if (!row) return null;
  return <dl className="eva-seller-client-metrics">
    {row.balance != null && <div><dt>{t("Balance","Balance")}</dt><dd>{sellerMoney.format(row.balance)}</dd></div>}
    {row.invoice_count != null && <div><dt>{t("Facturas abiertas","Open invoices")}</dt><dd>{row.invoice_count}</dd></div>}
    {row.credit != null && <div><dt>{t("Crédito disponible","Available credit")}</dt><dd>{sellerMoney.format(row.credit)} · {row.credit_count}</dd></div>}
    {row.last_purchase && <div><dt>{t("Última factura sincronizada","Latest recorded invoice")}</dt><dd>{row.last_purchase}</dd></div>}
    {row.followup_pending && <div><dt>{t("Seguimiento","Follow-up")}</dt><dd>{t("Pendiente","Pending")}</dd></div>}
  </dl>;
}

export function customerName(customer: Customer) {
  return String(customer.fields["Company Name"] || customer.fields.Name || "Cliente " + customer.internal_id);
}

function fieldValue(customer: Customer, heading: string) {
  const key = Object.keys(customer.fields).find((name) => name.toLowerCase() === heading.toLowerCase());
  return String((key && customer.fields[key]) ?? "—");
}

export function customerRecordLink(account: string | null, id: string) {
  return account && /^[\w-]+$/.test(account)
    ? `https://${account}.app.netsuite.com/app/common/entity/custjob.nl?id=${encodeURIComponent(id)}` : undefined;
}

export function CustomerDialog({ sellerView=false, customer, companyId, account, onClose, readOnly = false, internalOnly = false, driverStop }: {
  sellerView?: boolean; customer: Customer; companyId: string; account: string | null; onClose: () => void; readOnly?: boolean; showHistory?: boolean; internalOnly?: boolean; driverStop?: DriverFinanceStop;
}) {
  const t = usePortalText();
  const [tab, setTab] = useState<CustomerTab>("summary");
  const name = customerName(customer);
  const phone = fieldValue(customer, "Phone");
  const dial = phone.split(/\b(?:ext\.?|x)\s*\d+/i)[0].replace(/[^+\d]/g, "");
  const balance = fieldValue(customer, "Balance");
  const numericBalance = /^-?\$?\s*(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(balance)
    ? Number(balance.replace(/[$,\s]/g, "")) : NaN;
  const terms = fieldValue(customer, "Terms");
  const dueOnDelivery = /^COD$/.test(terms.toUpperCase().replace(/[^A-Z0-9]/g, ""));
  const comments = fieldValue(customer, "Comments");
  const href = internalOnly ? undefined : customerRecordLink(account, customer.internal_id);
  const address = fieldValue(customer, "Shipping Address");
  const addressLines = address.split(/\r?\n/);
  if (addressLines.length > 1 && addressLines[0].trim().toLowerCase() === name.trim().toLowerCase()) addressLines.shift();
  const info = [
    { label: t("Teléfono", "Phone"), icon: null, value: dial.length >= 7 ? <a href={`tel:${dial}`}>{phone}</a> : phone },
    { label: t("Nivel de precio", "Price level"), icon: "invoice", value: fieldValue(customer, "Price Level") },
    { label: t("Vendedor", "Sales rep"), icon: "people", value: fieldValue(customer, "Sales Rep") },
    { label: t("Territorio", "Territory"), icon: "route", value: fieldValue(customer, "CAD Territory") },
    { label: t("Locación", "Location"), icon: "mapPin", value: fieldValue(customer, "Customer Location") },
    { label: t("Dirección de envío", "Shipping address"), wide: true, icon: "truck", value: addressLines.map((line) => line.trim()).filter(Boolean).join(", ") },
  ] as const;

  const summary = <>
    <Card className="gap-0 p-3">
      <dl className={cardStyles.rows}>{info.filter(({value,icon}) => !(sellerView && (icon==="people" || icon==="mapPin")) && (typeof value !== "string" || (value !== "—" && value.trim()))).map(({label,icon,value}) =>
        <div key={label}><dt><CustomerCue icon={icon ?? "phone"}>{label}</CustomerCue></dt><dd>{value}</dd></div>)}</dl>
    </Card>
    <CustomerEvaDetails companyId={companyId} customerId={customer.internal_id} readOnly={readOnly}/>
  </>;
  const emptyDocs = <p className={cardStyles.note}>{t("No hay documentos disponibles en esta ficha.", "No documents are available in this card.")}</p>;
  const showHealth=!driverStop;
  return <CustomerCard title={name} onClose={onClose} tab={tab} onTabChange={setTab} guard showHealth={showHealth}
    seller={sellerView?null:fieldValue(customer, "Sales Rep")} location={sellerView?null:fieldValue(customer, "Customer Location")} terms={terms} cod={dueOnDelivery}
    actions={href && <ActionTooltip label={t("Abrir registro en NetSuite", "Open record in NetSuite")}>
      <Button asChild variant="outline" size="sm">
        <a href={href} target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true"/>{t("Abrir en NetSuite", "Open in NetSuite")}</a>
      </Button>
    </ActionTooltip>}>
    {account === "5616726" ? <CustomerFinances key={customer.internal_id} companyId={companyId} customerId={customer.internal_id}
      internalOnly={internalOnly} driverStop={driverStop} tab={tab} summary={summary}
      invoices={<CustomerDocumentPage kind="invoice" companyId={companyId} customerId={customer.internal_id} internalOnly={internalOnly}/>}
      credits={<CustomerDocumentPage kind="credit" companyId={companyId} customerId={customer.internal_id} internalOnly={internalOnly}/>}/>
      : <>
        <CustomerTabPanel tab="summary" active={tab}>
          <FinanceIndicators values={[Number.isFinite(numericBalance) ? sellerMoney.format(numericBalance) : balance || "—","—","—"]}/>
          {summary}
        </CustomerTabPanel>
        <CustomerTabPanel tab="invoices" active={tab}>{emptyDocs}</CustomerTabPanel>
        <CustomerTabPanel tab="credits" active={tab}>{emptyDocs}</CustomerTabPanel>
      </>}
    <CustomerTabPanel tab="history" active={tab}>
      {account==="5616726" && !driverStop && <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={()=>setTab("invoices")}>{t("Historial de facturas","Invoice history")}</Button><Button type="button" variant="outline" onClick={()=>setTab("credits")}>{t("Historial de notas de crédito","Credit memo history")}</Button></div>}
      {account === "5616726" ? <CustomerCommercialHistory companyId={companyId} customerId={customer.internal_id} internalOnly={internalOnly}/>
        : <p className={cardStyles.note}>{t("No hay historial comercial disponible en esta ficha.", "No commercial history is available in this card.")}</p>}
    </CustomerTabPanel>
    <CustomerTabPanel tab="comments" active={tab} keep>
      <CustomerComments key={customer.internal_id} companyId={companyId} customerId={customer.internal_id} original={comments} readOnly={readOnly}/>
    </CustomerTabPanel>
    {showHealth&&<CustomerTabPanel tab="health" active={tab}>
      <FinancialScoreDetail companyId={companyId} customerId={customer.internal_id}/>
    </CustomerTabPanel>}
  </CustomerCard>;
}

type Payment = {id:string;reference:string|null;paid_on:string|null;amount:number|null;currency:string|null;status:string|null};

function CustomerPayments({companyId,customerId}:{companyId:string;customerId:string}) {
  const t=usePortalText();
  const [page,setPage]=useState(0);
  const [revision,reload]=useState(0);
  const paymentsRevision=useFinancialRevision(companyId,true,"payments,paymentApplications");
  const key=JSON.stringify([companyId,customerId,page,revision,paymentsRevision]);
  const [result,setResult]=useState<{key:string;rows:Payment[];failed:boolean}>();
  useEffect(()=>{
    const request=new AbortController();
    async function load(){
      try{
        const {data,error}=await supabase!.rpc("eva_customer_payments",{c:companyId,k:customerId,page})
          .abortSignal(AbortSignal.any([request.signal,AbortSignal.timeout(12000)]));
        if(!request.signal.aborted)setResult({key,rows:data??[],failed:!!error||!Array.isArray(data)});
      }catch{if(!request.signal.aborted)setResult({key,rows:[],failed:true})}
    }
    void load();
    return ()=>request.abort();
  },[key,companyId,customerId,page]);
  if(result?.key!==key)return <p role="status">{t("Consultando pagos…","Loading payments…")}</p>;
  return <div className="grid gap-2">
    {result.failed ? <p role="alert">{t("No se pudo consultar el historial de pagos.","Could not load payment history.")}</p>
      : result.rows.length===0 ? <p>{t("Sin pagos en esta página.","No payments on this page.")}</p>
      : <ul>{result.rows.slice(0,25).map(p=><li key={p.id} className="border-b py-2 text-sm">
        <strong>{p.reference||p.id}</strong> · {p.paid_on||"—"} · {p.currency} {p.amount==null?"—":Number(p.amount).toLocaleString(undefined,{minimumFractionDigits:2})} · {p.status}
      </li>)}</ul>}
    <div className="flex flex-wrap gap-2">
      {page>0&&<Button type="button" variant="outline" onClick={()=>setPage(page-1)}>{t("Anterior","Previous")}</Button>}
      <Button type="button" variant="outline" onClick={()=>reload(revision+1)}>{t("Actualizar","Refresh")}</Button>
      {!result.failed&&result.rows.length>25&&<Button type="button" variant="outline" onClick={()=>setPage(page+1)}>{t("Siguiente","Next")}</Button>}
    </div>
  </div>;
}

function CustomerCommercialHistory({ companyId, customerId, internalOnly }: {
  companyId: string; customerId: string; internalOnly: boolean;
}) {
  const t = usePortalText();
  const [section,setSection] = useState("");
  return <Accordion type="single" collapsible value={section} onValueChange={setSection} data-eva-query-controls>
    <AccordionItem value="payments">
      <AccordionTrigger>{t("Historial de pagos","Payment history")}</AccordionTrigger>
      <AccordionContent>{section==="payments" && <CustomerPayments key={customerId} companyId={companyId} customerId={customerId}/>}</AccordionContent>
    </AccordionItem>
    <AccordionItem value="commercial">
      <AccordionTrigger>{t("Actividad comercial", "Commercial activity")}</AccordionTrigger>
      <AccordionContent>{section === "commercial" && <CustomerCommercialActivity companyId={companyId} customerId={customerId}/>}</AccordionContent>
    </AccordionItem>
    <AccordionItem value="products">
      <AccordionTrigger>{t("Productos comprados", "Purchased products")}</AccordionTrigger>
      <AccordionContent>{section === "products" && <CustomerProductSales companyId={companyId} customerId={customerId}/>}</AccordionContent>
    </AccordionItem>
  </Accordion>;
}

function CustomerComments({ companyId, customerId, original, readOnly }: {
  companyId: string; customerId: string; original: string; readOnly: boolean;
}) {
  const t = usePortalText();
  const [entries, setEntries] = useState<{ id: string; body: string; origin: string; created_at: string }[]>();
  const [draft, setDraft] = useState("");
  const [editingComment, setEditingComment] = useState(false);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const request = useRef<string | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("eva_customer_comment_history", { c: companyId, k: customerId })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) setError(true);
        else setEntries(data ?? []);
      });
    return () => controller.abort();
  }, [companyId, customerId, revision]);

  async function append(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim() || saving) return;
    setSaving(true);
    setError(false);
    request.current ??= crypto.randomUUID();
    try {
      const result = await supabase!.rpc("eva_append_customer_comment", {
        c: companyId, k: customerId, comment: draft, request_id: request.current,
      });
      if (result.error) { setError(true); return; }
      setDraft("");
      setEditingComment(false);
      request.current = undefined;
      setRevision((count) => count + 1);
    } catch { setError(true); }
    finally { setSaving(false); }
  }

  return <section className={cardStyles.comments}>
    {!readOnly && !editingComment && <Button type="button" variant="outline" size="sm" onClick={() => setEditingComment(true)}>
      <Icon name="message"/>{t("Agregar comentario", "Add comment")}
    </Button>}
    {!readOnly && editingComment && <form onSubmit={(event) => void append(event)}>
      <label>{t("Instrucción operativa visible para el equipo asignado", "Operational instruction visible to the assigned team")}
        <Textarea autoFocus value={draft} onChange={(event) => { request.current = undefined; setDraft(event.target.value); }}
          disabled={saving} maxLength={8000} rows={3}/>
      </label>
      <footer>
        <Button type="button" variant="outline" disabled={saving} onClick={() => { setEditingComment(false); setDraft(""); request.current = undefined; }}>
          {t("Cancelar", "Cancel")}
        </Button>
        <Button type="submit" disabled={saving || !draft.trim()}>{t("Guardar comentario", "Save comment")}</Button>
      </footer>
    </form>}
    {original !== "—" && original.trim() && <article><small>NetSuite</small><p>{original}</p></article>}
    {entries?.map((entry) => <article key={entry.id}>
      <small>{entry.origin === "workbook" ? t("Importación", "Import") : "EVA"} · {new Date(entry.created_at).toLocaleDateString(t("es-US","en-US"))}</small>
      <p>{entry.body}</p>
    </article>)}
    {error && <p role="alert">{t("No se pudo completar la consulta o el guardado de comentarios.", "Could not load or save comments.")}</p>}
  </section>;
}

function CustomerHourRange({ name, label, value }: { name: string; label: string; value?: string }) {
  const saved = /^(\d{2}:\d{2})[–-](\d{2}:\d{2})$/.exec(value ?? "");
  return <fieldset className={styles.hourRange}>
    <legend>{label}</legend>
    <Input type="time" name={`${name}_from`} aria-label={`${label} · Desde`} defaultValue={saved?.[1]} />
    <Input type="time" name={`${name}_to`} aria-label={`${label} · Hasta`} defaultValue={saved?.[2]} />
    {!saved && value && <small>{value}</small>}
  </fieldset>;
}

function CustomerEvaDetails({ companyId, customerId, readOnly }: { readOnly:boolean; companyId: string; customerId: string }) {
  const t = usePortalText();
  const [details, setDetails] = useState<{ discount_percent: number | null; business_hours: string; delivery_hours: string }>();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let current = true;
    void supabase!.from("customer_eva_details").select("discount_percent,business_hours,delivery_hours")
      .eq("company_id", companyId).eq("customer_id", customerId).maybeSingle().then(({ data, error }) => {
        if (!current) return;
        if (error) setError(error.message);
        else setDetails(data ?? { discount_percent: null, business_hours: "", delivery_hours: "" });
      });
    return () => { current = false; };
  }, [companyId, customerId]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const percent = String(fields.get("discount") ?? "").trim();
    function range(name: string, previous?: string) {
      const from = String(fields.get(`${name}_from`) ?? "");
      const to = String(fields.get(`${name}_to`) ?? "");
      if (Boolean(from) !== Boolean(to)) throw new Error(t("Completa ambas horas del horario.", "Enter both times for the schedule."));
      return from ? `${from}–${to}` : previous && !/^\d{2}:\d{2}[–-]\d{2}:\d{2}$/.test(previous) ? previous : "";
    }
    setSaving(true); setError(""); setNotice("");
    try {
      if (percent && (!/^\d+(?:\.\d{1,2})?$/.test(percent) || Number(percent) > 100)) {
        throw new Error(t("Ingresa un porcentaje entre 0 y 100.", "Enter a percentage from 0 to 100."));
      }
      const updated = {
        discount_percent: percent === "" ? null : Number(percent),
        business_hours: range("hours", details?.business_hours),
        delivery_hours: range("delivery_hours", details?.delivery_hours),
      };
      const { error } = await supabase!.from("customer_eva_details").upsert({
        company_id: companyId, customer_id: customerId, ...updated,
      });
      if (error) throw new Error(error.message);
      setDetails(updated); setEditing(false); setNotice("Datos guardados en EVA.");
    } catch (reason) { setError(message(reason)); }
    finally { setSaving(false); }
  }

  return <Card className="gap-2 p-3" aria-label={t("Datos en EVA", "EVA details")}>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {editing ? <form className={styles.evaForm} onSubmit={(event) => void save(event)}>
      <label>{t("Descuento (%)", "Discount (%)")}<Input name="discount" type="number" inputMode="decimal" min="0" max="100" step=".01" defaultValue={details?.discount_percent ?? ""} /></label>
      <CustomerHourRange name="hours" label={t("Horario de atención", "Business hours")} value={details?.business_hours} />
      <CustomerHourRange name="delivery_hours" label={t("Horario de entrega", "Delivery hours")} value={details?.delivery_hours} />
      <footer><Button type="submit" disabled={saving}>{t("Guardar", "Save")}</Button>
        <Button variant="outline" type="button" disabled={saving} onClick={() => setEditing(false)}>{t("Cancelar", "Cancel")}</Button></footer>
    </form> : details && <><dl className={cardStyles.rows}>
      <div><dt><CustomerCue icon="tag">{t("Descuento", "Discount")}</CustomerCue></dt><dd>{details.discount_percent === null ? t("Sin registrar", "Not set") : `${details.discount_percent} %`}</dd></div>
      <div><dt><CustomerCue icon="clock">{t("Horario de atención", "Business hours")}</CustomerCue></dt><dd>{details.business_hours || t("Sin registrar", "Not set")}</dd></div>
      <div><dt><CustomerCue icon="truck">{t("Horario de entrega", "Delivery hours")}</CustomerCue></dt><dd>{details.delivery_hours || t("Sin registrar", "Not set")}</dd></div>
    </dl>{!readOnly && <ActionTooltip label={t("Editar descuento y horario", "Edit discount and hours")}>
      <Button type="button" variant="outline" size="icon-sm" aria-label={t("Editar descuento y horario", "Edit discount and hours")}
        onClick={() => { setEditing(true); setNotice(""); }}><Pencil aria-hidden="true"/></Button>
    </ActionTooltip>}</>}
  </Card>;
}
