"use client";

import { OpsLoader } from "./ops-loader";
import { usePortalText } from "./account-menu";
import { Bell, BellRing, CircleAlert, CircleCheck, CircleDollarSign, Clock3, CreditCard, Ellipsis, Eye, MessageSquare, Package, Paperclip } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/shadcn/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";
import { SharedModal } from "./shared-modal";
import { Icon } from "./eva-icon";
import { Button } from "./ui/shadcn/button";
import { Badge } from "./ui/shadcn/badge";
import { ActionTooltip } from "./ui/action-tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/shadcn/popover";
import { ScrollArea } from "./ui/shadcn/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/shadcn/tabs";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./client";
import { CustomerDialog, type Customer } from "./customer-catalog";
import { ExactDocumentDialog, findExactDocuments } from "./exact-documents";

type Task = { id: string; customer_name: string; body: string; due_at: string | null;
  created_at: string; completed_at: string | null; attachment_name: string | null; attachment_path: string | null;
  read_at?: string | null; sender?: string | null; customer_id?: string };
type NotificationMetadata = { id: string; read_at: string | null; sender: string | null; customer_id: string };

// Repair only the known double-decoded separator when rendering old notices.
const bodyText = (value: string) => value.replaceAll("\u00c2\u00b7", "·");

const noticeTypes={
  delivered:[CircleCheck,"Entrega realizada","Delivered"], partial:[Package,"Entrega parcial","Partial delivery"],
  payment:[CircleDollarSign,"Pago","Payment"], promise:[Clock3,"Promesa de pago","Payment promise"],
  issue:[CircleAlert,"Incidencia","Issue"], comment:[MessageSquare,"Comentario","Comment"],
  reminder:[BellRing,"Recordatorio","Reminder"], credit:[CreditCard,"Crédito o retorno","Credit or return"],
  attachment:[Paperclip,"Adjunto","Attachment"], general:[Bell,"Aviso","Notice"],
} as const;

function NoticeType({task,showLabel=false}:{task:Task;showLabel?:boolean}) {
  const t=usePortalText();
  const primary=task.body.split("·")[0].normalize("NFD").replace(/\p{Diacritic}/gu,"").toLowerCase();
  const body=task.body.normalize("NFD").replace(/\p{Diacritic}/gu,"").toLowerCase();
  const type=/incidencia|no entreg|rechaz|fallid/.test(primary)||/^entrega.*no entreg/.test(body)?"issue":
    /promesa/.test(primary)?"promise":/recordatorio/.test(primary)?"reminder":/credito|devolucion|retorno/.test(primary)?"credit":
    /cobro|pago/.test(primary)?"payment":/parcial/.test(primary)||/^entrega.*[·:] *parcial/.test(body)?"partial":
    /entregad[ao]|entrega realizada/.test(primary)||/^entrega.*[·:] *entregad/.test(body)?"delivered":
    /comentario|mensaje|nota/.test(primary)?"comment":task.attachment_path?"attachment":"general";
  const [Icon,es,en]=noticeTypes[type];const label=t(es,en);
  return showLabel?<Badge variant="outline" data-notice-type={type}><Icon aria-hidden="true"/>{label}</Badge>
    :<span data-notice-type={type} className="grid size-7 shrink-0 place-items-center rounded-md">
      <Icon className="size-4" aria-hidden="true"/><span className="sr-only">{label}</span>
    </span>;
}

