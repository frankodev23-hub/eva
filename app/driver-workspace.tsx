"use client";

import layout from "./route-view.module.css";
import {List, CircleCheck,Clock,Play,Map as MapIcon,Navigation} from "lucide-react";
import { OpsLoader } from "./ops-loader";
import { usePortalText } from "./account-menu";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { supabase, message } from "./client";
import { submitEvent } from "./retry-event";
import { groupSellerStops } from "./seller-delivery-stops";
import { ExtraReceiptForm, ExtraReceiptRouteSummary } from "./driver-extra-receipts";
import { CalendarDays, Camera, ChevronDown, ChevronLeft, ChevronRight, Eye, LoaderCircle, MapPin, MessageCircle, MessageSquare, PackageCheck, Paperclip, Phone, RefreshCw, Route, Truck, X } from "lucide-react";
import { enUS, es } from "react-day-picker/locale";
import { DatePicker, DateTimePicker } from "./ui/date-picker";
import { FinancialStatusBadge } from "./financial-status-badge";
import { DeliveryStatus, useDeliveryStatusLabel } from "./delivery-status";
import { ActionTooltip } from "./ui/action-tooltip";
import { Button } from "./ui/shadcn/button";
import { CustomerDialog, customerName, type Customer } from "./customer-catalog";
import { exactDocumentMoney, findExactDocuments, type ExactDocument } from "./exact-documents";
import { creditAvailability, operationalCreditTotal, type CreditSnapshotDocument } from "./credit-availability";
import { SharedModal } from "./shared-modal";
import { Textarea } from "./ui/shadcn/textarea";
import { Avatar, AvatarFallback } from "./ui/shadcn/avatar";
import { Badge } from "./ui/shadcn/badge";
import { Calendar } from "./ui/shadcn/calendar";
import { Card, CardContent } from "./ui/shadcn/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/shadcn/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/shadcn/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "./ui/shadcn/sheet";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "./ui/shadcn/alert-dialog";
import { Field, FieldLabel } from "./ui/shadcn/field";
import { Input } from "./ui/shadcn/input";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/shadcn/popover";
import { Progress } from "./ui/shadcn/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { Separator } from "./ui/shadcn/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/shadcn/tabs";
import { useIsMobile } from "./ui/shadcn/use-mobile";
import { showOperationNotice } from "./operation-feedback";
import { Icon } from "./eva-icon";
import { WorkbenchChart } from "./workbench-chart";
import { useRouteCatalog } from "./route-catalog";
import { paymentStateLabel, ReviewBadge, RouteComments } from "./route-review";
import routeStyles from "./driver-route.module.css";
import styles from "./sales-visit-board.module.css";

type Stop = {
  sheet_id: string; row_key: string; route: string; customer: string; invoice: string;
  outcome: string | null; payment: string | null; amount: number | null; notes: string | null;
  returned: boolean | null; complaint: boolean | null;
};
const outcomes = { delivered: "Entregada", partial: "Entrega parcial", failed: "No entregada" };
const activityLabels: Record<string, string> = {
  en_route: "En camino", rescheduled: "Reprogramada", promise: "Promesa de pago",
  issue: "Incidencia", return: "Devolución", arrival: "Llegada al cliente", message: "Mensaje al vendedor",
  rejected: "Entrega rechazada", finished: "Actividad finalizada",
  delivery: "Resultado registrado", delivery_corrected: "Entrega corregida",
};
type Activity = { sheet_id: string; row_key: string; kind: string; recorded_at: string };
type RouteNotice = { id: number; day: string; route: string; stops: number; event: string; read_at: string | null; created_at?: string };
const payments = { pending: "Pendiente", unpaid: "No pagó", cash: "Efectivo", check: "Cheque", transfer: "Transferencia", invoice: "Factura", other: "Otro" };
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const today = () => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "America/New_York" }).format(new Date());

