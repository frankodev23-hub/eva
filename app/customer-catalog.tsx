"use client";
import { useFinancialRevision } from "./use-financial-revision";



import { CustomerStatusFilter, type CustomerStatus } from "./customer-status";
import { SharedModal } from "./shared-modal";
import {assessmentColor} from "./customer-assessment-gauge";
import {commercialBands} from "./customer-financial-intelligence";
import { CommercialMethodology } from "./commercial-methodology";
import {Popover,PopoverTrigger,PopoverContent} from "./ui/shadcn/popover";
import listStyle from "./client-list.module.css";
import { CustomerProductSales } from "./customer-product-sales";
import { CustomerCommercialActivity } from "./customer-commercial-activity";

import { usePortalText } from "./account-menu";
import { Loading } from "./dashboard-ui";
import { Gauge,CircleGauge,TriangleAlert,Settings, Eye, ExternalLink, MessageSquare, Pencil, Search, SlidersHorizontal } from "lucide-react";
import styles from "./customer-catalog.module.css";
import { CustomerDocumentPage } from "./customer-document-page";
import { CustomerFinances, type DriverFinanceStop } from "./customer-finances";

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

export type Customer = { score?:number|null;payment?:number|null;overdue?:boolean|null;published?:string; internal_id: string; overdue_count?: number; overdue_cents?: number; oldest_due?: string; fields: Record<string, string | number | boolean | null> };
type Totals = { created: number; updated: number; unchanged: number };
type History = { id: string; file_name: string; imported_at: string; created_count: number; updated_count: number; unchanged_count: number };
const PAGE_SIZE = 25;
const emptyFilters = { location: "", route: "", seller: "", terms: "" };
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

  const [status, setStatus] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [paging, setPaging] = useState(view!=="agenda");
  const [metrics, setMetrics] = useState<{ customers: number; locations: number; routes: number; withoutSeller: number }>();
  const customerRevision=useFinancialRevision(id,view!=="agenda","customers");
  const metricsRevision=useFinancialRevision(id,view!=="agenda");
  const [pageInfo,setPageInfo]=useState<{total?:number;restricted?:boolean;bands:[number,string,string][]}>({bands:[]});
  const restricted=mode==="sales"||pageInfo.restricted===true;
  const [bands,setBands]=useState({commercial:initialFilters.commercial,payments:initialFilters.payments});
  const portfolioIds = useMemo(() => mode === "sales" ? customers.map(({internal_id}) => internal_id).slice(0,26) : [], [customers,mode]);
  useEffect(() => {
    setPortfolioMetrics({});
    if (!portfolioIds.length) return;
    const controller = new AbortController();

    if(mode!=="sales"||window.matchMedia("(max-width:639px)").matches)return ()=>controller.abort();
    void supabase!.rpc("eva_seller_customer_metrics", { c: id, customers: portfolioIds })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (!controller.signal.aborted && !error) setPortfolioMetrics(Object.fromEntries(
          (data ?? []).map((row: {customer_id: string}) => [row.customer_id,row])));
      });
    return () => controller.abort();
  }, [id, portfolioIds, metricsRevision,mode]);

  const [customerStatus,setCustomerStatus]=useState<CustomerStatus>("all");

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
    const i=commercialBands.findIndex(([min])=>String(min)===bands.commercial);
    const result=await supabase!.rpc("eva_client_list",{target_company:id,params:{
      search,page,shared,mask,status:customerStatus,...filters,...bands,days:overdueDays,
      sort:customerTableSort.key,direction:customerTableSort.direction,
      low:i<0?null:commercialBands[i][0],high:i<0?null:i===0?100:commercialBands[i-1][0]-1
    }}).abortSignal(signal);
    if(signal.aborted)return;
    if(result.error){
      setCustomers([]);
      throw new Error(result.error.code==="P0484"?"Pendiente de actualización de facturas abiertas":result.error.message);
    }
    const latest: Customer[] = result.data?.rows??[];
    setCustomers(latest);
    setDetail(current=>current && (latest.find(row=>row.internal_id===current.internal_id)??current));
    setPageInfo({total:result.data?.total,restricted:result.data?.restricted,bands:result.data?.bands??[]});
    setLoaded(true);
  },[id,search,page,shared,filters,bands,overdueDays,customerStatus,mask,pref.key,prefKey,customerTableSort]);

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
  }, [loadCustomers, catalogRevision, view, listRetry,metricsRevision]);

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
  }, [id, mode, shared, view, catalogRevision,customerRevision]);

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
  }, [id, shared, view, catalogRevision,customerRevision]);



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

  const CatalogPanel=Card;
  return <>
  <div className={mode === "business" ? "business-catalog" : view === "both" ? "customer-dashboard" : "customer-dashboard customer-dashboard-single"}>
  {view !== "agenda" && <div className="customer-dashboard-main">
  <CatalogPanel data-shadcn-workspace="" className="min-w-0 gap-3 border-border p-3 shadow-none" aria-labelledby="customer-heading">
    <div className="eva-customer-head flex flex-wrap items-center justify-between gap-2">
      <h2 id="customer-heading" className="m-0 text-base font-semibold">{mode === "business" ? t("Catálogo de clientes", "Customer catalog") : mode === "sales" ? t("Mis clientes", "My customers") : t("Clientes de la empresa", "Company customers")}</h2>

      <Button type="button" size="sm" variant="outline" className="ml-auto order-last" title="Configuración del listado" aria-label="Configuración del listado" onClick={()=>{setDraftStatus(customerStatus);configure(mask)}}><Settings/>{mask>0&&<Badge>{mask.toString(2).split("1").length-1}</Badge>}</Button>
      {draftMask!==undefined&&<SharedModal title="Configuración del listado" onClose={()=>configure(undefined)} mobileSheet>
        <CustomerStatusFilter value={draftStatus} onChange={setDraftStatus}/>
        {["ruta","locación","términos de pago","vendedor asignado"].map((name,i)=><label key={name} className="flex items-center gap-2 py-2"><input type="checkbox" checked={!!(draftMask&(1<<i))} onChange={()=>configure(draftMask^(1<<i))}/>Excluir clientes sin {name}</label>)}
        <div className="flex flex-wrap gap-2"><Button type="button" onClick={()=>applyMask(draftMask,draftStatus)}>Aplicar configuración</Button><Button type="button" variant="outline" onClick={()=>applyMask(0,"all")}>Restablecer valores predeterminados</Button></div>
      </SharedModal>}
      <div className="flex flex-wrap gap-1 text-xs">
        <Badge variant="outline">{pageInfo.total??"—"} {t("clientes","customers")}</Badge>
        {metrics&&<Badge variant="outline">{metrics.routes} {metrics.routes===1?t("ruta","route"):t("rutas","routes")}</Badge>}
        {mode==="business"&&<span className="hidden sm:inline"><CommercialMethodology/></span>}
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    <div className="flex min-w-0 flex-wrap items-end gap-2">
      <form data-slot="seller-customer-search" className="flex min-w-0 flex-1 items-center gap-1.5" onSubmit={(event)=>{
        event.preventDefault();setDetail(undefined);setSearch(query.trim());setPage(0);
      }}>
        <Input type="search" aria-label={t("Buscar cliente","Search customers")} placeholder={t("Buscar cliente","Search customer")}
          value={query} onChange={(event)=>setQuery(event.target.value)} maxLength={120} className="min-w-0" />
        <Button type="submit" variant="outline" size="icon" className="eva-customer-search-icon size-10 border-border" disabled={busy} aria-label={t("Buscar cliente","Search customers")}><Search /></Button>
      </form>
      <Button type="button" variant="outline" className="min-h-10 border-border" onClick={()=>{
        setFilterDraft({...filters,...bands,overdue:overdueDays,sort:customerTableSort});setFiltersOpen(true);
      }}><SlidersHorizontal />{t("Filtros","Filters")}
        {[...Object.values(filters),...Object.values(bands),overdueDays,search].filter(Boolean).length>0 && <Badge variant="secondary" aria-label={t("Filtros activos","Active filters")}>
          {[...Object.values(filters),...Object.values(bands),overdueDays,search].filter(Boolean).length}
        </Badge>}
      </Button>
      <SellerCustomerFilters open={filtersOpen} onClose={()=>setFiltersOpen(false)} draft={filterDraft} onChange={setFilterDraft} options={options} restricted={restricted} paymentBands={pageInfo.bands}
        onApply={()=>{
          setFilters({location:restricted?"":filterDraft.location,seller:restricted?"":filterDraft.seller,route:filterDraft.route,terms:filterDraft.terms});
          setBands({commercial:filterDraft.commercial,payments:filterDraft.payments});
          setOverdueDays(filterDraft.overdue);setCustomerTableSort(filterDraft.sort);setPage(0);
          if(filterDraft.clearSearch){setQuery("");setSearch("");}
          if (filterKey) {
            const {route,terms,overdue,sort}=filterDraft;
            try { sessionStorage.setItem(filterKey,JSON.stringify({route,terms,overdue,sort,commercial:filterDraft.commercial,payments:filterDraft.payments})); } catch { /* Storage is optional. */ }
          }
          setFiltersOpen(false);
        }} />
    </div>
    {paging && <Loading>Cargando clientes…</Loading>}
    {!paging && listError && <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
      {listError.includes("Pendiente de actualización")?t("Facturas abiertas pendientes de actualización. Reintenta en unos minutos.","Open invoices are awaiting an update. Try again in a few minutes."):t("No se pudo consultar la lista de clientes.","Could not load the customer list.")}
      <Button type="button" variant="outline" size="sm" className="border-border" onClick={()=>setListRetry(value=>value+1)}>{t("Reintentar","Retry")}</Button>
    </div>}
    <ul className={listStyle.list} aria-busy={paging} aria-label={t("Clientes","Customers")}>
      {customers.slice(0,PAGE_SIZE).map(customer=>{
        const key=customer.internal_id,name=customerName(customer),phone=fieldValue(customer,"Phone");
        const score=customer.score??null,payment=customer.payment??null;
        const amount=customer.fields.Balance;
        const balance=typeof amount==="number"&&Number.isFinite(amount)?amount:null;
        const finance=portfolioMetrics[key];
        const label=balance===null?t("Balance oficial pendiente de actualización","Official balance awaiting refresh"):t("Balance oficial","Official balance");
        return <li key={key}>
          <div className={listStyle.identity}>
            <button type="button" className={listStyle.name} onClick={()=>setDetail(customer)}>{name}</button>
            <div className={listStyle.meta}>{fieldValue(customer,"CAD Territory")} · {fieldValue(customer,"Terms")}</div>
          </div>
          <div className={listStyle.gauges}>
            <Meter score={score} label="EVA Commercial" color={assessmentColor(score,commercialBands)} />
            <Meter payment score={payment} label={t("Comportamiento de pagos","Payment behavior")} color={assessmentColor(payment,pageInfo.bands)} />
          </div>
          <div className={listStyle.balance} data-large={balance!==null&&Math.abs(balance)>=100000} data-tone={balance===null||balance===0?"neutral":balance<0?"credit":"amount"} title={label}>
            <span className="sr-only">{label} </span>{balance===null?"—":sellerMoney.format(balance)}
            {customer.overdue===true&&<span className={listStyle.warning}><TriangleAlert size={13}/>{t("Vencido","Overdue")}</span>}
          </div>
          <div className={listStyle.actions}>
            <Button type="button" variant="ghost" size="icon" aria-label={t("Ver ficha","Open customer")+" · "+name} onClick={()=>setDetail(customer)}><Eye/></Button>
            {!readOnly&&<Button type="button" variant="ghost" size="icon" aria-label={t("Registrar seguimiento","Record follow-up")+" · "+name} onClick={()=>setFollowup({internal_id:key,name,phone:phone==="—"?null:phone})}><MessageSquare/></Button>}
          </div>
          {!restricted&&<div className={listStyle.context}>{fieldValue(customer,"Customer Location")} · {fieldValue(customer,"Sales Rep")}</div>}
          {mode==="sales"&&finance&&<details className={listStyle.summary}>
            <summary>{t("Detalles","Details")}</summary>
            {phone!=="—"&&<span>{phone}</span>}
            {finance.discount!=null&&<span> · {t("Descuento","Discount")} {finance.discount}</span>}
            <SellerCustomerMetrics row={{...finance,balance}}/>
            {customer.oldest_due&&<span>{t("Desde","Since")} {customer.oldest_due}</span>}
          </details>}
        </li>;
      })}
    </ul>
    {loaded && !paging && !listError && customers.length === 0 && <p className="muted" role="status">{t("No hay clientes para esta búsqueda.","No customers match this search.")}</p>}
    {!listError&&(page>0||customers.length>PAGE_SIZE)&&<RecordPagination page={page} hasNext={customers.length>PAGE_SIZE} busy={busy||paging} onChange={setPage}/>}
    {detail && <CustomerDialog key={detail.internal_id} customer={detail} companyId={id} account={savedAccount} sellerView={restricted} readOnly={readOnly} internalOnly={readOnly || restricted} onClose={() => setDetail(undefined)} />}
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
type SellerFilters = { location:string;seller:string;commercial:string;payments:string;route:string;terms:string;overdue:number;sort:CustomerSort;clearSearch?:boolean };
const allSellerFilters:SellerFilters={location:"",seller:"",commercial:"",payments:"",route:"",terms:"",overdue:0,sort:{key:"overdue",direction:"desc"}};

function readSellerFilters(key: string | null): SellerFilters {
  if (!key || typeof window==="undefined") return allSellerFilters;
  try {
    const value=JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof value?.route==="string" && typeof value.terms==="string" &&
      [0,1,8,31,61,91].includes(value.overdue) &&
      ["name","route","phone","terms","overdue","age"].includes(value.sort?.key) &&
      ["asc","desc"].includes(value.sort?.direction)) {
      return {...allSellerFilters,commercial:typeof value.commercial==="string"?value.commercial:"",payments:typeof value.payments==="string"?value.payments:"",route:value.route,terms:value.terms,overdue:value.overdue,sort:value.sort};
    }
  } catch { /* Invalid preferences do not limit the portfolio. */ }
  return allSellerFilters;
}