function useNotificationRefresh(company: string, load: () => Promise<void>) {
  useEffect(() => {
    if (!supabase) return;
    const client = supabase;
    let connected = false;
    const refresh = () => { if (!document.hidden) void load(); };
    const changes = { schema: "public", table: "customer_notifications", filter: `company_id=eq.${company}` };
    const channel = client.channel(`eva-notifications:${company}:${crypto.randomUUID()}`)
      .on("postgres_changes", { ...changes, event: "INSERT" }, refresh)
      .on("postgres_changes", { ...changes, event: "UPDATE" }, refresh)
      .subscribe((status) => {
        connected = status === "SUBSCRIBED";
        if (connected) refresh();
      });
    refresh();
    // The inbox remains authoritative when Realtime is unavailable.
    const timer = window.setInterval(() => { if (!connected) refresh(); }, 4000);
    const reconcile = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("eva-notification-change", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      clearInterval(reconcile);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("eva-notification-change", refresh);
      document.removeEventListener("visibilitychange", refresh);
      void client.removeChannel(channel);
    };
  }, [company, load]);
}

export function NotificationBell({ company, onOpen,onRoutes }: { onRoutes?:()=>void; company: string; onOpen: () => void }) {
  const t = usePortalText();
  const [routeCount,setRouteCount]=useState<number>();
  const driver=Boolean(onRoutes);
  const [general, setCount] = useState<number>();
  const [open, setOpen] = useState(false);
  const count=(general??0)+(driver?routeCount??0:0);
  const [preview, setPreview] = useState<{ rows: Task[]; failed: boolean }>();
  const requests = useRef(0);
  const load = useCallback(async () => {
    const request = ++requests.current;
    const result = await supabase!.from("customer_notifications").select("followup_id", { count: "exact", head: true })
      .eq("company_id", company).is("completed_at", null).is("read_at", null);
    if (request === requests.current && !result.error) setCount(result.count ?? 0);
  }, [company]);
  useEffect(() => () => { requests.current++; }, [company]);
  useNotificationRefresh(company, load);
  useEffect(()=>{
    setRouteCount(undefined);
    if(!driver)return;
    let current:AbortController|undefined;
    function refresh(){
      if(document.hidden)return;
      current?.abort();
      const token=current=new AbortController();
      void supabase!.rpc("eva_driver_inbox",{c:company,page_number:0}).abortSignal(token.signal)
        .then(({data,error})=>{if(!token.signal.aborted&&!error&&Number.isInteger(data?.unread))setRouteCount(data.unread)});
    }
    refresh();
    const timer=window.setInterval(refresh,30000);
    window.addEventListener("eva-route-notice-change",refresh);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{current?.abort();clearInterval(timer);window.removeEventListener("eva-route-notice-change",refresh);document.removeEventListener("visibilitychange",refresh)};
  },[company,driver,open]);
  useEffect(() => {
    if (!open) return;
    setPreview(undefined);
    const request = new AbortController();
    void supabase!.rpc("customer_notifications_inbox", { target_company: company, show_completed: false })
      .abortSignal(request.signal).then(({data,error}) => {
        if (!request.signal.aborted) setPreview({rows: (data as Task[] | null)?.slice(0,10) ?? [], failed: Boolean(error)});
      });
    return () => request.abort();
  }, [company, open, count]);
  const label = t("Notificaciones", "Notifications") + (general === undefined && routeCount === undefined ? "" : ` · ${count}`);
  return <Popover open={open} onOpenChange={setOpen}>
    <ActionTooltip label={label}><PopoverTrigger asChild><Button type="button" variant="ghost" size="icon" className="relative eva-notification-bell" aria-label={label}>
    <Icon name="bell" />{!!count && <Badge variant="destructive" className="absolute right-0 top-0 h-3.5 min-w-3.5 rounded-full">{count}</Badge>}
    </Button></PopoverTrigger></ActionTooltip>
    <PopoverContent align="end" className="eva-notification-popover w-[min(22rem,calc(100vw-1rem))] p-0">
      <div className="flex items-center justify-between border-b px-3 py-2">
        <strong className="text-sm">{t("Notificaciones", "Notifications")}</strong>
        <Button type="button" variant="ghost" size="sm" onClick={() => { setOpen(false); onOpen(); }}>{t("Ver todas", "View all")}</Button>
      </div>
      {onRoutes&&<Button variant="outline" className="w-full justify-between" onClick={()=>{setOpen(false);onRoutes()}}>
        {t("Avisos de rutas","Route notices")}<Badge>{routeCount??"—"}</Badge>
      </Button>}
      <ScrollArea className="h-64">
        {!preview || preview.failed || !preview.rows.length
          ? <p className="px-3 py-4 text-sm text-muted-foreground" role="status">
            {!preview ? <OpsLoader>{t("Cargando avisos…", "Loading notifications…")}</OpsLoader> : preview.failed
              ? t("No se pudieron cargar los avisos.", "Could not load notifications.")
              : t("No hay avisos pendientes.", "No pending notifications.")}</p>
          : <ul className="divide-y px-3">
            {preview.rows.map((task) => <li key={task.id} className="flex items-start gap-2 py-2.5">
              <NoticeType task={task}/>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm font-medium">{task.customer_name}
                  {task.read_at === null && <Badge variant="secondary">{t("Sin leer", "Unread")}</Badge>}</div>
                <p className="line-clamp-2 text-xs text-muted-foreground">{bodyText(task.body)}</p>
                <time className="text-xs text-muted-foreground" dateTime={task.created_at}>{new Date(task.created_at).toLocaleString(t("es-US", "en-US"))}</time>
              </div>
            </li>)}
          </ul>}
      </ScrollArea>
    </PopoverContent>
  </Popover>;
}