function localDate(day: string) { return new Date(day + "T12:00:00"); }
function dateKey(date: Date) {
  return [String(date.getFullYear()).padStart(4, "0"), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function driverStatusTone(state: string) {
  switch (state) {
    case "delivered":
    case "available": return "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200";
    case "pending": return "border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-200";
    case "partial": return "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200";
    case "issue":
    case "failed":
    case "expired": return "border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200";
    default: return "border-border bg-muted text-muted-foreground";
  }
}

const driverCloseStyle = "[&>[data-slot$='-close']]:size-9! [&>[data-slot$='-close']]:min-h-0! [&>[data-slot$='-close']]:border-0! [&>[data-slot$='-close']]:bg-transparent! [&>[data-slot$='-close']]:p-0! [&>[data-slot$='-close']]:shadow-none!";
const driverControls = "[&_[data-variant=default]]:border-0 [&_[data-variant=ghost]]:border-0 [&_[data-variant=ghost]]:bg-transparent [&_[data-variant=ghost]:hover]:bg-accent [&_[data-variant=ghost]]:text-foreground [&_[data-variant=outline]]:border-border [&_a[data-slot=button]]:text-foreground [&_a[data-slot=button]]:no-underline";

function DriverPanel({ title, description, badge, onClose, children }: {
  title: string; description?: ReactNode; badge?: ReactNode; onClose: () => void; children: ReactNode;
}) {
  const t = usePortalText();
  const mobile = useIsMobile();
  const [opener] = useState(() => typeof document === "undefined" ? null : document.activeElement);
  const closeLabel = t("Cerrar","Close");
  const onOpenChange = (open: boolean) => { if (!open) onClose(); };
  const restoreFocus = (event: Event) => {
    if (opener instanceof HTMLElement && opener.isConnected) { event.preventDefault(); opener.focus(); }
  };
  return mobile ? <Sheet open onOpenChange={onOpenChange}>
    <SheetContent side="bottom" closeLabel={closeLabel} onCloseAutoFocus={restoreFocus} className={`max-h-[calc(100dvh-env(safe-area-inset-top)-.5rem)] gap-0 overflow-hidden rounded-t-xl ${driverCloseStyle} ${driverControls}`}>
      <SheetHeader className="shrink-0 border-b border-border py-3 pr-14 text-left">
        <div className="flex min-w-0 items-center justify-between gap-2"><SheetTitle className="m-0 break-words text-base">{title}</SheetTitle>{badge}</div>
        <SheetDescription className={description ? "m-0 break-words" : "sr-only"}>{description || title}</SheetDescription>
      </SheetHeader>
      {children}
    </SheetContent>
  </Sheet> : <Dialog open onOpenChange={onOpenChange}>
    <DialogContent closeLabel={closeLabel} onCloseAutoFocus={restoreFocus} className={`flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl ${driverCloseStyle} ${driverControls}`}>
      <DialogHeader className="shrink-0 border-b border-border px-4 py-3 pr-14">
        <div className="flex min-w-0 items-center justify-between gap-2"><DialogTitle className="break-words text-base">{title}</DialogTitle>{badge}</div>
          <DialogDescription className={description ? "m-0 break-words" : "sr-only"}>{description || title}</DialogDescription>
      </DialogHeader>
      {children}
    </DialogContent>
  </Dialog>;
}

function DriverStopGroup({ label, defaultOpen = false, children }: { label: string; defaultOpen?: boolean; children: ReactNode }) {
  return <Collapsible defaultOpen={defaultOpen} className="rounded-lg border border-border bg-card">
    <CollapsibleTrigger asChild>
      <Button variant="ghost" className="group h-auto min-h-11 w-full justify-between gap-2 whitespace-normal text-left">
        <span className="min-w-0 break-words">{label}</span>
        <ChevronDown className="motion-safe:transition-transform group-data-[state=open]:rotate-180" />
      </Button>
    </CollapsibleTrigger>
    <CollapsibleContent className="grid min-w-0 gap-2 px-2 pb-2 lg:grid-cols-2">{children}</CollapsibleContent>
  </Collapsible>;
}

type RouteStop = Pick<Stop, "sheet_id" | "row_key" | "route" | "customer" | "invoice"> & {
  customer_id: string | null; fields: Customer["fields"] | null;
};

function shiftDay(day: string, offset: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function monthStart(day: string, offset = 0) {
  const date = new Date(day.slice(0, 7) + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 10);
}

function weekStart(day: string) {
  const date = new Date(day + "T00:00:00Z");
  return shiftDay(day, -((date.getUTCDay() + 6) % 7));
}

export function DriverWorkspace({ companyId, account,inbox:noticesOpen=false,closeInbox }: { inbox?:boolean;closeInbox?:()=>void;companyId: string; account: string | null }) {
  const t = usePortalText();
  const [day, setDay] = useState(today);
  const [link, setLink] = useState<string | null>();
  const [result, setResult] = useState<{ day: string; stops: RouteStop[]; error?: string }>();
  const [customer, setCustomer] = useState<RouteStop>();
  const [editing, setEditing] = useState<RouteStop>();
  const [cancelled, setCancelled] = useState<RouteNotice>();
  const [activity, setActivity] = useState<{ day: string; rows: Activity[]; error?: string }>();
  const [routeDates, setRouteDates] = useState<{ first: string; days: string[]; error?: string }>();
  const [revision, setRevision] = useState(0);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => monthStart(day));
  const [notices, setNotices] = useState<RouteNotice[]>([]);
  const [noticeError, setNoticeError] = useState(false);
  const [noticePage,setNoticePage]=useState(0);
  const [noticeTotal,setNoticeTotal]=useState(0);
  const currentDay = today();
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("day");
    if (requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) && requested.slice(0,4) >= "0002" &&
      Number.isFinite(Date.parse(requested)) && new Date(requested + "T00:00:00Z").toISOString().slice(0,10) === requested) setDay(requested);
  }, []);
  const future = day > currentDay;
  const shownMonth = calendarOpen ? calendarMonth : monthStart(day);
  const first = weekStart(shownMonth);
  const last = shiftDay(weekStart(shiftDay(monthStart(shownMonth, 1), -1)), 6);
  const locale = t("es", "en");
  const dayLabel = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "UTC" });
  const current = result?.day === day ? result : undefined;
  const visibleDates = routeDates?.first === first ? routeDates : undefined;
  const previousRoute = visibleDates?.days.find((date) => date < day);
  const recorded = useDeliveries(companyId, day, null, revision, false, !future);
  const deliveries = new Map(recorded?.rows.map((row) => [JSON.stringify([row.sheet_id,row.row_key]),row]));
  const routes = new Map<string, RouteStop[]>();
  const latestActivity = new Map<string, Activity>();
  const operationalStatus = new Map<string, string>();
  for (const event of activity?.day === day ? activity.rows : []) {
    const key = JSON.stringify([event.sheet_id, event.row_key]);
    if (!latestActivity.has(key)) latestActivity.set(key, event);
    if (!operationalStatus.has(key) && ["en_route", "rescheduled", "delivery"].includes(event.kind)) {
      operationalStatus.set(key, event.kind);
    }
  }
  for (const stop of current?.stops ?? []) {
    const rows = routes.get(stop.sheet_id) ?? [];
    rows.push(stop);
    routes.set(stop.sheet_id, rows);
  }
  const workspace=useRef<HTMLElement>(null);
  const [selectedSheet,selectSheet]=useState("");
  const [confirmed,setConfirmed]=useState<string[]>([]);
  const [starting,setStarting]=useState(false);
  const [startError,setStartError]=useState("");
  async function startRoute(sheet:string,row:string){
    setStarting(true);setStartError("");
    try{
      const {error}=await submitEvent(supabase!,"eva_route_start",{c:companyId,d:day,s:sheet,r:row});
      if(error)throw error;
      setConfirmed(old=>[...old,JSON.stringify([day,sheet])]);
      setRevision(value=>value+1);
      showOperationNotice(t("Ruta iniciada","Route started"));
    }catch{setStartError(t("No se pudo confirmar el inicio. Actualiza la ruta.","Could not confirm start. Refresh the route."))}
    finally{setStarting(false)}
  }
  const [routeFilter,setRouteFilter]=useState<"all"|"done"|"pending">("all");
  useEffect(()=>{setRouteFilter("all");selectSheet("")},[day]);
  const totalStops = current?.stops.length ?? 0;
  const deliveredCount = current?.stops.filter(({sheet_id,row_key}) =>
    deliveries.get(JSON.stringify([sheet_id,row_key]))?.outcome === "delivered").length ?? 0;
  useEffect(() => {
    function refresh() {
      if (!document.hidden) setRevision((value) => value + 1);
    }
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    if(!noticesOpen){setNoticePage(0);return}
    void supabase!.rpc("eva_driver_inbox", { c: companyId,page_number:noticePage }).abortSignal(controller.signal).then(({data,error}) => {
      if (controller.signal.aborted) return;
      setNoticeError(Boolean(error));
      setNotices(error?[]:data?.rows??[]);setNoticeTotal(error?0:data?.total??0);
    });
    return () => controller.abort();
  }, [companyId, revision,noticesOpen,noticePage]);

  useEffect(() => {
    if (future) return;
    const controller = new AbortController();
    void supabase!.rpc("eva_driver_activity", { c: companyId, d: day })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (!controller.signal.aborted) setActivity({ day, rows: data ?? [], error: error?.message });
      });
    return () => controller.abort();
  }, [companyId, day, revision, future]);

  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("driver_route_day", { target_company: companyId, target_day: day })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (!controller.signal.aborted) setResult({ day, stops: (data ?? []) as RouteStop[], error: error?.message });
      });
    return () => controller.abort();
  }, [companyId, day, revision]);

  useEffect(() => {
    const controller = new AbortController();
    void supabase!.from("driver_route_assignments").select("route_label").eq("company_id",companyId)
      .abortSignal(controller.signal).maybeSingle().then(({data,error}) => {
        if (!controller.signal.aborted && !error) setLink(data?.route_label ?? null);
      });
    return () => controller.abort();
  },[companyId,revision]);

  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("driver_route_dates", { target_company: companyId, first_day: first, last_day: last })
      .abortSignal(controller.signal).then(({data,error}) => {
        if (!controller.signal.aborted) setRouteDates({ first, days: (data ?? []).map(({route_day}: {route_day: string}) => route_day), error: error?.message });
      });
    return () => controller.abort();
  }, [companyId, first, last, revision]);

  function changeDay(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.slice(0, 4) < "0002") return;
    setEditing(undefined); setCustomer(undefined); setDay(value);
  }

  const [mapSheet,setMapSheet]=useState("");
  const addressOf=(stop:RouteStop)=>String(stop.fields?.["Shipping Address"]??"").trim()||String(stop.fields?.["Billing Address"]??"").trim();
  function itinerary(sheet:string,stops:RouteStop[]){
    const links:ReactNode[]=[];
    for(let i=0;i<stops.length;){
      const first=i;
      if(!addressOf(stops[i])){i++;continue}
      const addresses:string[]=[];
      while(i<stops.length&&addresses.length<4&&addressOf(stops[i])){
        const value=addressOf(stops[i]);
        if(addresses.length&&encodeURIComponent([...addresses,value].join("|")).length>1750)break;
        addresses.push(value);i++;
      }
      const url=navigationUrl(addresses.pop()!)+(addresses.length?"&waypoints="+encodeURIComponent(addresses.join("|")):"");
      links.push(<Button key={first} asChild variant="outline"><a target="_blank" rel="noreferrer" href={url}><MapIcon/>Mapa · {first+1}{i>first+1?"–"+i:""}</a></Button>);
    }
    const all=stops.map(addressOf);
    const full=all.length>4&&all.length<=10&&all.every(Boolean)?navigationUrl(all.at(-1)!)+"&waypoints="+encodeURIComponent(all.slice(0,-1).join("|")):"";
    return <DeliveryDialog title="Mapa de la ruta" onClose={()=>setMapSheet("")}>
      <div className="grid min-w-0 gap-2 p-3 text-sm">
        <b>{stops[0]?.route||"Mi ruta"} · {day}</b>
        {full&&full.length<2000&&<Button asChild><a href={full} target="_blank" rel="noreferrer"><MapIcon/>Ruta completa en Google Maps</a></Button>}
        <span>Abre los tramos en orden desde tu ubicación.</span>
        <div className="flex flex-wrap gap-2">{links}</div>
        {stops.map((stop,i)=>{
          const key=JSON.stringify([sheet,stop.row_key]);
          const outcome=deliveries.get(key)?.outcome;
          const status=outcome?outcomes[outcome as keyof typeof outcomes]:!recorded||recorded.error?"Sin confirmar":operationalStatus.get(key)==="en_route"?"En camino":"Pendiente";
          return <div key={key} className="grid gap-1 border-t py-2 [overflow-wrap:anywhere]">
            <strong>{i+1}. {stop.customer}</strong>
            <span>{status}{active?.id===sheet&&active.stop===stop?" · Próxima parada":""}</span>
            {addressOf(stop)?<a className={layout.address} href={navigationUrl(addressOf(stop))} target="_blank" rel="noreferrer"><MapPin/>{addressOf(stop)}</a>:"Dirección sin registrar"}
          </div>
        })}
      </div>
    </DeliveryDialog>;
  }
  const candidates=!future&&recorded&&!recorded.error?[...routes].flatMap(([id,stops])=>{
    const stop=stops.find(item=>!deliveries.get(JSON.stringify([id,item.row_key]))?.outcome);
    if(!stop)return [];
    const started=confirmed.includes(JSON.stringify([day,id]))||
      (activity?.day===day&&activity.rows.some(e=>e.sheet_id===id&&e.kind==="en_route"));
    return [{id,stop,started}];
  }):[];
  const active=candidates.find(x=>x.id===selectedSheet)??candidates.find(x=>x.started)??candidates[0];
  const mapId=active?.id??[...routes.keys()][0];
  const canShowStart=day===currentDay&&activity?.day===day&&!activity.error&&!!active;
  useEffect(()=>{
    const element=workspace.current;
    if(!element||!canShowStart)return;
    function position(){
      const bounds=element!.getBoundingClientRect();
      element!.style.setProperty("--route-left",bounds.left+"px");
      element!.style.setProperty("--route-width",bounds.width+"px");
    }
    position();
    const observer=new ResizeObserver(position);
    observer.observe(element);
    window.addEventListener("resize",position);
    return ()=>{observer.disconnect();window.removeEventListener("resize",position)};
  },[canShowStart]);
  function receipt(sheet:string){
    return <ExtraReceiptRouteSummary key={day+":"+sheet} companyId={companyId} day={day} sheet={sheet} revision={revision}
          methods={payments}/>;
  }
  return <section ref={workspace} data-docked={canShowStart} className={`${layout.route} min-w-0 space-y-4 ${driverControls}`}>
    {mapSheet&&routes.has(mapSheet)&&itinerary(mapSheet,routes.get(mapSheet)!)}
    <div className={layout.head}>
      <h2 className="m-0 flex items-center gap-2 whitespace-nowrap text-lg font-semibold"><Truck className="size-5" />{t("Mi ruta", "My route")}</h2>
      <div className="flex items-center gap-1">
        <ActionTooltip label={t("Día anterior", "Previous day")}><Button variant="ghost" size="icon" aria-label={t("Día anterior", "Previous day")} onClick={() => changeDay(shiftDay(day,-1))}><ChevronLeft /></Button></ActionTooltip>
        <Popover open={calendarOpen} onOpenChange={(open) => { if (open) setCalendarMonth(monthStart(day)); setCalendarOpen(open); }}>
          <PopoverTrigger asChild><Button className={layout.date} variant="outline" size="sm" aria-label={t("Elegir fecha de ruta", "Choose route date")}>
            <CalendarDays /><span className="hidden sm:inline">{t("Ruta del","Route for")}</span>{new Intl.DateTimeFormat(locale,{day:"numeric",month:"short",timeZone:"UTC"}).format(new Date(day + "T00:00:00Z"))}
          </Button></PopoverTrigger>
          <PopoverContent align="end" className={`w-auto max-w-[calc(100vw-1rem)] p-0 ${driverControls}`}>
            <Calendar mode="single" locale={locale === "es" ? es : enUS} weekStartsOn={1} month={localDate(calendarMonth)}
              selected={localDate(day)} onMonthChange={(date) => setCalendarMonth(monthStart(dateKey(date)))}
              onSelect={(date) => { if (date) { changeDay(dateKey(date)); setCalendarOpen(false); } }}
              modifiers={{ route: visibleDates?.days.map(localDate) ?? [] }}
              modifiersClassNames={{ route: "underline decoration-2 underline-offset-4" }} />
            {!!visibleDates?.days.length && <p className="m-0 px-3 pb-2 text-xs text-muted-foreground">{t("Días subrayados con ruta asignada.", "Underlined dates have an assigned route.")}</p>}
            <Separator />
            <div className="flex flex-wrap items-center justify-center gap-1 p-2">
              {([-1,0,1] as const).map((offset) => <Button key={offset} variant="ghost" size="sm" onClick={() => {
                changeDay(shiftDay(currentDay,offset)); setCalendarOpen(false);
              }}>{[t("Ayer","Yesterday"),t("Hoy","Today"),t("Mañana","Tomorrow")][offset+1]}</Button>)}
              <ActionTooltip label={t("Actualizar rutas","Refresh routes")}><Button variant="ghost" size="icon" aria-label={t("Actualizar rutas","Refresh routes")} onClick={() => setRevision((value) => value + 1)}><RefreshCw /></Button></ActionTooltip>
            </div>
            <div className="flex justify-between gap-1 px-2 pb-2">
              {([-7,7] as const).map((offset) => <Button key={offset} variant="outline" size="sm" onClick={() => {
                changeDay(shiftDay(day,offset)); setCalendarOpen(false);
              }}>{offset < 0 ? t("Semana anterior","Previous week") : t("Semana siguiente","Next week")}</Button>)}
            </div>
            {visibleDates?.error && <p role="status" className="px-3 pb-2 text-sm text-muted-foreground">{t("No se pudieron marcar los días con rutas.", "Route dates could not be marked.")}</p>}
          </PopoverContent>
        </Popover>
        <ActionTooltip label={t("Día siguiente", "Next day")}><Button variant="ghost" size="icon" aria-label={t("Día siguiente", "Next day")} onClick={() => changeDay(shiftDay(day,1))}><ChevronRight /></Button></ActionTooltip>
      </div>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="sm" disabled={!mapId} aria-label="Ver mapa" onClick={()=>setMapSheet(mapId)}><MapIcon/><span className={layout.mapText}>Ver mapa</span></Button>
      </div>
    </div>
    {noticesOpen && <DriverPanel title={t("Avisos de rutas", "Route notices")} onClose={() => closeInbox?.()}>
      <div className="min-h-0 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-sm">
      {noticeError && <p role="status">{t("No se pudieron cargar los avisos.", "Route notices could not be loaded.")}</p>}
      {!noticeError && !notices.length && <p>{t("No hay avisos de ruta.", "No route notices.")}</p>}
      <ul className="m-0 grid list-none gap-2 p-0">{notices.map((notice) => <li key={notice.id}>
        <Button variant="outline" type="button" className="flex h-auto w-full flex-wrap justify-start gap-2 whitespace-normal text-left"
          data-unread={!notice.read_at} onClick={async () => {
        if (notice.event === "cancelled" || notice.event === "reassigned") setCancelled(notice);
        else changeDay(notice.day);
        closeInbox?.();
        if (notice.read_at) return;
        const { error } = await supabase!.rpc("eva_read_route_notice", { c: companyId, notice_id: notice.id });
        if (error) setNoticeError(true);
        else {window.dispatchEvent(new Event("eva-route-notice-change"));setNotices((previous) => previous.map((item) => item.id === notice.id ? { ...item, read_at: new Date().toISOString() } : item));}
      }}>
        <Route /><span>{notice.event === "assigned" ? t("Asignada", "Assigned") : notice.event === "cancelled" ? t("Cancelada", "Cancelled")
          : notice.event === "reassigned" ? t("Reasignada", "Reassigned") : t("Actualizada", "Updated")} · {notice.route}</span>
        <small>{dayLabel.format(new Date(notice.day + "T00:00:00Z"))}
          {!["cancelled","reassigned"].includes(notice.event) && <> · {notice.stops} {t("paradas", "stops")}</>}</small>
      </Button></li>)}</ul>
      {noticeTotal>40&&<div className="flex justify-between"><Button disabled={!noticePage} onClick={()=>setNoticePage(n=>n-1)}>Anterior</Button><Button disabled={(noticePage+1)*40>=noticeTotal} onClick={()=>setNoticePage(n=>n+1)}>Siguiente</Button></div>}
      </div>
    </DriverPanel>}
    {cancelled && <DriverPanel title={cancelled.event === "cancelled" ? t("Ruta cancelada", "Route cancelled") : t("Ruta reasignada", "Route reassigned")}
      onClose={() => setCancelled(undefined)}>
      <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-sm">
      <p>{dayLabel.format(new Date(cancelled.day + "T00:00:00Z"))}</p>
      {cancelled.created_at && <p className="muted">{new Date(cancelled.created_at).toLocaleString(locale,{timeZone:"America/New_York"})}</p>}
      </div>
    </DriverPanel>}
    {future && <p role="status">{t("Ruta futura. Podrás registrar actividad desde la fecha de la ruta.", "Future route. Activity opens on the route date.")}</p>}
    {!current ? <OpsLoader variant="table">Cargando ruta…</OpsLoader> : current.error ? <p role="alert">{current.error}</p>
      : !routes.size && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-4 text-sm">
        <Route className="size-4" /> <span>{link === null ? "Conductor sin vincular en Equipo." : "Sin rutas para este día."}</span>
        {previousRoute && <Button variant="outline" size="sm" onClick={() => changeDay(previousRoute)}>{t("Ver ruta anterior","View previous route")}</Button>}
      </div>}
    {!future && totalStops > 0 && recorded && !recorded.error && <div className={layout.progress}>
      <Truck aria-hidden="true"/>
      <div className="min-w-0 flex-1">
        <span>{t("Entregadas","Delivered")}</span>
        <div className="flex items-center gap-2">
          <strong>{deliveredCount} / {totalStops}</strong>
          <Progress className="min-w-0 flex-1" aria-label={t("Progreso de entregas","Delivery progress")} value={100*deliveredCount/totalStops}/>
          <b>{Math.round(100*deliveredCount/totalStops)}%</b>
        </div>
      </div>
      {routes.size===1&&receipt([...routes.keys()][0])}
    </div>}
    {!future && totalStops>0 && recorded && !recorded.error && <div role="group" aria-label={t("Filtrar paradas","Filter stops")} className={layout.tabs}>
      {(["all","done","pending"] as const).map((key,i)=><Button key={key} size="sm"
        className="h-auto min-h-11 min-w-0 flex-col gap-0 whitespace-normal px-1 text-xs"
        variant={routeFilter===key?"default":"outline"} aria-pressed={routeFilter===key} onClick={()=>setRouteFilter(key)}>
        {[<List key="all"/>,<CircleCheck key="done"/>,<Clock key="open"/>][i]}<span>{[t("Hoja de ruta","Route sheet"),t("Entregadas","Delivered"),t("Pendientes","Pending")][i]}
        {" "}({[totalStops,deliveredCount,totalStops-deliveredCount][i]})</span>
      </Button>)}
    </div>}
    {!future&&recorded&&!recorded.error&&totalStops>0&&((routeFilter==="done"&&!deliveredCount)||(routeFilter==="pending"&&deliveredCount===totalStops))&&<p role="status">{t("Sin paradas para este filtro","No stops for this filter")}</p>}
    {startError&&<p role="alert">{startError}</p>}
    {activity?.day === day && activity.error && <p role="alert">No se pudo consultar la actividad de la ruta.</p>}
    {[...routes].map(([sheet, stops]) => {
      const nextStop = active?.id===sheet?stops.indexOf(active.stop):-1;
      const cards = stops.map((stop,index) => {
            const entry = stop.customer_id && stop.fields ? { internal_id: stop.customer_id, fields: stop.fields } : null;
            const name = entry ? customerName(entry) : stop.customer;
            const rawAddress = addressOf(stop);
            const address = rawAddress.toLowerCase().startsWith(name.toLowerCase()) ?
              rawAddress.slice(name.length).replace(/^[,\s]+/,"") : rawAddress;
            const stopKey = JSON.stringify([sheet,stop.row_key]);
            const delivery = deliveries.get(stopKey);
            const event = latestActivity.get(stopKey);
            const operation = operationalStatus.get(stopKey);
            const state = delivery?.outcome ?? (event?.kind === "issue" ? "issue" : operation ?? "pending");
            const status = outcomes[delivery?.outcome as keyof typeof outcomes] ??
              (state === "issue" ? t("Incidencia", "Incident") : ["rescheduled","en_route"].includes(state) ? activityLabels[state] : t("Pendiente", "Pending"));
            const next = index === nextStop;
            return <Card key={stop.row_key} data-next={next} className={layout.card} data-processed={Boolean(delivery?.outcome)}>
              <CardContent className={layout.stop}>
                <span className={layout.number}>{index+1}</span>
                <div className={layout.info}>
                  <h4><Button variant="ghost" type="button" className={layout.client} onClick={()=>setCustomer(stop)}>{name}</Button></h4>
                  {next&&<Badge className="border-transparent bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"><Navigation/>{t("Próxima parada","Next stop")}</Badge>}
                  <p>{stop.invoice}</p>
                  {rawAddress?<a className={layout.address} href={navigationUrl(rawAddress)} target="_blank" rel="noreferrer"><MapPin/>{address||rawAddress}</a>:<p>Dirección sin registrar</p>}
                </div>
                <div className={layout.status} data-state={state}><DeliveryStatus state={state} label={status} expanded/></div>
                <div className={layout.actions} role="group" aria-label={t("Acciones de parada","Stop actions")}>
                    <ActionTooltip label={delivery?.outcome?t("Editar entrega","Edit delivery"):t("Entrega","Delivery")}><Button variant="default" size="sm" className="min-h-11" data-register disabled={future}
                      aria-label={(delivery?.outcome ? t("Editar entrega de", "Edit delivery for") : t("Registrar entrega de", "Record delivery for")) + " " + name} onClick={() => setEditing(stop)}><PackageCheck />{delivery?.outcome?t("Editar","Edit"):t("Entregar","Deliver")}</Button></ActionTooltip>
                </div>
                {event && <p className="m-0 text-xs text-muted-foreground">{activityLabels[event.kind] ?? event.kind} · {new Date(event.recorded_at).toLocaleString(locale)}</p>}
              </CardContent>
            </Card>;
          });
      const groups: { indexes: number[]; key: string; completed: boolean }[] = [];
      stops.forEach((stop,index) => {
        const complete = deliveries.get(JSON.stringify([sheet,stop.row_key]))?.outcome === "delivered";
        const address = stop.fields?.["Shipping Address"] ?? stop.fields?.["Billing Address"];
        const groupKey = stop.customer_id && address ? JSON.stringify([stop.customer_id,address]) : stop.row_key;
        const prior = groups.at(-1);
        if (prior?.key === groupKey && prior.completed === complete) prior.indexes.push(index);
        else groups.push({ indexes: [index], key: groupKey, completed: complete });
      });
      function renderStops(complete: boolean) {
        return groups.filter((group) => group.completed === complete).map(({indexes}) => indexes.length === 1 ? cards[indexes[0]]
          : <DriverStopGroup key={JSON.stringify([stops[indexes[0]].row_key,indexes.includes(nextStop)])} defaultOpen={indexes.includes(nextStop)}
            label={`${stops[indexes[0]].customer} · ${indexes.length} ${t("documentos","documents")}`}>
            {indexes.map((index) => cards[index])}
          </DriverStopGroup>);
      }
      const completed = renderStops(true);
      const pending = renderStops(false);
      const filter=future||!recorded||recorded.error?"all":routeFilter;
      if((filter==="done"&&!completed.length)||(filter==="pending"&&!pending.length))return null;
      return <section key={sheet} className="min-w-0 space-y-2">
        <h3 className={routes.size===1?"sr-only":"m-0 flex items-center gap-2 text-sm font-semibold"}><Route className="size-4" />{stops[0].route || t("Hoja de ruta", "Route sheet")} <Badge variant="secondary">{stops.length}</Badge>
          {routes.size>1&&<Button variant="outline" size="sm" onClick={()=>setMapSheet(sheet)}><MapPin/>Ver mapa</Button>}
        </h3>
        {routes.size>1&&!future&&recorded&&!recorded.error&&receipt(sheet)}
        {filter!=="done"&&<div className="grid min-w-0 gap-3">{pending}</div>}
        {filter==="done"&&<div className="grid min-w-0 gap-3">{completed}</div>}
        {filter==="all"&&completed.length > 0 && <DriverStopGroup label={`${t("Entregas completadas","Completed deliveries")} · ${groups.filter((group) => group.completed).reduce((count, group) => count + group.indexes.length,0)}`}>
          {completed}
        </DriverStopGroup>}
      </section>;
    })}
    {canShowStart&&active&&<div className={layout.dock}>
      {candidates.length>1&&<select aria-label={t("Ruta para iniciar","Route to start")} value={active.id} disabled={starting} onChange={e=>selectSheet(e.target.value)}>
        {candidates.map(({id,stop},i)=><option key={id} value={id}>{i+1} · {stop.route||stop.customer}</option>)}
      </select>}
      <Button className="min-h-12 w-full text-base" disabled={starting||active.started}
        onClick={()=>void startRoute(active.id,active.stop.row_key)}>
        <Play/>{active.started?t("Ruta iniciada","Route started"):starting?t("Iniciando…","Starting…"):t("Iniciar ruta","Start route")}
      </Button>
    </div>}
    {!future && editing && <DeliveryEditor key={JSON.stringify([day,editing.sheet_id,editing.row_key])} companyId={companyId} day={day} stop={editing}
      onClose={() => setEditing(undefined)} onExtraSaved={() => setRevision(value=>value+1)} onSave={() => { setEditing(undefined); setRevision((value) => value + 1); }} />}
    {customer && <DriverStopCard companyId={companyId} day={day} stop={customer} defaultNANP={account === "5616726"} onClose={() => setCustomer(undefined)} />}
  </section>;

}