function SellerCustomerFilters({ open,onClose,draft,onChange,onApply,options,restricted,paymentBands }: {
  restricted:boolean;paymentBands:[number,string,string][];
  open:boolean; onClose:()=>void; draft:SellerFilters; onChange:(draft:SellerFilters)=>void; onApply:()=>void;
  options?:FilterOptions;
}) {
  const t=usePortalText();
  const mobile=useIsMobile();
  const prefix=useId();
  const noFilter="__all";
  const fields=[
    ...restricted?[]:[{key:"location" as const,label:t("Locación","Location"),values:options?.location},{key:"seller" as const,label:t("Vendedor","Sales rep"),values:options?.seller}],
    {key:"route" as const,label:t("Ruta","Route"),values:options?.route},
    {key:"terms" as const,label:t("Términos de pago","Payment terms"),values:options?.terms},
  ];
  const sortOptions=[
    ...restricted?[]:[{key:"location" as const,label:t("Locación","Location")},{key:"salesrep" as const,label:t("Vendedor","Sales rep")}],
    {key:"name", label:t("Cliente","Customer")},{key:"route",label:t("Ruta","Route")},
    {key:"phone",label:t("Teléfono","Phone")},{key:"terms",label:t("Términos de pago","Payment terms")},
    {key:"age",label:t("Factura más atrasada","Most overdue invoice")},
    {key:"overdue",label:t("Saldo vencido","Overdue balance")},
  ] as const;
  const title=t("Filtros de clientes","Customer filters");
  const description=restricted?t("Acota los resultados de tu cartera.","Filter results within your portfolio."):t("Filtra el catálogo de clientes.","Filter the customer catalog.");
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
      {(["commercial","payments"] as const).map(key=><Field key={key}>
        <FieldLabel htmlFor={prefix+key}>{key==="commercial"?"EVA Commercial":t("Pagos","Payments")}</FieldLabel>
        <Select value={draft[key]||noFilter} onValueChange={v=>onChange({...draft,[key]:v===noFilter?"":v})}>
          <SelectTrigger id={prefix+key} className="w-full border-border"><SelectValue/></SelectTrigger>
          <SelectContent className="z-[70]">
            <SelectItem value={noFilter}>{t("Todas las categorías","All ratings")}</SelectItem>
            {(key==="commercial"?commercialBands:paymentBands).map(([min,label,code])=><SelectItem key={code} value={key==="commercial"?String(min):code}>{label}</SelectItem>)}
            <SelectItem value="none">{t("Sin evaluación","Not evaluated")}</SelectItem>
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
      <Button type="button" variant="outline" className="min-h-10 border-border" onClick={()=>onChange({...allSellerFilters,clearSearch:true})}>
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

function Meter({score,color,label,payment=false}:{score:number|null;color?:string;label:string;payment?:boolean}){
  const t=usePortalText();
  const GaugeIcon=payment?CircleGauge:Gauge;
  const description=label+" · "+(score??t("Sin evidencia suficiente","Insufficient evidence"));
  return <Popover>
    <PopoverTrigger asChild><button type="button" className={listStyle.meter} aria-label={description} title={description} style={{color}}>
      <GaugeIcon aria-hidden="true" size={17} strokeWidth={2.4}/>{score??"—"}
    </button></PopoverTrigger>
    <PopoverContent className="w-auto max-w-60 px-3 py-2 text-xs">{description}</PopoverContent>
  </Popover>;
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
    { label: t("Última modificación del cliente", "Customer last modified"), icon: null, value: fieldValue(customer, "Last Modified").replace("T"," ") },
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
