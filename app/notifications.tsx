"use client";

import { usePortalText } from "./account-menu";
import { NotificationCenter } from "./executive-components";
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

export function NotificationBell({ company, onOpen }: { company: string; onOpen: () => void }) {
  const t = usePortalText();
  const [count, setCount] = useState<number>();
  const [open, setOpen] = useState(false);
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
  const label = t("Notificaciones", "Notifications") + (count === undefined ? "" : ` · ${count}${count === 100 ? "+" : ""}`);
  return <Popover open={open} onOpenChange={setOpen}>
    <ActionTooltip label={label}><PopoverTrigger asChild><Button type="button" variant="ghost" size="icon" className="relative eva-notification-bell" aria-label={label}>
    <Icon name="bell" />{!!count && <Badge variant="destructive" className="absolute right-0 top-0 h-3.5 min-w-3.5 rounded-full">{count === 100 ? "100+" : count}</Badge>}
    </Button></PopoverTrigger></ActionTooltip>
    <PopoverContent align="end" className="eva-notification-popover w-[min(22rem,calc(100vw-1rem))] p-0">
      <div className="flex items-center justify-between border-b px-3 py-2">
        <strong className="text-sm">{t("Notificaciones", "Notifications")}</strong>
        <Button type="button" variant="ghost" size="sm" onClick={() => { setOpen(false); onOpen(); }}>{t("Ver todas", "View all")}</Button>
      </div>
      <ScrollArea className="h-64">
        {!preview || preview.failed || !preview.rows.length
          ? <p className="px-3 py-4 text-sm text-muted-foreground" role="status">
            {!preview ? t("Cargando avisos…", "Loading notifications…") : preview.failed
              ? t("No se pudieron cargar los avisos.", "Could not load notifications.")
              : t("No hay avisos pendientes.", "No pending notifications.")}</p>
          : <ul className="divide-y px-3">
            {preview.rows.map((task) => <li key={task.id} className="flex items-start gap-2 py-2.5">
              <Icon name={task.read_at === null ? "bell" : "message"}/>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm font-medium">{task.customer_name}
                  {task.read_at === null && <Badge variant="secondary">{t("Sin leer", "Unread")}</Badge>}</div>
                <p className="line-clamp-2 text-xs text-muted-foreground">{task.body}</p>
                <time className="text-xs text-muted-foreground" dateTime={task.created_at}>{new Date(task.created_at).toLocaleString(t("es-US", "en-US"))}</time>
              </div>
            </li>)}
          </ul>}
      </ScrollArea>
    </PopoverContent>
  </Popover>;
}