type Delivery = Stop & { receipt_name: string | null; delivery_day: string };

function useDeliveries(companyId: string, day: string, sheet: string | null, revision = 0, logistics = false, enabled = true) {
  const [result, setResult] = useState<{ day: string; sheet: string | null; rows: Delivery[]; error?: string }>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const request = logistics ? supabase!.rpc("eva_logistics_stops", { c: companyId, d: day, s: sheet })
      : supabase!.rpc("eva_delivery_detail", { target_company: companyId, target_day: day, target_sheet: sheet });
    void request
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (!controller.signal.aborted) setResult({ day, sheet, rows: data ?? [], error: error?.message });
      });
    return () => controller.abort();
  }, [companyId, day, sheet, revision, logistics, enabled]);
  return enabled && result?.day === day && result.sheet === sheet ? result : undefined;
}

function DeliveryDialog({ title, onClose, busy = false, children, compact = false }: {
  title: string; onClose: () => void; busy?: boolean; children: ReactNode; compact?: boolean;
}) {
  return <SharedModal title={title} onClose={onClose} busy={busy} guard className={compact ? "" : "sm:max-w-4xl"}>{children}</SharedModal>;
}

function navigationUrl(address: string) {
  return "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(address);
}

function phoneNumber(value: string, defaultNANP: boolean, internationalOnly = false) {
  const plain = value.trim().replace(/\s*(?:ext\.?|x|#)\s*\d+$/i, "");
  if (!/^(?:\+|00)?[\d\s().-]+$/.test(plain)) return null;
  const digits = plain.replace(/\D/g, "");
  if (plain.startsWith("+") && /^[1-9]\d{7,14}$/.test(digits)) return "+" + digits;
  if (plain.startsWith("00") && /^00[1-9]\d{7,14}$/.test(digits)) return "+" + digits.slice(2);
  if (defaultNANP && /^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return "+1" + digits;
  if (defaultNANP && /^1[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return "+" + digits;
  return !internationalOnly && /^\d{7,15}$/.test(digits) && !plain.startsWith("+") && !plain.startsWith("00") ? digits : null;
}

type StopCard = {
  customer: string; address: string | null; phone: string | null; terms: string | null; discount: number | null;
  business_hours: string | null; delivery_hours: string | null; account_balance: number | null; overdue_balance?: number | null; account_balance_at: string | null;
  seller: string | null; seller_phone: string | null; seller_alternate_phone: string | null;
  route_net: number | null;
  territory?: string | null; location?: string | null; customer_comment?: string | null;
  notes?: { id: string; body: string; origin: string; created_at: string }[];
  financial?: { kind: "invoices" | "credits"; documents: (CreditSnapshotDocument & { id?: string; number: string; memo?: string })[] }[];
  documents: { number: string; type: string; date: string | null; original: number | null; available: number | null; status: string | null; memo?: string | null }[];
};

function DriverStopCard({ companyId, day, stop, defaultNANP, onClose }: {
  companyId: string; day: string; stop: RouteStop; defaultNANP: boolean; onClose: () => void;
}) {
  const t = usePortalText();
  const [result, setResult] = useState<{ data: StopCard | null }>();
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("eva_driver_stop_card", { c: companyId, d: day, s: stop.sheet_id, r: stop.row_key })
      .abortSignal(controller.signal).then(({data,error}) => {
        if (!controller.signal.aborted) setResult({data:error ? null : data});
      });
    return () => controller.abort();
  }, [companyId,day,stop]);
  const card = result?.data;
  const cod = /^COD$/.test(card?.terms?.toUpperCase().replace(/[^A-Z0-9]/g,"") ?? "");
  const storePhone = card?.phone ? phoneNumber(card.phone, defaultNANP) : null;
  const value = (amount: number | null | undefined) => amount == null ? "—" : money.format(amount);
  const title = card?.customer || stop.customer || t("Ficha del cliente","Customer card");
  const [document, setDocument] = useState<string>();
  const availableCredits = operationalCreditTotal(card?.financial?.find(({kind}) => kind === "credits")?.documents);
  const routeInvoices = new Map(card?.documents?.filter(({type}) => type !== "CREDIT").map((doc) => [doc.number,doc]));
  const invoices = card?.financial?.find(({kind}) => kind === "invoices")?.documents.map((invoice) => {
    const routeDocument = routeInvoices.get(invoice.number);
    return { ...invoice, date: invoice.date || routeDocument?.date, status: invoice.status || routeDocument?.status,
      memo: invoice.memo || routeDocument?.memo };
  });
  const credits = card?.financial?.find(({kind}) => kind === "credits")?.documents;
  const selectedInvoice = invoices?.find(({number}) => number === document);
  const relatedInvoice = document ? routeInvoices.get(document) : undefined;
  const metrics = [
    { label: t("Balance general","Account balance"), amount: card?.account_balance, tone: "text-emerald-800 dark:text-emerald-300" },
    { label: t("Facturas abiertas","Open invoices"), amount: invoices && Math.abs(invoices.reduce((total, doc) => total + doc.cents, 0))/100, tone: "text-blue-800 dark:text-blue-300" },
    { label: t("Créditos disponibles","Available credits"), amount: availableCredits == null ? null : availableCredits / 100, tone: "text-pink-800 dark:text-pink-300" },
  ];
  const creditLabels = {
    available: t("Disponible","Available"), expired: t("No disponible — Vencido","Unavailable — Expired"),
    applied: t("No disponible — Aplicado","Unavailable — Applied"), excluded: t("No disponible — Anulado o excluido","Unavailable — Voided or excluded"),
    unknown: t("Disponibilidad sin confirmar","Availability unconfirmed"),
  };
  const contacts = [...new Set([card?.seller_phone, card?.seller_alternate_phone])].filter((phone): phone is string => Boolean(phone));

  return <DriverPanel title={title} badge={card?.terms ? <Badge variant="outline" data-tone={cod?"success":undefined} className="shrink-0 whitespace-nowrap">{cod?"C.O.D.":card.terms}</Badge> : undefined} onClose={onClose}>
    {!card ? <div className="p-4 text-sm">
      {!result ? <p role="status">{t("Consultando parada…","Loading stop…")}</p> : <p role="alert">{t("Parada no disponible.","Stop unavailable.")}</p>}
    </div> : <Tabs defaultValue="summary" className="min-h-0 gap-0 overflow-hidden">
      <div className="shrink-0 px-3 py-2 sm:px-4">
        <TabsList variant="line" className="grid h-11 w-full grid-cols-4">
          <TabsTrigger value="summary" className="px-0 text-xs">{t("Resumen","Summary")}</TabsTrigger>
          <TabsTrigger value="credits" className="px-0 text-xs">{t("Créditos","Credits")}</TabsTrigger>
          <TabsTrigger value="data" className="px-0 text-xs">{t("Datos","Details")}</TabsTrigger>
          <TabsTrigger value="comments" className="px-0 text-xs">{t("Comentarios","Comments")}</TabsTrigger>
        </TabsList>
      </div>
      <Separator />
      <TabsContent value="summary" className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-4">
        <div className="grid grid-cols-2 gap-2">
          {metrics.map(({label,amount,tone},index) => <Card key={label} className={`gap-1 border-border px-3 py-2 shadow-none ${index === 0 ? "col-span-2" : ""}`}>
            <span className="text-xs text-muted-foreground">{label}</span>
            <strong className={`break-words text-base tabular-nums ${tone}`}>{value(amount)}</strong>
            {index === 0 && card.overdue_balance != null && card.overdue_balance !== card.account_balance && <span className="text-xs text-muted-foreground">
              {t("Vencido","Overdue")} · {value(card.overdue_balance)}
            </span>}
          </Card>)}
        </div>
        <section className="space-y-2" aria-label={t("Facturas abiertas","Open invoices")}>
          <h3 className="m-0 text-sm font-semibold">{t("Facturas abiertas","Open invoices")}</h3>
          {invoices?.length ? <ul className="m-0 list-none divide-y divide-border rounded-lg border border-border p-0">
            {invoices.map((doc) => <li key={doc.id || doc.number} className="flex min-w-0 items-start gap-2 px-3 py-2">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5 text-sm"><strong>{doc.number}</strong>
                  <Badge variant="outline" className={driverStatusTone("pending")}>{doc.status || t("Abierta","Open")}</Badge></div>
                <p className="m-0 break-words text-xs text-muted-foreground">{[doc.date, doc.memo].filter(Boolean).join(" · ")}</p>
              </div>
              <span className="self-center text-sm font-medium tabular-nums">{value(Math.abs(doc.cents)/100)}</span>
              <ActionTooltip label={t("Ver factura","View invoice")}><Button variant="ghost" size="icon" aria-label={t("Ver factura","View invoice") + " " + doc.number} onClick={() => setDocument(doc.number)}><Eye /></Button></ActionTooltip>
            </li>)}
          </ul> : <p className="text-sm text-muted-foreground">{invoices ? t("Sin facturas abiertas.","No open invoices.") : t("Sin cobertura confirmada.","Coverage unavailable.")}</p>}
        </section>
        <section className="space-y-2">
          <h3 className="m-0 text-sm font-semibold">{t("Información comercial","Commercial information")}</h3>
          <dl className="grid gap-2 text-sm">
            <DriverData label={t("Descuento autorizado","Authorized discount")}>{card.discount == null ? "—" : card.discount + " %"}</DriverData>
            <DriverData label={t("Teléfono de la tienda","Store phone")}>{storePhone ? <Button asChild variant="link" className="h-auto p-0"><a href={"tel:"+storePhone}><Phone />{card.phone}</a></Button> : card.phone || "—"}</DriverData>
            <DriverData label={t("Horario de atención","Business hours")}>{card.business_hours || "—"}</DriverData>
            <DriverData label={t("Horario de entrega","Delivery hours")}>{card.delivery_hours || "—"}</DriverData>
          </dl>
        </section>
        <Card className="gap-2 border-border px-3 py-3 shadow-none">
          <div className="flex items-center gap-2">
            <Avatar><AvatarFallback>{card.seller?.split(/\s+/).slice(0,2).map(part => part[0]).join("").toUpperCase() || "—"}</AvatarFallback></Avatar>
            <div className="min-w-0"><h3 className="m-0 text-xs text-muted-foreground">{t("Contacto del vendedor","Sales contact")}</h3><strong className="break-words text-sm">{card.seller || "—"}</strong></div>
          </div>
          {contacts.map((phone) => {
            const international = phoneNumber(phone,defaultNANP,true);
            const dial = international ?? phoneNumber(phone,defaultNANP);
            return <div className="flex flex-wrap items-center gap-2 text-sm" key={phone}>
              <span>{phone}</span>
              {dial && <div className="ml-auto flex shrink-0 items-center gap-1.5">
                <Button variant="outline" size="sm" asChild><a href={"tel:"+dial}><Phone />{t("Llamar","Call")}</a></Button>
                {international && <Button variant="outline" size="sm" asChild><a href={"https://wa.me/"+international.slice(1)} target="_blank" rel="noreferrer"><MessageCircle />WhatsApp</a></Button>}
              </div>}
            </div>;
          })}
          {!contacts.length && <p className="m-0 text-xs text-muted-foreground">{t("Sin teléfono comercial registrado.","No sales phone on file.")}</p>}
        </Card>
        <Separator />
        <p className="m-0 flex flex-wrap justify-between gap-2 text-sm font-semibold"><span>{t("Importe neto de la hoja","Net route-sheet amount")}</span><span className="tabular-nums">{value(card.route_net)}</span></p>
      </TabsContent>
      <TabsContent value="credits" className="min-h-0 space-y-3 overflow-y-auto p-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-4">
        <h3 className="m-0 text-sm font-semibold">{t("Créditos abiertos contables","Accounting open credits")} · {value(credits && Math.abs(credits.reduce((sum,doc) => sum+doc.cents,0))/100)}</h3>
        {credits?.length ? <ul className="m-0 list-none divide-y divide-border rounded-lg border border-border p-0">
          {credits.map((doc) => {
            const availability = creditAvailability({...doc, balance:doc.cents});
            return <li key={doc.id || doc.number} className="space-y-1 px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><strong>{doc.number}</strong><span className="tabular-nums">{value(Math.abs(doc.cents)/100)}</span></div>
              <Badge variant="outline" className={driverStatusTone(availability.state)}>{creditLabels[availability.state]}</Badge>
              <p className="m-0 break-words text-xs text-muted-foreground">{[doc.date, doc.status, doc.memo].filter(Boolean).join(" · ")}</p>
            </li>;
          })}
        </ul> : <p className="text-sm text-muted-foreground">{credits ? t("Sin créditos abiertos.","No open credits.") : t("Sin cobertura confirmada.","Coverage unavailable.")}</p>}
      </TabsContent>
      <TabsContent value="data" className="min-h-0 space-y-3 overflow-y-auto p-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-4">
        <dl className="grid gap-2 text-sm">
          <DriverData label={t("Dirección","Address")}>{card.address || "—"}</DriverData>
          <DriverData label={t("Territorio","Territory")}>{card.territory || "—"}</DriverData>
          <DriverData label={t("Locación","Location")}>{card.location || "—"}</DriverData>
        </dl>
        {card.address && <Button asChild variant="outline" size="sm"><a href={navigationUrl(card.address)} target="_blank" rel="noreferrer"><MapPin />{t("Navegar","Navigate")}</a></Button>}
        <Separator />
        <h3 className="m-0 text-sm font-semibold">{t("Documentos de esta entrega","Delivery documents")}</h3>
        {card.documents?.length ? <ul className="m-0 list-none divide-y divide-border rounded-lg border border-border p-0">
          {card.documents.map((item,index) => <li key={item.number+index} className="space-y-1 px-3 py-2 text-sm">
            <strong>{item.number}</strong> <Badge variant="outline">{item.type === "CREDIT" ? t("Crédito","Credit") : t("Factura","Invoice")}</Badge>
            <div className="break-words text-xs text-muted-foreground">{[item.date,item.status,item.memo].filter(Boolean).join(" · ")}</div>
            <div className="flex flex-wrap gap-2 tabular-nums">
              {item.original != null && item.original !== item.available && <span>{t("Original","Original")} {value(item.original)}</span>}
              {item.available != null && <span>{t("Saldo","Balance")} {value(item.available)}</span>}
            </div>
          </li>)}
        </ul> : <p className="text-sm text-muted-foreground">{t("Sin documentos verificados.","No verified documents.")}</p>}
      </TabsContent>
      <TabsContent value="comments" className="min-h-0 space-y-3 overflow-y-auto p-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-4">
        {card.customer_comment && <Card className="gap-1 border-border px-3 py-2 shadow-none"><small className="text-muted-foreground">NetSuite</small><p className="m-0 whitespace-pre-wrap break-words text-sm">{card.customer_comment}</p></Card>}
        {card.notes?.map((note) => <Card key={note.id} className="gap-1 border-border px-3 py-2 shadow-none">
          <small className="text-muted-foreground">{note.origin === "workbook" ? t("Importación","Import") : "EVA"} · {new Date(note.created_at).toLocaleDateString(t("es-US","en-US"))}</small>
          <p className="m-0 whitespace-pre-wrap break-words text-sm">{note.body}</p>
        </Card>)}
        {!card.customer_comment && !card.notes?.length && <p className="text-sm text-muted-foreground">{t("Sin comentarios.","No comments.")}</p>}
      </TabsContent>
    </Tabs>}
    {selectedInvoice && <Dialog open onOpenChange={(open) => { if (!open) setDocument(undefined); }}>
      <DialogContent closeLabel={t("Cerrar","Close")} className={`max-h-[calc(100dvh-2rem)] overflow-y-auto ${driverCloseStyle}`}>
        <DialogHeader><DialogTitle>{selectedInvoice.number}</DialogTitle><DialogDescription>{title}</DialogDescription></DialogHeader>
        <dl className="space-y-2 text-sm">
          <DriverData label={t("Saldo pendiente","Remaining balance")}>{value(Math.abs(selectedInvoice.cents)/100)}</DriverData>
          <DriverData label={t("Fecha","Date")}>{selectedInvoice.date || relatedInvoice?.date || "—"}</DriverData>
          <DriverData label={t("Estado","Status")}>{selectedInvoice.status || relatedInvoice?.status || t("Abierta","Open")}</DriverData>
          {relatedInvoice?.original != null && relatedInvoice.original !== Math.abs(selectedInvoice.cents)/100 && <DriverData label={t("Importe original","Original amount")}>{value(relatedInvoice.original)}</DriverData>}
          {(selectedInvoice.memo || relatedInvoice?.memo) && <DriverData label={t("Memo","Memo")}>{selectedInvoice.memo || relatedInvoice?.memo}</DriverData>}
        </dl>
      </DialogContent>
    </Dialog>}
  </DriverPanel>;
}

function DriverData({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="m-0 min-w-0 break-words text-right">{children}</dd>
  </div>;
}

function DriverSelect({ id, name, value, onChange, options, placeholder, required = false }: {
  id: string; name?: string; value: string; onChange: (value: string) => void;
  options: Record<string, string>; placeholder: string; required?: boolean;
}) {
  return <Select name={name} value={value} onValueChange={onChange} required={required}>
    <SelectTrigger id={id} className="h-10 w-full"><SelectValue placeholder={placeholder} /></SelectTrigger>
    <SelectContent>{Object.entries(options).map(([value,label]) => <SelectItem value={value} key={value}>{label}</SelectItem>)}</SelectContent>
  </Select>;
}

const driverActivityOptions = Object.fromEntries(Object.entries(activityLabels)
  .filter(([key]) => !["delivery","delivery_corrected","en_route"].includes(key)));

function DriverEventForm({ companyId, day, stop, onSave, pending, onPending, onDirty }: {
  companyId: string; day: string; stop: RouteStop; onSave: () => void; pending: boolean;
  onPending: (pending: boolean) => void; onDirty: (dirty: boolean) => void;
}) {
  const [action, setAction] = useState("");
  const [notes, setNotes] = useState("");
  const [due, setDue] = useState("");
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const needsDue = action === "promise" || action === "rescheduled";
  useEffect(() => { onDirty(Boolean(action || notes || due)); }, [action, notes, due, onDirty]);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!action || pending || inFlight.current) return;
    inFlight.current = true;
    onPending(true);
    setError("");
    try {
      const { error } = await submitEvent(supabase!, "eva_driver_event", {
        c: companyId, d: day, s: stop.sheet_id, r: stop.row_key, action, notes,
        due: needsDue ? new Date(due).toISOString() : null,
      });
      if (error) throw new Error(error.message);
      showOperationNotice(action === "message" ? "Mensaje enviado." : "Actividad registrada.");
      onSave();
    } catch (failure) {
      setError(message(failure));
    } finally {
      inFlight.current = false;
      onPending(false);
    }
  }
  return <form id="driver-event-form" className="grid gap-3" onSubmit={save}>
    <Field><FieldLabel htmlFor="driver-event-type">Actividad</FieldLabel>
      <DriverSelect id="driver-event-type" required value={action} onChange={setAction} options={driverActivityOptions} placeholder="Seleccionar actividad" />
    </Field>
    {needsDue && <Field><FieldLabel>Fecha y hora local del dispositivo</FieldLabel>
      <DateTimePicker label="Fecha y hora local del dispositivo" required value={due} onChange={setDue} />
    </Field>}
    <Field><FieldLabel htmlFor="driver-event-notes">{action === "message" ? "Mensaje" : "Observaciones"}</FieldLabel>
      <Textarea id="driver-event-notes" className="min-h-16 resize-y" value={notes} maxLength={2000} required={["issue","return","message","rejected"].includes(action)} onChange={(event) => setNotes(event.target.value)} />
    </Field>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </form>;
}

type DispatchData = {
  routes: { id: string; label: string | null; driver_id: string | null; vehicle?: string | null; stops: number;
    recorded: number; delivered: number; partial: number; failed: number }[];
  drivers: { user_id: string; label: string }[];
};

export function DispatchRoutes({ companyId, selectedDay, onAssigned }: {
  companyId: string; selectedDay?: string; onAssigned?: () => void;
}) {
  const [localDay, setDay] = useState(today);
  const day = selectedDay ?? localDay;
  const [result, setResult] = useState<{ day: string; data: DispatchData | null; error?: string }>();
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const t = usePortalText();
  const { entries } = useRouteCatalog(companyId);
  const unlocatedVehicles = entries.filter(({kind, territory}) => kind === "vehicle" && !territory?.trim());
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("eva_dispatch_candidates", { c: companyId, d: day })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (!controller.signal.aborted) setResult({ day, data, error: error?.message });
      });
    return () => controller.abort();
  }, [companyId, day, revision]);
  async function assign(event: FormEvent<HTMLFormElement>, sheet: string) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const updatingVehicle = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("name") === "saveVehicle";
    const driver = fields.get("driver");
    const vehicle = fields.get("vehicle");
    if (busy || (updatingVehicle ? !vehicle : !driver)) return;
    setBusy(true);
    setStatus("");
    setFailure("");
    try {
      const { error } = updatingVehicle
        ? await supabase!.rpc("eva_dispatch_set_unlocated_vehicle", { c: companyId, d: day, s: sheet, vehicle })
        : await submitEvent(supabase!, "eva_dispatch_assign", { c: companyId, d: day, s: sheet, driver });
      if (error) throw new Error(error.message);
      setStatus("Asignación registrada.");
      if (updatingVehicle) setStatus(t("Vehículo guardado.", "Vehicle saved."));
      setRevision((value) => value + 1);
      onAssigned?.();
    } catch (error) {
      setFailure(message(error));
    } finally {
      setBusy(false);
    }
  }
  const current = result?.day === day ? result : undefined;
  return <section className="card" aria-label="Despachos">
    <h2><Icon name="truck" /> Despachos</h2>
    {!selectedDay && <DatePicker label="Fecha de ruta" value={day} disabled={busy} onChange={(value)=>{
      if (value) setDay(value);
      setStatus("");setFailure("");
    }} />}
    <button type="button" className="secondary" disabled={busy} onClick={() => setRevision((value) => value + 1)}>Actualizar progreso</button>
    {!current ? <OpsLoader variant="table">Cargando rutas…</OpsLoader> : current.error ? <p role="alert">{current.error}</p> :
      !current.data ? <p role="status">Sin permiso para publicar rutas.</p> :
        !current.data.routes.length && <p role="status">No hay hojas de ruta autorizadas para esta fecha.</p>}
    <div className={routeStyles.dispatchGrid}>
    {!!current?.data?.routes.length&&<div aria-hidden="true" className={routeStyles.dispatchHead}>{["Ruta","Documentos","Progreso","Entregadas","Parciales","No entregadas","Conductor asignado","Acción"].map(l=><span key={l}>{l}</span>)}</div>}
    {current?.data?.routes.map((route) => <form key={`${day}:${route.id}:${route.driver_id}:${route.vehicle}`}
      className={routeStyles.dispatchRow} onSubmit={(event) => void assign(event, route.id)}>
      <strong>{route.label || route.id}</strong>
      <span data-caption="Documentos">{route.stops}</span>
      <span data-caption="Progreso"><progress aria-label="Progreso" max={Math.max(1,route.stops)} value={route.recorded}/>{route.recorded}/{route.stops}</span>
      <span data-caption="Entregadas">{route.delivered}</span>
      <span data-caption="Parciales">{route.partial}</span>
      <span data-caption="No entregadas">{route.failed}</span>
      <select name="driver" aria-label="Conductor" required defaultValue={route.driver_id ?? ""} disabled={busy}>
        <option value="">Seleccionar conductor</option>
        {current.data?.drivers.map((driver) => <option key={driver.user_id} value={driver.user_id}>{driver.label}</option>)}
      </select>
      <button type="submit" disabled={busy || !route.stops || !current.data?.drivers.length}>
        {route.driver_id ? "Reasignar ruta" : "Publicar ruta"}
      </button>
      {unlocatedVehicles.length > 0 && <>
        <select name="vehicle" aria-label={t("Vehículo sin locación", "Vehicle without location")}
          defaultValue={unlocatedVehicles.some(({label}) => label === route.vehicle) ? route.vehicle ?? "" : ""} disabled={busy}>
          <option value="">{route.vehicle || t("Seleccionar vehículo", "Select vehicle")}</option>
          {unlocatedVehicles.map(({label, display_name}) => <option key={label} value={label}>{display_name}</option>)}
        </select>
        <button type="submit" name="saveVehicle" formNoValidate className="secondary" disabled={busy}>
          {t("Guardar vehículo", "Save vehicle")}
        </button>
      </>}
    </form>)}
    </div>
    {status && <p role="status">{status}</p>}
    {failure && <p role="alert">{failure}</p>}
  </section>;
}