export function Notifications({ company, sellerAccount, collections = false }: { company: string; sellerAccount?: string | null; collections?: boolean }) {
  const t = usePortalText();
  const [pending, setPending] = useState<Task[]>([]);
  const [history, setHistory] = useState<Task[]>([]);
  const [completed, setCompleted] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string>();
  const [customer, setCustomer] = useState<Customer>();
  const [selectedDocument, setSelectedDocument] = useState<Awaited<ReturnType<typeof findExactDocuments>>[number]>();
  const requestNumber = useRef(0);
  const load = useCallback(async () => {
    const request = ++requestNumber.current;
    const unique = (data: Task[]) => [...new Map(data.map((task) => [task.id, task])).values()];
    async function enrich(rows: Task[]) {
      const tasks = unique(rows);
      if (!tasks.length) return tasks;
      const response = await supabase!.rpc("eva_notification_metadata", { c: company, ids: tasks.map((task) => task.id) });
      if (response.error) return tasks;
      const metadata = new Map((response.data as NotificationMetadata[]).map((row) => [row.id, row]));
      return tasks.map((task) => ({ ...task, ...metadata.get(task.id) }));
    }
    const inbox = (showCompleted:boolean) => collections
      ? supabase!.rpc("eva_receivables_notices",{c:company,completed:showCompleted})
      : supabase!.rpc("customer_notifications_inbox",{target_company:company,show_completed:showCompleted});
    const response = await inbox(false);
    if (request !== requestNumber.current) return;
    if (response.error) setError(response.error.message);
    else {
      const tasks = await enrich(response.data as Task[]);
      if (request !== requestNumber.current) return;
      setPending(tasks);
    }
    if (completed) {
      const result = await inbox(true);
      if (request !== requestNumber.current) return;
      if (result.error) setError(result.error.message);
      else {
        const tasks = await enrich(result.data as Task[]);
        if (request === requestNumber.current) setHistory(tasks);
      }
    }
  }, [company, completed, collections]);

  useEffect(() => () => { requestNumber.current++; }, [load]);
  useNotificationRefresh(company, load);

  async function complete(id: string) {
    setBusy(id); setError("");
    try {
      const result = await supabase!.rpc("complete_customer_notification", { target_company: company, target_notification: id });
      if (result.error) throw new Error(result.error.message);
      window.dispatchEvent(new Event("eva-notification-change"));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo completar la tarea.");
    } finally { setBusy(undefined); }
  }

  function selectTask(id: string) {
    setSelectedId(id);
    void supabase!.rpc("eva_mark_notification_read", { target_company: company, target_notification: id }).then(({ error }) => {
      if (!error) window.dispatchEvent(new Event("eva-notification-change"));
    });
  }

  async function attachment(task: Task) {
    setError("");
    if (!task.attachment_path) return;
    const result = await supabase!.storage.from("eva-followups").download(task.attachment_path);
    if (result.error || !result.data) { setError("No se pudo descargar el adjunto."); return; }
    const url = URL.createObjectURL(result.data);
    const link = document.createElement("a");
    link.href = url;
    link.download = task.attachment_name || "Adjunto";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const tasks = completed ? history : pending;
  const selected = tasks.find(({ id }) => id === selectedId);
  const seller = sellerAccount !== undefined;

  async function openCustomer(customerId: string) {
    setError("");
    const result = await supabase!.from("customers").select("internal_id,fields")
      .eq("company_id",company).eq("internal_id",customerId).maybeSingle();
    if (result.error || !result.data) setError(t("El cliente no está disponible en tu cartera.", "The customer is unavailable in your portfolio."));
    else setCustomer(result.data as Customer);
  }

  async function openDocument(reference: string) {
    setError("");
    try {
      const matches = await findExactDocuments(company, reference, "sales");
      if (matches.length === 1) setSelectedDocument(matches[0]);
      else setError(t("El documento no está disponible en tu cartera.", "The document is unavailable in your portfolio."));
    } catch {
      setError(t("No se pudo consultar el documento.", "Could not load the document."));
    }
  }
  const dateText=(date:string)=>new Date(date).toLocaleString(t("es-US","en-US"),{timeZone:"America/New_York"});
  return <section data-shadcn-workspace className="grid min-w-0 gap-3" aria-label={t("Notificaciones","Notifications")}>
    <header className="flex items-center gap-2">
      <h2 className="m-0 flex items-center gap-2 text-base font-semibold"><Bell className="size-4"/>{t("Notificaciones","Notifications")}</h2>
      <Badge variant="secondary">{pending.length}{pending.length===100?"+":""} {t("pendientes","pending")}</Badge>
    </header>
    <Tabs value={completed?"completed":"pending"} onValueChange={value=>setCompleted(value==="completed")}>
      <TabsList aria-label={t("Estado de la tarea","Task status")}>
        <TabsTrigger value="pending">{t("Pendientes","Pending")}</TabsTrigger>
        <TabsTrigger value="completed">{t("Completadas","Completed")}</TabsTrigger>
      </TabsList>
      <TabsContent value={completed?"completed":"pending"} className="mt-2 rounded-md border border-border">
        {error && <p className="p-2 text-sm" role="alert">{error}</p>}
        <Table>
          <TableHeader><TableRow>
            <TableHead>{t("Actividad","Activity")}</TableHead>
            <TableHead className="hidden md:table-cell">{t("Responsable","Responsible")}</TableHead>
            <TableHead className="hidden md:table-cell">{t("Fecha y hora","Date and time")}</TableHead>
            <TableHead className="w-12"><span className="sr-only">{t("Acciones","Actions")}</span></TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {!tasks.length && <TableRow><TableCell colSpan={4} className="whitespace-normal text-muted-foreground">{completed?t("Sin tareas completadas.","No completed tasks."):t("Sin tareas pendientes.","No pending tasks.")}</TableCell></TableRow>}
            {tasks.map(task=>{
              const body=bodyText(task.body);
              const reference=body.match(/\b(?:INV|CM)\d+\b/i)?.[0];
              return <TableRow key={task.id} className="cursor-pointer" onClick={()=>selectTask(task.id)}>
                <TableCell className="min-w-0 whitespace-normal">
                  <div className="flex items-start gap-2">
                    <NoticeType task={task}/>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Button variant="link" className="h-auto whitespace-normal px-0 text-left" onClick={event=>{event.stopPropagation();selectTask(task.id);}}>{task.customer_name || t("Aviso operativo","Operational notice")}</Button>
                        {reference && <Badge variant="outline">{reference}</Badge>}
                        {task.read_at===null && <Badge variant="secondary">{t("Sin leer","Unread")}</Badge>}
                      </div>
                      <p className="m-0 line-clamp-2 whitespace-pre-line break-words text-xs text-muted-foreground">{body}</p>
                      <p className="m-0 text-xs text-muted-foreground md:hidden">{task.sender || "—"} · <time dateTime={task.created_at}>{dateText(task.created_at)}</time></p>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="hidden md:table-cell">{task.sender || "—"}</TableCell>
                <TableCell className="hidden md:table-cell"><time dateTime={task.created_at}>{dateText(task.created_at)}</time></TableCell>
                <TableCell onClick={event=>event.stopPropagation()}>
                  <DropdownMenu>
                    <ActionTooltip label={t("Acciones","Actions")}><DropdownMenuTrigger asChild>
                      <Button type="button" variant="ghost" size="icon" aria-label={t("Acciones del aviso","Notice actions")}><Ellipsis /></Button>
                    </DropdownMenuTrigger></ActionTooltip>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={()=>selectTask(task.id)}><Eye />{t("Ver actividad","Open activity")}</DropdownMenuItem>
                      {seller && task.customer_id && <DropdownMenuItem onSelect={()=>{selectTask(task.id);setSelectedId(undefined);void openCustomer(task.customer_id!);}}>{t("Cliente","Customer")}</DropdownMenuItem>}
                      {task.attachment_path && <DropdownMenuItem onSelect={()=>void attachment(task)}>{t("Descargar adjunto","Download attachment")}</DropdownMenuItem>}
                      {!task.completed_at && <DropdownMenuItem disabled={Boolean(busy)} onSelect={()=>void complete(task.id)}>{t("Completar","Complete")}</DropdownMenuItem>}
                      {seller && reference && <DropdownMenuItem onSelect={()=>{selectTask(task.id);setSelectedId(undefined);void openDocument(reference);}}>{t("Abrir documento","Open document")}</DropdownMenuItem>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TableCell>
              </TableRow>;
            })}
          </TableBody>
        </Table>
      </TabsContent>
    </Tabs>
    {selected && <SharedModal title={selected.customer_name || t("Detalle del aviso","Notification details")} mobileSheet onClose={()=>setSelectedId(undefined)}>
      <div className="grid gap-2 text-sm">
        <NoticeType task={selected} showLabel/>
        <p className="m-0 whitespace-pre-line break-words">{bodyText(selected.body)}</p>
        <p className="m-0 text-xs text-muted-foreground">{selected.sender || "—"} · <time dateTime={selected.created_at}>{dateText(selected.created_at)}</time></p>
        {selected.due_at && <p>{t("Vence el","Due")} <time dateTime={selected.due_at}>{dateText(selected.due_at)}</time></p>}
        <div className="flex flex-wrap gap-2">
          {selected.attachment_path && <Button type="button" variant="outline" onClick={()=>void attachment(selected)}>{t("Descargar adjunto","Download attachment")}</Button>}
          {!selected.completed_at && <Button type="button" disabled={Boolean(busy)} onClick={()=>void complete(selected.id)}>{t("Completar","Complete")}</Button>}
        </div>
      </div>
    </SharedModal>}
    {customer && <CustomerDialog customer={customer} companyId={company} account={sellerAccount ?? null}
      sellerView={seller} internalOnly showHistory onClose={() => setCustomer(undefined)} />}
    {selectedDocument && <ExactDocumentDialog companyId={company} document={selectedDocument} reference={selectedDocument.number}
      context="sales" onClose={() => setSelectedDocument(undefined)} />}
  </section>;
}