export function Notifications({ company, sellerAccount }: { company: string; sellerAccount?: string | null }) {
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
    const response = await supabase!.rpc("customer_notifications_inbox", { target_company: company, show_completed: false });
    if (request !== requestNumber.current) return;
    if (response.error) setError(response.error.message);
    else {
      const tasks = await enrich(response.data as Task[]);
      if (request !== requestNumber.current) return;
      setPending(tasks);
    }
    if (completed) {
      const result = await supabase!.rpc("customer_notifications_inbox", { target_company: company, show_completed: true });
      if (request !== requestNumber.current) return;
      if (result.error) setError(result.error.message);
      else {
        const tasks = await enrich(result.data as Task[]);
        if (request === requestNumber.current) setHistory(tasks);
      }
    }
  }, [company, completed]);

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
  return <NotificationCenter label={t("Notificaciones", "Notifications")}>
    <div className="eva-dashboard-heading"><h2><Icon name="bell" /> {t("Notificaciones", "Notifications")}</h2>
      <span className="notification-count">{pending.length}{pending.length === 100 ? "+" : ""} {t("pendientes", "pending")}</span>
    </div>
    <Tabs value={completed ? "completed" : "pending"} onValueChange={(value) => setCompleted(value === "completed")}>
      <TabsList aria-label={t("Estado de la tarea", "Task status")}>
        <TabsTrigger value="pending">{t("Pendientes", "Pending")}</TabsTrigger>
        <TabsTrigger value="completed">{t("Completadas", "Completed")}</TabsTrigger>
      </TabsList>
    <TabsContent value={completed ? "completed" : "pending"}>
    {error && <p className="eva-feedback" role="alert">{error}</p>}
    <div className={selected ? "eva-workbench-pair eva-workbench-directory" : undefined}>
    <ul className="eva-seller-notices">
      {!tasks.length && <li>{completed ? t("Sin tareas completadas.", "No completed tasks.") : t("Sin tareas pendientes.", "No pending tasks.")}</li>}
      {tasks.map((task) => {
        const tone = /incidencia|no entreg|rechaz/i.test(task.body) ? "error" :
          /promesa|parcial|reprogram/i.test(task.body) ? "warning" : /entregad[ao]|cobro/i.test(task.body) ? "success" : "info";
        const reference = task.body.match(/\b(?:INV|CM)\d+\b/i)?.[0];
        return <li key={task.id} data-tone={tone}>
          <header><Icon name={tone === "error" ? "alert" : tone === "success" ? "done" : "bell"}/>
            <strong>{task.customer_name}</strong>
            {task.read_at === null && <span className="eva-status-tag eva-tone" data-tone="info">{t("Sin leer", "Unread")}</span>}
          </header>
          <p className="preserve-lines">{task.body}</p>
          <small>{task.sender || "—"} · <time dateTime={task.created_at}>{new Date(task.created_at).toLocaleString(t("es-US", "en-US"))}</time></small>
          <div className="eva-button-group">
            <Button type="button" size="sm" variant="ghost" onClick={() => selectTask(task.id)}>{t("Ver actividad", "Open activity")}</Button>
            {seller && task.customer_id && <Button type="button" size="sm" variant="ghost" onClick={() => { selectTask(task.id); void openCustomer(task.customer_id!); }}>
              <Icon name="store"/>{t("Cliente", "Customer")}</Button>}
            {seller && reference && <Button type="button" size="sm" variant="ghost" onClick={() => { selectTask(task.id); void openDocument(reference); }}>
              <Icon name="invoice"/>{reference}</Button>}
          </div>
        </li>;
      })}
    </ul>
    {selected && <aside className="eva-record-detail" aria-label={t("Detalle del aviso", "Notification details")}>
      <div className="eva-dashboard-heading"><h3>{selected.customer_name}</h3>
        <button type="button" className="secondary" aria-label={t("Cerrar detalle", "Close details")} onClick={() => setSelectedId(undefined)}><Icon name="close" /></button>
      </div>
      <p className="preserve-lines">{selected.body}</p>
      <p>{selected.sender || "—"} · <time dateTime={selected.created_at}>{new Date(selected.created_at).toLocaleString(t("es-US", "en-US"))}</time></p>
      {selected.due_at && <p>{t("Vence el", "Due")} <time dateTime={selected.due_at}>{new Date(selected.due_at).toLocaleString(t("es-US", "en-US"))}</time></p>}
      <div className="row">
        {selected.attachment_path && <button type="button" className="secondary" onClick={() => void attachment(selected)}><Icon name="download" />{t("Descargar adjunto", "Download attachment")}</button>}
        {!selected.completed_at && <button type="button" disabled={Boolean(busy)} onClick={() => void complete(selected.id)}><Icon name="done" />{t("Completar", "Complete")}</button>}
      </div>
    </aside>}
    </div>
    </TabsContent>
    </Tabs>
    {customer && <CustomerDialog customer={customer} companyId={company} account={sellerAccount ?? null}
      internalOnly showHistory onClose={() => setCustomer(undefined)} />}
    {selectedDocument && <ExactDocumentDialog companyId={company} document={selectedDocument} reference={selectedDocument.number}
      context="sales" onClose={() => setSelectedDocument(undefined)} />}
  </NotificationCenter>;
}