async function deliveryEvidence(file: File): Promise<{ blob: Blob; name: string }> {
  const limit = 1_048_576;
  if (["application/pdf", "image/jpeg", "image/png"].includes(file.type) && file.size <= limit) return { blob: file, name: file.name };
  if (!file.type.startsWith("image/") || file.size > 25 * limit) throw new Error("Adjunta un PDF de hasta 1 MB o una fotografía de hasta 25 MB.");
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const ratio = Math.min(1, 1600 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * ratio));
    canvas.height = Math.max(1, Math.round(image.height * ratio));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("No se pudo preparar la fotografía.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [.8, .65, .5, .35]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob && blob.size <= limit) return { blob, name: "foto-entrega.jpg" };
    }
    throw new Error("No se pudo reducir la fotografía a 1 MB.");
  } finally { image.close(); }
}

function DeliveryEditor({ companyId, day, stop, onClose, onSave, onExtraSaved }: {
  companyId: string; day: string; stop: RouteStop; onClose: () => void; onSave: () => void; onExtraSaved: () => void;
}) {
  const result = useDeliveries(companyId, day, stop.sheet_id);
  const existing = result?.rows.find(({ row_key }) => row_key === stop.row_key);
  const [paymentChoice, choosePayment] = useState<string>();
  const [paymentStatusChoice,setPaymentStatus]=useState<string>();
  const [checkChoice,setCheck]=useState<string>();
  const [promiseChoice,setPromise]=useState<string>();
  const [failureChoice,setFailureReason]=useState<string>();
  const [metadata,setMetadata]=useState<{version?:string;payment_state?:string;check_number?:string;promise_due?:string;failure_reason?:string;reference?:string;review_state?:string}|null>();
  const [outcomeChoice, setOutcome] = useState<string>();
  const [notesChoice, setNotes] = useState<string>();
  const [amountChoice, setAmount] = useState<string>();
  const [reason, setReason] = useState("");
  const [attachment, setAttachment] = useState<File>();
  const [preview, setPreview] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState("delivery");
  const [activityDirty, setActivityDirty] = useState(false);
  const [extraDirty,setExtraDirty]=useState(false);
  const [confirming, setConfirming] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const saving = useRef(false);
  const initialPayment = existing?.payment ?? "unpaid";
  const initialAmount = existing?.amount == null ? "" : String(existing.amount);
  const initialOutcome = existing?.outcome ?? "";
  const initialNotes = existing?.notes ?? "";
  const payment = paymentChoice ?? initialPayment;
  const initialStatus=metadata?.payment_state??(["pending","unpaid"].includes(initialPayment)?initialPayment:"paid");
  const paymentStatus=paymentStatusChoice??initialStatus;
  const paid=metadata?["paid","part_paid"].includes(paymentStatus):!["pending","unpaid"].includes(payment);
  const method=metadata&&!paid?paymentStatus:payment;
  const missingMethod=paid&&(!method||["pending","unpaid"].includes(method));
  const checkNumber=checkChoice??metadata?.check_number??"";
  const promise=promiseChoice??metadata?.promise_due??"";
  const failureReason=failureChoice??metadata?.failure_reason??(existing?.outcome==="failed"?initialNotes:"");
  const outcome = outcomeChoice ?? initialOutcome;
  const notes = notesChoice ?? initialNotes;
  const amount = amountChoice ?? initialAmount;
  const correction = Boolean(existing?.outcome);
  const [editState,setEditState]=useState<{updated_at?:string;reference?:string|null;editable:boolean;legacy?:boolean}>();
  const [referenceChoice,setReference]=useState<string>();
  useEffect(()=>{
    const controller=new AbortController();
    void supabase!.rpc("eva_route_driver_metadata",{c:companyId,d:day,s:stop.sheet_id,r:stop.row_key})
      .abortSignal(controller.signal).then(({data,error})=>{
        if(controller.signal.aborted)return;
        if(error?.code==="PGRST202"){setMetadata(null);return;}
        if(error||!data||typeof data!=="object"||Array.isArray(data)){
          setError(error?.message??"No se pudo verificar la parada asignada.");
          return;
        }
        setMetadata(data);
      });
    return ()=>controller.abort();
  },[companyId,day,stop.sheet_id,stop.row_key]);
  useEffect(()=>{
    if(!correction)return;
    const controller=new AbortController();
    void supabase!.rpc("eva_delivery_edit_state",{c:companyId,d:day,s:stop.sheet_id,r:stop.row_key})
      .abortSignal(controller.signal).then(({data,error})=>{
        if(controller.signal.aborted)return;
        if(error?.code==="PGRST202")setEditState({editable:false,legacy:true});
        else setEditState(!error&&data?data:{editable:false});
      });
    return ()=>controller.abort();
  },[companyId,day,stop.sheet_id,stop.row_key,correction]);
  const reference=referenceChoice??metadata?.reference??editState?.reference??"";
  const fullEdit=Boolean(editState?.editable&&editState.updated_at);
  const requiresCollections=correction&&Boolean(editState?.legacy)&&(paid||Number(existing?.amount??0)>0);
  const editBlocked=correction&&Boolean(editState)&&!fullEdit&&!editState?.legacy;
  const deliveryEnabled=Boolean(result&&!result.error&&metadata!==undefined&&!requiresCollections&&!editBlocked&&(!correction||editState));
  const dirty=activityDirty||extraDirty||outcome!==initialOutcome||notes!==initialNotes||payment!==initialPayment
    ||(paid&&amount!==initialAmount)||reference!==(metadata?.reference??editState?.reference??"")||
    Boolean(reason||attachment||paymentStatusChoice||checkChoice||promiseChoice||failureChoice);
  const methodOptions = { cash: payments.cash, check: payments.check, transfer: payments.transfer, invoice: payments.invoice, other: payments.other };

  useEffect(() => {
    if (!attachment?.type.startsWith("image/")) { setPreview(undefined); return; }
    const url = URL.createObjectURL(attachment);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [attachment]);

  function requestClose() {
    if (!busy && !saving.current) {
      if (dirty) setConfirming(true);
      else onClose();
    }
  }
  function selectFile(input: HTMLInputElement) {
    const selected = input.files?.[0];
    if (selected) setAttachment(selected);
    input.value = "";
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || busy || !deliveryEnabled || !outcome || ((!correction||fullEdit) && missingMethod)) return;
    saving.current = true;
    setError(""); setBusy(true);
    try {
      const evidence = attachment ? await deliveryEvidence(attachment) : undefined;
      let content: string | null = null;
      if (evidence) {
        const bytes = new Uint8Array(await evidence.blob.arrayBuffer());
        let binary = "";
        for (let start = 0; start < bytes.length; start += 8192) binary += String.fromCharCode(...bytes.subarray(start,start+8192));
        content = btoa(binary);
      }
      if(metadata){
        const {error}=await submitEvent(supabase!,"eva_save_route_driver_report",{
          c:companyId,d:day,s:stop.sheet_id,r:stop.row_key,expected:metadata.version??null,patch:{
            outcome,payment:method,amount:paid?amount:null,payment_state:paymentStatus,
            failure_reason:outcome==="failed"?failureReason:null,check_number:paid&&method==="check"?checkNumber:null,
            promise_due:paymentStatus==="paid"?null:promise||null,reference,notes,reason,attachment:content,
            attachment_type:evidence?.blob.type??null,attachment_name:evidence?.name??null,
          },
        });
        if(error)throw new Error(error.message);
        showOperationNotice(correction?"Entrega actualizada.":"Entrega guardada.");
        onSave();return;
      }
      if (correction&&!fullEdit) {
        const {error} = await submitEvent(supabase!, "eva_correct_delivery", {
          c: companyId, d: day, s: stop.sheet_id, r: stop.row_key, new_outcome: outcome,
          new_notes: notes, reason,
        });
        if (error) throw new Error(error.message);
        showOperationNotice("Corrección guardada.");
        onSave();
        return;
      }
      if(fullEdit){
        const {error}=await submitEvent(supabase!,"eva_edit_driver_delivery",{
          c:companyId,d:day,s:stop.sheet_id,r:stop.row_key,expected:editState?.updated_at,
          patch:{outcome,payment,amount:paid?Number(amount):null,notes,reason,reference,attachment:content,
            attachment_type:evidence?.blob.type??null,attachment_name:evidence?.name??null},
        });
        if(error)throw new Error(error.message);
        showOperationNotice("Entrega actualizada.");
        onSave();
        return;
      }
      const { data, error } = await submitEvent(supabase!, "eva_record_driver_delivery_once", {
        target_company: companyId, target_day: day, target_sheet: stop.sheet_id, target_row: stop.row_key,
        outcome, payment, amount: paid ? Number(amount) : null,
        notes, notify_seller: true, notify_collections: true,
        attachment: content, attachment_type: evidence?.blob.type ?? null, attachment_name: evidence?.name ?? null,
      });
      if (error) throw new Error(error.message);
      showOperationNotice(data ? `Entrega guardada. Aviso enviado a ${data} destinatario(s).` : "Entrega guardada. Sin destinatarios disponibles para el aviso.");
      onSave();
    } catch (failure) { setError(message(failure)); }
    finally { saving.current = false; setBusy(false); }
  }
  return <>
    <DriverPanel title={correction ? "Editar entrega" : "Registrar entrega"} description={[stop.customer,stop.invoice].filter(Boolean).join(" · ")} onClose={requestClose}>
      <Tabs value={mode} onValueChange={setMode} className="min-h-0 gap-0 overflow-hidden">
        <div className="shrink-0 px-3 py-2 sm:px-4"><TabsList className="grid h-11 w-full grid-cols-2">
          <TabsTrigger value="delivery" disabled={busy}><Truck/>Entrega y pago</TabsTrigger>
          <TabsTrigger value="comments" disabled={busy}><MessageSquare/>Comentarios</TabsTrigger>
        </TabsList></div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2 sm:px-4">
          <TabsContent value="delivery" forceMount className="data-[state=inactive]:hidden">
            {!result ? <OpsLoader variant="table">Cargando entrega…</OpsLoader> : result.error ? <p role="alert" className="text-sm text-destructive">{result.error}</p> :
            correction&&!editState ? <OpsLoader variant="table">Cargando opciones de edición…</OpsLoader> :
            editBlocked ? <p role="status">La entrega ya no está disponible para editar desde esta ruta y fecha.</p> :
            requiresCollections ? <p role="status" className="text-sm">Esta entrega tiene un cobro. Solicita a Cobranzas una corrección autorizada.</p> :
            <form id="driver-delivery-form" className="grid gap-3" onSubmit={save}>
              <Field><FieldLabel htmlFor="driver-outcome">Estado de entrega</FieldLabel>
                <DriverSelect id="driver-outcome" required value={outcome} onChange={setOutcome}
                  options={initialOutcome==="partial"?outcomes:{delivered:outcomes.delivered,failed:outcomes.failed}} placeholder="Seleccionar estado" />
              </Field>
              {metadata?.review_state&&<ReviewBadge state={metadata.review_state}/>}
              {correction && <Field><FieldLabel htmlFor="driver-correction-reason">Motivo de la corrección</FieldLabel>
                <Textarea id="driver-correction-reason" required minLength={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
              </Field>}
              {(!correction||fullEdit) && <>
                <Field><FieldLabel htmlFor="driver-payment-status">Estado del pago</FieldLabel>
                  <DriverSelect id="driver-payment-status" value={metadata?paymentStatus:paid?"paid":payment}
                    onChange={next=>metadata?setPaymentStatus(next):choosePayment(next==="paid"?"":next)}
                    options={metadata?{pending:"Pendiente de registrar",paid:"Pagado",part_paid:"Pago parcial",unpaid:"Sin pago"}:
                      {pending:payments.pending,unpaid:payments.unpaid,paid:"Cobro recibido"}} placeholder="Seleccionar estado" />
                </Field>
                {paid && <div className="grid gap-3 sm:grid-cols-2">
                  <Field><FieldLabel htmlFor="driver-payment-method">Método de pago</FieldLabel>
                    <DriverSelect id="driver-payment-method" required value={payment} onChange={choosePayment} options={methodOptions} placeholder="Seleccionar método" />
                  </Field>
                  <Field><FieldLabel htmlFor="driver-amount">Monto pagado</FieldLabel>
                    <Input id="driver-amount" type="number" inputMode="decimal" min=".01" max="9999999999.99" step=".01" value={amount}
                      onChange={(event) => setAmount(event.target.value)} required />
                  </Field>
                </div>}
                {(fullEdit||metadata&&paid) && <Field><FieldLabel htmlFor="driver-payment-reference">Referencia</FieldLabel>
                  <Input id="driver-payment-reference" required={!!metadata&&paid&&method==="transfer"} value={reference} maxLength={200} onChange={event=>setReference(event.target.value)}/>
                </Field>}
                {metadata&&paid&&method==="check"&&<Field><FieldLabel htmlFor="driver-check-number">Número de cheque</FieldLabel>
                  <Input required id="driver-check-number" maxLength={100} value={checkNumber} onChange={event=>setCheck(event.target.value)}/></Field>}
                {metadata&&paymentStatus!=="paid"&&<DatePicker label="Promesa de pago" value={promise} min={day} clearable onChange={setPromise}/>}
                <Field>
                  <span className="text-sm font-medium">Comprobante</span>
                  <div className="flex flex-wrap gap-2">
                    <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(event) => selectFile(event.currentTarget)} />
                    <input ref={file} type="file" accept="image/*,application/pdf" hidden onChange={(event) => selectFile(event.currentTarget)} />
                    <Button variant="outline" type="button" onClick={() => camera.current?.click()}><Camera />Tomar foto</Button>
                    <Button variant="outline" type="button" onClick={() => file.current?.click()}><Paperclip />Adjuntar archivo</Button>
                  </div>
                  {attachment && <Card className="gap-2 border-border px-3 py-2 shadow-none">
                    {preview && <img src={preview} alt="Vista previa del comprobante" className="max-h-32 max-w-full self-start rounded-md object-contain" />}
                    <div className="flex min-w-0 items-center gap-2"><span className="min-w-0 flex-1 break-all text-sm">{attachment.name}</span>
                      <ActionTooltip label="Quitar adjunto"><Button variant="ghost" size="icon" type="button" aria-label="Quitar adjunto" onClick={() => setAttachment(undefined)}><X /></Button></ActionTooltip>
                    </div>
                  </Card>}
                </Field>
              </>}
              {existing?.receipt_name && <p className="m-0 break-all text-xs text-muted-foreground">Adjunto actual: {existing.receipt_name}</p>}
              {outcome==="failed"&&<Field><FieldLabel htmlFor="driver-failure-reason">Motivo de no entrega</FieldLabel>
                <Textarea id="driver-failure-reason" className="min-h-16 resize-y" required minLength={3} maxLength={metadata?500:2000}
                  value={metadata?failureReason:notes} onChange={event=>metadata?setFailureReason(event.target.value):setNotes(event.target.value)}/>
              </Field>}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </form>}
            {day===today()&&result&&!result.error&&<ExtraReceiptForm companyId={companyId} day={day} sheet={stop.sheet_id} row={stop.row_key}
              methods={methodOptions} prepareEvidence={deliveryEvidence} onSaved={onExtraSaved} onDirty={setExtraDirty}/>}
          </TabsContent>
          <TabsContent value="comments" forceMount className="data-[state=inactive]:hidden">
            {correction?<><p className="m-0 whitespace-pre-wrap break-words text-xs text-muted-foreground">{initialNotes}</p>
              <RouteComments companyId={companyId} day={day} sheet={stop.sheet_id} row={stop.row_key} canAdd={day===today()} dirty={setActivityDirty}/>
            </>:<Field><FieldLabel htmlFor="driver-delivery-notes">Comentario inicial de la entrega</FieldLabel>
              <Textarea id="driver-delivery-notes" className="min-h-16 resize-y" maxLength={2000} value={notes} onChange={event=>setNotes(event.target.value)}/>
            </Field>}
          </TabsContent>
        </div>
        <footer className="flex shrink-0 justify-end gap-2 border-t border-border bg-background px-3 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))] sm:px-4">
          <Button variant="outline" type="button" disabled={busy} onClick={requestClose}>Cancelar</Button>
          {(mode==="delivery"||!correction)&&<Button type="submit" form="driver-delivery-form"
            disabled={busy || !deliveryEnabled || !outcome || missingMethod}>
            {busy && <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />}
            {busy ? "Guardando…" : correction ? "Guardar corrección" : "Guardar entrega"}
          </Button>}
        </footer>
      </Tabs>
    </DriverPanel>
    <AlertDialog open={confirming} onOpenChange={setConfirming}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Cambios sin guardar</AlertDialogTitle>
          <AlertDialogDescription>¿Cerrar el formulario y descartar los cambios?</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Seguir editando</AlertDialogCancel>
          <AlertDialogAction onClick={onClose}>Descartar</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}

export function DeliveryTable({ companyId, day, sheet = null, logistics = false }: { companyId: string; day: string; sheet?: string | null; logistics?: boolean }) {
  const [revision,refresh]=useState(0);
  const [comments,setComments]=useState<string[]>([]);
  useEffect(()=>{
    if(!sheet||!logistics)return;
    let active=true;
    const update=async()=>{
      if(document.hidden)return;
      const {data,error}=await supabase!.rpc("eva_delivery_comment_keys",{c:companyId,d:day,s:sheet});
      if(active&&!error)setComments((data??[]).map((row:{row_key:string})=>JSON.stringify([companyId,day,sheet,row.row_key])));
    };
    void update();
    const timer=setInterval(()=>{if(!document.hidden){refresh(n=>n+1);void update()}},30000);
    return ()=>{active=false;clearInterval(timer)};
  },[companyId,day,sheet,logistics]);
  const result = useDeliveries(companyId, day, sheet, revision, logistics);
  if (!result) return <OpsLoader variant="table">Cargando entregas…</OpsLoader>;
  if (result.error) return <p role="alert">{result.error}</p>;
  if (!result.rows.length) return <p>Sin entregas asignadas para esta fecha.</p>;
  const groups=new Map<string,Delivery[]>();
  for(const row of result.rows){
    const group=groups.get(row.sheet_id);
    if(group)group.push(row);
    else groups.set(row.sheet_id,[row]);
  }
  return <div className="space-y-2">{[...groups].map(([sheet,rows])=>
    <Card key={sheet} className="gap-0 py-2 shadow-none">
      <h3 className="m-0 px-3 text-sm font-semibold">{rows[0].route || "Hoja de ruta"}</h3>
      <ul className="m-0 list-none divide-y divide-border p-0">{rows.map(row=>
        <DeliverySummaryRow key={row.row_key} companyId={companyId} day={day} customer={row.customer} sheet={sheet}
          status={row.outcome??"pending"} documents={[{number:row.invoice,type:"INVOICE"}]} reports={[row]}
          driverComment={comments.includes(JSON.stringify([companyId,day,sheet,row.row_key]))} context="collections" knownAttachments={row.receipt_name?[row]:undefined} logistics={logistics}/>)}</ul>
    </Card>)}</div>;
}

export function SellerDeliveries({ companyId, account }: { companyId: string; account?: string | null }) {
  const t = usePortalText();
  const [day,setDay] = useState(today);
  const [result,setResult] = useState<{day:string;error?:string;rows: {
    customer:string;document:string;route:string;driver:string|null;vehicle:string|null;outcome:string|null;sheet_id?:string; driver_comment?:boolean; comment_sheet_id?:string;
    payment:string|null;amount:number|null;last_activity:string|null;event:string|null;notes:string|null;promise_due:string|null;
    next_stop:boolean;portfolio_completed:number;portfolio_stops:number;
    related_documents:{number:string;type:string}[]|null;
  }[]}>();
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      if (document.hidden) return;
      const [progress, comments] = await Promise.all([
        supabase!.rpc("eva_seller_delivery_progress",{c:companyId,d:day}).abortSignal(controller.signal),
        supabase!.rpc("eva_seller_delivery_comment_index",{c:companyId,d:day}).abortSignal(controller.signal),
      ]);
      if (controller.signal.aborted) return;
      const onSheet = new Map<string,{sheet_id:string; document:string}>();
      const byDocument = new Map<string, {sheet_id:string; document:string} | null>();
      for (const row of comments.data ?? []) {
        onSheet.set(JSON.stringify([row.sheet_id,row.document]),row);
        if (byDocument.has(row.document)) byDocument.set(row.document, null);
        else byDocument.set(row.document, row);
      }
      const rows = (progress.data ?? []) as Array<{document:string;sheet_id?:string}>;
      const occurrences = new Map<string, number>();
      for (const row of rows) occurrences.set(row.document, (occurrences.get(row.document) ?? 0) + 1);
      setResult({day,error:progress.error?.message,
        rows:(progress.data ?? []).map((row: {document:string;sheet_id?:string}) => {
          const comment = row.sheet_id ? onSheet.get(JSON.stringify([row.sheet_id,row.document])) : byDocument.get(row.document);
          return !comment || (row.sheet_id ? row.sheet_id !== comment.sheet_id : occurrences.get(row.document) !== 1)
            ? row : {...row,comment_sheet_id:comment.sheet_id,driver_comment:true};
        })});
    }
    void load();
    const timer=window.setInterval(load,30_000);
    document.addEventListener("visibilitychange",load);
    return () => {controller.abort();window.clearInterval(timer);document.removeEventListener("visibilitychange",load);};
  },[companyId,day]);
  const current=result?.day===day?result:undefined;
  const [customer, setCustomer] = useState<Customer>();
  const [customerError, setCustomerError] = useState(false);
  const groups = new Map<string, NonNullable<typeof current>["rows"]>();
  let previousGroup: { heading:string; key:string; limit:number } | undefined;
  for (const row of current?.rows ?? []) {
    const heading = JSON.stringify([row.route,row.driver,row.vehicle]);
    // The existing reader groups rows by sheet order and returns the scoped count for each sheet.
    if (!row.sheet_id && (!previousGroup || previousGroup.heading!==heading ||
      (groups.get(previousGroup.key)?.length ?? 0)>=previousGroup.limit)) {
      const limit=Number(row.portfolio_stops);
      previousGroup={heading,key:"group:"+groups.size,limit:Number.isInteger(limit) && limit>0 ? limit : Infinity};
    }
    const key = row.sheet_id ? "sheet:"+row.sheet_id : previousGroup!.key;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key,[row]);
  }
  async function openCustomer(label: string) {
    setCustomerError(false);
    const {data,error} = await supabase!.rpc("filtered_customer_catalog",{
      target_company:companyId,query_text:label,page_number:0,shared_catalog:false,
      filter_location:null,filter_route:null,filter_seller:null,filter_terms:null,
    });
    const matches = ((data ?? []) as Customer[]).filter((row) => customerName(row).trim().toLocaleLowerCase() === label.trim().toLocaleLowerCase());
    if (!error && matches.length === 1) setCustomer(matches[0]);
    else setCustomerError(true);
  }
  return <section className="eva-seller-deliveries min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="m-0 flex items-center gap-2 text-base font-semibold"><Truck className="size-4" />{t("Entregas de mis clientes","Customer deliveries")}</h2>
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="icon" className="border-0 bg-transparent text-foreground" aria-label={t("Día anterior","Previous day")} onClick={()=>setDay(shiftDay(day,-1))}><ChevronLeft /></Button>
        <DatePicker label={t("Fecha de entrega","Delivery date")} value={day} onChange={setDay} />
        <Button variant="ghost" size="icon" className="border-0 bg-transparent text-foreground" aria-label={t("Día siguiente","Next day")} onClick={()=>setDay(shiftDay(day,1))}><ChevronRight /></Button>
      </div>
    </div>
    {!current ? <p role="status" className="text-sm">{t("Consultando entregas…","Loading deliveries…")}</p> : current.error ?
      <p role="alert" className="text-sm text-destructive">{t("No se pudieron consultar las entregas.","Could not load deliveries.")}</p>
      : !current.rows.length ? <Card className="border-border p-3 text-sm text-muted-foreground shadow-none">{t("Sin entregas de tu cartera para esta fecha.","No portfolio deliveries on this date.")}</Card>
      : <div className="space-y-3">{[...groups.entries()].map(([key,rows]) => {
        const head = rows[0];
        const stops = groupSellerStops(rows);
        const completed = stops.filter((stop) => stop.every((row) => row.outcome === "delivered")).length;
        const exceptions = stops.some((stop) => stop.some((row) => row.outcome === "failed" || row.outcome === "partial" || row.event === "issue"));
        const status = completed === stops.length ? t("Completada","Completed") :
          exceptions ? t("Con incidencias","With exceptions") : completed ? t("En curso","In progress") : t("Programada","Scheduled");
        return <Card className="min-w-0 gap-0 border-border py-0 shadow-none" key={key}>
          <header className="space-y-2 px-3 py-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0"><h3 className="m-0 flex items-center gap-1.5 text-sm font-semibold"><Route className="size-4" />{head.route || t("Ruta","Route")}</h3>
                <small className="break-words text-muted-foreground">{[head.driver,head.vehicle].filter(Boolean).join(" · ")}</small></div>
              <Badge variant="outline" className={driverStatusTone(completed===stops.length?"delivered":exceptions?"issue":"scheduled")}>{status}</Badge>
            </div>
            <div className="flex items-center gap-2">
              <Progress aria-label={t("Paradas completadas de mi cartera","Completed stops in my portfolio")} value={100*completed/stops.length} />
              <span className="text-xs text-muted-foreground tabular-nums">{completed}/{stops.length} {t("paradas de mi cartera","portfolio stops")} · {rows.length} {t(rows.length===1?"factura":"facturas",rows.length===1?"invoice":"invoices")}</span>
            </div>
          </header>
          <ul className="m-0 list-none divide-y divide-border border-t border-border p-0">{stops.map((stop) => {
            const row = stop[0];
            const statuses = stop.map((item) => item.outcome);
            const outcome = statuses.every((state) => state==="delivered") ? "delivered"
              : statuses.every((state) => state==="failed") ? "failed" : statuses.some(Boolean) ? "partial" : "pending";
            const comments = stop.find((item) => item.driver_comment);
            const documents = [...new Map(stop.flatMap((item) => [
              ...(item.related_documents??[]),{number:item.document,type:"INVOICE"},
            ]).map((doc) => [JSON.stringify([doc.type,doc.number]),doc])).values()];
            return <DeliverySummaryRow key={row.document} companyId={companyId} day={day} customer={row.customer}
              driver={row.driver} vehicle={row.vehicle} status={outcome} next={stop.some((item) => item.next_stop)}
              onCustomer={()=>void openCustomer(row.customer)} sheet={row.sheet_id} documents={documents}
              reports={stop.map((item) => ({notes:item.notes,amount:item.amount,payment:item.payment,updated_at:item.last_activity,
                activity:item.event?activityLabels[item.event]:null,promise_due:item.promise_due}))} context="sales"
              driverComment={Boolean(comments)} commentSheet={comments?.comment_sheet_id}/>;
          })}
          </ul>
        </Card>;
      })}</div>}
    {customerError && <p role="alert">{t("No se pudo identificar una ficha única y autorizada para ese cliente.","Could not identify a unique authorized card for this customer.")}</p>}
    {customer && <CustomerDialog customer={customer} companyId={companyId} account={account ?? null} internalOnly showHistory
      onClose={() => setCustomer(undefined)} />}
  </section>;
}

function SellerDeliveryDocuments({companyId,documents,context="sales",initiallyOpen=false}: {companyId:string;documents:{number:string;type:string}[];context?:"sales"|"collections";initiallyOpen?:boolean}) {
  const t=usePortalText();
  const [open,setOpen]=useState(initiallyOpen);
  const [attempt,setAttempt]=useState(0);
  const [resolved,setResolved]=useState<Record<string,ExactDocument|null>>({});
  const cache=useRef<Record<string,ExactDocument|null>>({});
  const key=JSON.stringify([...new Set(documents.map(({number})=>number).filter(Boolean))]);
  useEffect(()=>{
    if(!open) return;
    const controller=new AbortController();
    void (async()=>{
      for(const number of JSON.parse(key) as string[]) {
        if(controller.signal.aborted) return;
        if(Object.hasOwn(cache.current,number)) continue;
        let match:ExactDocument|null=null;
        try {
          const rows=await findExactDocuments(companyId,number,context,controller.signal);
          if (rows.length===1) match=rows[0];
        } catch { /* The authorized lookup can be retried from the document row. */ }
        if (controller.signal.aborted) return;
        cache.current[number]=match;
        setResolved((previous)=>({...previous,[number]:match}));
      }
    })();
    return ()=>controller.abort();
  },[companyId,key,open,attempt,context]);
  const unique=[...new Map(documents.filter(({number})=>Boolean(number)).map((document)=>[document.number,document])).values()];
  if(!unique.length) return null;
  return <Collapsible open={open} onOpenChange={setOpen}>
    <CollapsibleTrigger asChild><Button type="button" variant="ghost" size="sm" className="group min-h-9 border-0 bg-transparent px-0 text-foreground">
      <Paperclip />{t("Documentos","Documents")} · {unique.length}<ChevronDown className="group-data-[state=open]:rotate-180" />
    </Button></CollapsibleTrigger>
    <CollapsibleContent>
      <ul className="m-0 list-none divide-y divide-border rounded-md border border-border p-0">
        {unique.map(({number,type})=>{
          const doc=resolved[number];
          const credit=type==="CREDIT" || /^CM/i.test(number);
          return <li key={number} className="flex min-w-0 flex-wrap items-center justify-between gap-1.5 px-2 py-1.5 text-xs">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <strong className="break-all">{number}</strong>
              <Badge variant="outline" data-tone={credit?"neutral":"info"}>{credit?t("Crédito","Credit"):t("Factura","Invoice")}</Badge>
              {doc && <FinancialStatusBadge document={doc} />}
            </div>
            {doc ? <div className="flex flex-wrap gap-x-2 gap-y-1 tabular-nums">
              {doc.amount!=null && doc.balance!=null && doc.amount===doc.balance
                ? <span>{t("Importe y saldo","Amount and balance")} {exactDocumentMoney(doc.amount,doc.currency)}</span>
                : <>
                  {doc.amount!=null && <span>{t("Importe","Amount")} {exactDocumentMoney(doc.amount,doc.currency)}</span>}
                  {doc.balance!=null && <span>{t("Saldo","Balance")} {exactDocumentMoney(doc.balance,doc.currency)}</span>}
                  {doc.amount==null && doc.balance==null && <span className="text-muted-foreground">{t("Importe y saldo no disponibles.","Amount and balance unavailable.")}</span>}
                </>}
            </div> : doc===null ? <Button type="button" variant="ghost" size="sm" className="min-h-9 border-0 bg-transparent px-1 text-foreground" aria-label={t("Reintentar consulta","Retry lookup")+" · "+number}
              onClick={()=>{delete cache.current[number];setResolved((previous)=>{const next={...previous};delete next[number];return next;});setAttempt(value=>value+1);}}>
              {t("Consultar importe y saldo","Look up amount and balance")}
            </Button> : <span role="status" className="text-muted-foreground">{t("Consultando…","Loading…")}</span>}
          </li>;
        })}
      </ul>
    </CollapsibleContent>
  </Collapsible>;
}

type RouteHistory = {
  route_day: string; sheet_id: string; sheet_name: string; driver: string; route: string | null;
  vehicle: string | null; stops: number;
};
const historyPageSize = 50;

export function DriverRouteHistory({ companyId, initialDriver = "" }: { companyId: string; initialDriver?: string }) {
  const [selected, setSelected] = useState<RouteHistory>();
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [driver, setDriver] = useState(initialDriver);
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: RouteHistory[]; error?: string }>();
  const [year, monthNumber] = month.split("-").map(Number);
  const first = month + "-01";
  const last = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
  const key = JSON.stringify([month, driver, page]);
  const current = result?.key === key ? result : undefined;
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("admin_driver_route_history", {
      target_company: companyId, first_day: first, last_day: last, driver_filter: driver, page_number: page,
    }).abortSignal(controller.signal).then(({ data, error }) => {
      if (!controller.signal.aborted) setResult({ key, rows: data ?? [], error: error?.message });
    });
    return () => controller.abort();
  }, [companyId, first, last, driver, page, key]);
  return <section id="historial-rutas-conductor" className="card">
    <h2><Icon name="route" /> Historial de rutas asignadas</h2>
    <div className={styles.toolbar}>
      <label>Mes<input type="month" value={month} onChange={(event) => {
        if (event.target.value) { setMonth(event.target.value); setPage(0); }
      }} /></label>
      <label>Conductor<input type="search" value={driver} onChange={(event) => { setDriver(event.target.value); setPage(0); }} /></label>
    </div>
    {!current ? <OpsLoader variant="table">Cargando hojas de Facturación…</OpsLoader> : current.error ? <p role="alert">{current.error}</p> :
      <div className="table-scroll"><table>
        <thead><tr><th>Fecha</th><th>Conductor</th><th>Ruta</th><th>Vehículo</th><th>Hoja</th><th>Facturas</th><th>Detalle</th></tr></thead>
        <tbody>{current.rows.slice(0, historyPageSize).map((row) => <tr key={JSON.stringify([row.route_day,row.sheet_id])}>
          <td>{row.route_day}</td><td>{row.driver}</td><td>{row.route || "—"}</td><td>{row.vehicle || "—"}</td>
          <td>{row.sheet_name}</td><td>{row.stops}</td><td><button type="button" className="secondary" onClick={() => setSelected(row)}>Ver detalle</button></td>
        </tr>)}{!current.rows.length && <tr><td colSpan={7}>Sin hojas asignadas para estos filtros.</td></tr>}</tbody>
      </table></div>}
    {(page > 0 || (current?.rows.length ?? 0) > historyPageSize) && <div className="row">
      <button type="button" className="secondary" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</button>
      <span>Página {page + 1}</span>
      <button type="button" className="secondary" disabled={(current?.rows.length ?? 0) <= historyPageSize}
        onClick={() => setPage(page + 1)}>Siguiente</button>
    </div>}
    {selected && <DeliveryDialog title={`${selected.route_day} · ${selected.driver} · ${selected.sheet_name}`} onClose={() => setSelected(undefined)}>
      <DeliveryTable companyId={companyId} day={selected.route_day} sheet={selected.sheet_id} />
    </DeliveryDialog>}
  </section>;
}

type PlannedDelivery = {
  sheet_id: string; route: string | null; driver: string | null; vehicle: string | null;
  customer_id: string; customer: string; outcome: string; documents: {number:string;type:string}[];
  reports: {payment:string|null; amount:number|null; notes:string|null; returned:boolean; complaint:boolean}[];
};

export function DeliveryResults({ companyId }: { companyId: string }) {
  const t = usePortalText();
  const [day,setDay] = useState(today);
  const [result,setResult] = useState<{key:string;rows?:PlannedDelivery[];error?:boolean}>();
  const key = companyId + ":" + day;
  const current = result?.key === key ? result : undefined;
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("eva_receivables_delivery_plan", { c: companyId, d: day })
      .abortSignal(controller.signal).then(({data,error})=>{
        if(!controller.signal.aborted) setResult({key,rows:error?undefined:data,error:Boolean(error)});
      });
    return ()=>controller.abort();
  },[companyId,day,key]);
  const sheets=new Map<string,PlannedDelivery[]>();
  for(const row of current?.rows ?? []) {
    const rows=sheets.get(row.sheet_id);
    if (rows) rows.push(row);
    else sheets.set(row.sheet_id,[row]);
  }
  return <section className="grid min-w-0 gap-3" aria-label={t("Entregas","Deliveries")}>
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <h2 className="m-0 text-base font-semibold">{t("Entregas","Deliveries")}</h2>
      <DatePicker label={t("Fecha","Date")} value={day} onChange={value=>{if(value)setDay(value);}} />
    </header>
    {!current ? <OpsLoader variant="table">{t("Cargando entregas…","Loading deliveries…")}</OpsLoader>
      : current.error ? <p role="alert">{t("No se pudieron consultar las entregas de esta fecha.","Could not load deliveries for this date.")}</p>
      : !sheets.size ? <p role="status">{t("Sin entregas autorizadas para esta fecha.","No authorized deliveries for this date.")}</p>
      : [...sheets.entries()].map(([sheet,rows])=>{
        const first=rows[0];
        const completed=rows.filter(row=>row.outcome==="delivered").length;
        const cancelled=rows.every(row=>row.outcome==="cancelled");
        const hasExceptions=rows.some(row=>["failed","issue","partial"].includes(row.outcome));
        const routeState=cancelled?"cancelled":completed===rows.length?"delivered":hasExceptions?"issue":
          rows.some(row=>row.outcome!=="pending")?"en_route":day>today()?"scheduled":"pending";
        return <Card key={sheet} className="min-w-0 gap-2 py-3 shadow-none">
          <CardContent className="grid min-w-0 gap-2 px-3">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
              <div className="min-w-0"><h3 className="m-0 break-words text-sm font-semibold">{first.route || t("Hoja de ruta","Route sheet")}</h3>
                <p className="m-0 break-words text-xs text-muted-foreground">{[first.driver,first.vehicle].filter(Boolean).join(" · ") || "—"}</p></div>
              <DeliveryStatus state={routeState}/>
            </div>
            {!cancelled && <Progress aria-label={t("Entregas completadas","Completed deliveries")} value={100*completed/rows.length} aria-valuetext={completed+" / "+rows.length}/>}
            <ul className="m-0 list-none divide-y divide-border border-t border-border p-0">{rows.map(row=>
              <DeliverySummaryRow key={row.customer_id} companyId={companyId} day={day} customer={row.customer}
                driver={row.driver} vehicle={row.vehicle} status={row.outcome==="pending"&&day>today()?"scheduled":row.outcome}
                sheet={row.sheet_id} documents={row.documents} reports={row.reports??[]} context="collections" />)}
            </ul>
          </CardContent>
        </Card>;
      })}
  </section>;
}

type DeliveryReport = {
  payment:string|null;amount:number|null;notes:string|null;returned?:boolean|null;complaint?:boolean|null;
  updated_at?:string|null; recorded_at?:string|null;reference?:string|null;activity?:string|null;promise_due?:string|null;
};
function DeliverySummaryRow({companyId,day,customer,driver,vehicle,status,next,sheet,documents,reports,context,onCustomer,knownAttachments,logistics,driverComment,commentSheet}: {
  companyId:string;day:string;customer:string;driver?:string|null;vehicle?:string|null;status:string;next?:boolean;
  sheet?:string;documents:{number:string;type:string}[];reports:DeliveryReport[];
  context:"sales"|"collections";onCustomer?:()=>void;knownAttachments?:Delivery[];logistics?:boolean;driverComment?:boolean;commentSheet?:string;
}) {
  const t=usePortalText();
  const statusLabel=useDeliveryStatusLabel(status);
  const [tab,setTab]=useState<"detail"|"comments">();
  const [attachments,setAttachments]=useState<Delivery[]>([]);
  const [reviews,setReviews]=useState<{row_key:string;invoice:string;state:string|null;checked_amount:number|null;
    payment_state?:string|null;payment?:string|null;amount?:number|null;failure_reason?:string|null;promise_due?:string|null}[]>([]);
  const [receiptError,setReceiptError]=useState(false);
  const [image,setImage]=useState<string>();
  const numbers=[...new Set(documents.map(({number})=>number))];
  const key=JSON.stringify(numbers);
  const opened=Boolean(tab);
  const commented=reports.some(report=>report.notes?.trim());
  const reviewSheet = sheet ?? commentSheet;
  const amount=reports.length===1?reports[0].amount:null;
  const dateTime=(value:string)=>new Date(value).toLocaleString(t("es","en"),{timeZone:"America/New_York"});
  useEffect(()=>{
    if(!opened||logistics)return;
    const controller=new AbortController();
    const references=JSON.parse(key) as string[];
    void supabase!.rpc("eva_delivery_detail",{target_company:companyId,target_day:day,target_sheet:sheet??null})
      .abortSignal(controller.signal).then(({data,error})=>{
        if(!controller.signal.aborted&&!error)setAttachments((data as Delivery[]??[]).filter(row=>row.receipt_name&&references.includes(row.invoice)));
      });
    return ()=>controller.abort();
  },[companyId,day,sheet,key,opened,logistics]);
  useEffect(()=>()=>{if(image)URL.revokeObjectURL(image);},[image]);
  useEffect(()=>{
    if(!opened||!reviewSheet||!supabase)return;
    const controller=new AbortController();
    void supabase.rpc("eva_route_review_customer",{c:companyId,d:day,s:reviewSheet,documents:JSON.parse(key)})
      .abortSignal(controller.signal).then(({data,error})=>{if(!controller.signal.aborted)setReviews(error?[]:data??[]);});
    return ()=>controller.abort();
  },[opened,companyId,day,reviewSheet,key]);
  async function openReceipt(row:Delivery) {
    setReceiptError(false);
    const request=logistics?supabase!.rpc("eva_logistics_receipt",{c:companyId,d:day,s:row.sheet_id,row_id:row.row_key}):
      supabase!.rpc("eva_delivery_receipt",{target_company:companyId,target_day:day,target_sheet:row.sheet_id,target_row:row.row_key});
    const {data,error}=await request.maybeSingle<{content:string;mime:string;name:string}>();
    if(error||!data){setReceiptError(true);return;}
    try {
      const bytes=Uint8Array.from(atob(data.content),value=>value.charCodeAt(0));
      const url=URL.createObjectURL(new Blob([bytes],{type:data.mime}));
      if (["image/jpeg","image/png"].includes(data.mime)) setImage(url);
      else {
        const link=document.createElement("a");link.href=url;link.download=data.name;link.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      }
    } catch {setReceiptError(true);}
  }
  function close() {setTab(undefined);setImage(undefined);setReceiptError(false);setAttachments([]);setReviews([]);}
  const stateTone = status==="delivered"?"success":status==="partial"?"info":
    ["failed","issue","rejected"].includes(status)?"danger":status==="pending"?"warning":"neutral";
  return <li data-shadcn-workspace className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1 px-2 py-1">
    <div className="min-w-0">
      {onCustomer?<Button type="button" variant="link" className="h-auto min-h-0 max-w-full whitespace-normal break-words border-0 bg-transparent px-0 text-left text-foreground shadow-none" onClick={onCustomer}>{customer}</Button>
        :<h4 className="m-0 break-words text-sm font-medium">{customer}</h4>}
      <p className="m-0 text-xs text-muted-foreground">{numbers.length} {numbers.length===1?t("documento","document"):t("documentos","documents")}
        {amount!=null&&" · "+t("Cobro informado","Reported payment")+" "+money.format(Number(amount))}
        {next&&<Badge variant="secondary" className="ml-1">{t("Próxima parada","Next stop")}</Badge>}</p>
    </div>
    <div className="flex shrink-0 items-center">
      {(driverComment || commented)&&<ActionTooltip label={t("Ver comentarios","View comments")}><Button type="button" variant="ghost" size="icon"
        className="text-yellow-500! dark:text-yellow-300!" aria-label={t("Comentarios de","Comments for")+" "+customer} onClick={()=>setTab("comments")}><MessageSquare/></Button></ActionTooltip>}
      <ActionTooltip label={t("Ver detalle","View details")}><Button type="button" variant="ghost" size="icon"
        aria-label={t("Ver entrega de","View delivery for")+" "+customer} onClick={()=>setTab("detail")}><Eye/></Button></ActionTooltip>
      <DeliveryStatus state={status}/>
    </div>
    {tab&&<DriverPanel title={t("Detalle de entrega","Delivery details")} onClose={close}
      badge={<Badge variant="outline" data-tone={stateTone}>{statusLabel}</Badge>}
      description={<><strong className="block break-words text-foreground">{customer}</strong>
        {[driver,vehicle].filter(Boolean).join(" · ")}</>}>
      <div className="min-h-0 space-y-2 overflow-auto px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] text-sm">
        <Tabs value={tab} onValueChange={value=>setTab(value as typeof tab)}>
          <TabsList><TabsTrigger value="detail"><PackageCheck/>{t("Detalle","Details")}</TabsTrigger><TabsTrigger value="comments"><MessageSquare/>{t("Comentarios","Comments")}</TabsTrigger></TabsList>
          <TabsContent value="detail" className="grid gap-3">
            {reviews.filter(review=>review.state).map(review=><div key={review.row_key} className="flex flex-wrap items-center gap-2 text-xs">
              <span>{review.invoice}</span><ReviewBadge state={review.state}/>
              {review.checked_amount!=null&&<span>Comprobado: {money.format(review.checked_amount)}</span>}
              {review.payment_state&&<span>{paymentStateLabel(review.payment_state)}</span>}
              {review.payment&&<span>{payments[review.payment as keyof typeof payments]??review.payment}</span>}
              {review.amount!=null&&<span>Reportado: {money.format(review.amount)}</span>}
              {review.failure_reason&&<span>{review.failure_reason}</span>}
              {review.promise_due&&<span>Promesa: {review.promise_due}</span>}
            </div>)}
            <Card className="gap-2 p-3 shadow-none"><h3 className="m-0 text-sm font-semibold">{t("Documentos asociados","Associated documents")}</h3>
              <SellerDeliveryDocuments companyId={companyId} documents={documents} context={context} initiallyOpen/></Card>
            {reports.some(report=>report.payment||report.amount!=null||report.reference)&&
              <Card className="gap-2 p-3 shadow-none"><h3 className="m-0 text-sm font-semibold">{t("Información de cobro","Payment information")}</h3>
              {reports.map((report,index)=><div key={index} className="space-y-1 text-xs">
              {report.payment&&<p className="m-0">{t("Pago","Payment")}: {payments[report.payment as keyof typeof payments]??report.payment}
              </p>}
              {report.amount!=null&&<p className="m-0">{t("Importe reportado","Reported amount")}: {money.format(Number(report.amount))}</p>}
              {report.reference&&<p className="m-0">{t("Referencia","Reference")}: {report.reference}</p>}
            </div>)}</Card>}
            {reports.some(report=>report.recorded_at||report.updated_at||report.activity||report.promise_due||report.returned||report.complaint)&&
              <Card className="gap-2 p-3 shadow-none"><h3 className="m-0 text-sm font-semibold">{t("Información de registro","Record information")}</h3>
              {reports.map((report,index)=><div key={index} className="space-y-1 text-xs">
              {report.recorded_at&&<p className="m-0">{t("Registro","Recorded")}: {dateTime(report.recorded_at)}</p>}
              {report.updated_at&&<p className="m-0">{t("Última actividad","Last activity")}: {dateTime(report.updated_at)}</p>}
              {report.activity&&<p className="m-0">{report.activity}</p>}
              {report.promise_due&&<p className="m-0">{t("Promesa","Promise")}: {dateTime(report.promise_due)}</p>}
              {report.returned&&<Badge variant="outline">{t("Devolución","Return")}</Badge>}
              {report.complaint&&<Badge variant="outline">{t("Queja","Complaint")}</Badge>}
            </div>)}</Card>}
            {((knownAttachments??attachments).length>0||receiptError)&&<Card className="gap-2 p-3 shadow-none">
            <h3 className="m-0 text-sm font-semibold">{t("Evidencias","Evidence")}</h3>
            {(knownAttachments??attachments).map(row=><Button key={row.row_key} type="button" variant="outline" className="h-auto whitespace-normal break-all" onClick={()=>void openReceipt(row)}>
              <Paperclip/>{row.receipt_name}</Button>)}
            {image&&<img src={image} alt={t("Fotografía de la entrega","Delivery photo")} className="max-h-64 max-w-full object-contain"/>}
            {receiptError&&<p role="alert">{t("El comprobante no está disponible para esta cuenta.","The receipt is unavailable to this account.")}</p>}</Card>}
          </TabsContent>
          <TabsContent value="comments" className="space-y-2">
            {reviewSheet&&reviews.map(review=><RouteComments key={review.row_key} companyId={companyId} day={day} sheet={reviewSheet} row={review.row_key}/>)}
            {commented?reports.map((report,index)=>report.notes?.trim()&&<Card key={index} className="gap-2 border-border bg-muted/35 p-3 shadow-none">
              <div className="flex items-center gap-2"><Avatar className="size-7"><AvatarFallback><MessageSquare className="size-3.5"/></AvatarFallback></Avatar>
                <Badge variant="secondary">{t("Comentario de entrega","Delivery comment")}</Badge>
                {report.recorded_at&&<time className="text-xs text-muted-foreground" dateTime={report.recorded_at}>{dateTime(report.recorded_at)}</time>}
              </div><p className="m-0 whitespace-pre-wrap break-words text-sm">{report.notes}</p></Card>)
              :!driverComment && <p className="m-0 text-muted-foreground">{t("Sin comentarios registrados.","No recorded comments.")}</p>}
          </TabsContent>
        </Tabs>
      </div>
    </DriverPanel>}
  </li>;
}
