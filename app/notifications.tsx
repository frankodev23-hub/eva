"use client";

import { usePortalText } from "./account-menu";
import { Icon } from "./eva-icon";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./client";

type Task = { id: string; customer_name: string; body: string; due_at: string | null;
  created_at: string; completed_at: string | null; attachment_name: string | null; attachment_path: string | null;
  read_at?: string | null; sender?: string | null };
type NotificationMetadata = { id: string; read_at: string | null; sender: string | null };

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
  const requests = useRef(0);
  const load = useCallback(async () => {
    const request = ++requests.current;
    const result = await supabase!.from("customer_notifications").select("followup_id", { count: "exact", head: true })
      .eq("company_id", company).is("completed_at", null).is("read_at", null);
    if (request === requests.current && !result.error) setCount(result.count ?? 0);
  }, [company]);
  useEffect(() => () => { requests.current++; }, [company]);
  useNotificationRefresh(company, load);
  const label = t("Notificaciones", "Notifications") + (count === undefined ? "" : ` · ${count}${count === 100 ? "+" : ""}`);
  return <button type="button" className="secondary eva-notification-bell" aria-label={label} title={label} onClick={onOpen}>
    <Icon name="bell" />{!!count && <span>{count === 100 ? "100+" : count}</span>}
  </button>;
}

export function Notifications({ company }: { company: string }) {
  const t = usePortalText();
  const [pending, setPending] = useState<Task[]>([]);
  const [history, setHistory] = useState<Task[]>([]);
  const [completed, setCompleted] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string>();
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
  return <section className="card notification-panel" aria-label={t("Notificaciones", "Notifications")}>
    <div className="eva-dashboard-heading"><h2><Icon name="bell" /> {t("Notificaciones", "Notifications")}</h2>
      <span className="notification-count">{pending.length}{pending.length === 100 ? "+" : ""} {t("pendientes", "pending")}</span>
    </div>
    <div className="eva-button-group" role="group" aria-label={t("Estado de la tarea", "Task status")}>
      <button type="button" className="secondary" aria-pressed={!completed} onClick={() => setCompleted(false)}>{t("Pendientes", "Pending")}</button>
      <button type="button" className="secondary" aria-pressed={completed} onClick={() => setCompleted(true)}>{t("Completadas", "Completed")}</button>
    </div>
    {error && <p className="eva-feedback" role="alert">{error}</p>}
    <div className={selected ? "eva-workbench-pair eva-workbench-directory" : undefined}>
    <div className="table-scroll"><table className="eva-mobile-records"><thead><tr>
      <th scope="col">{t("Cliente", "Customer")}</th><th scope="col">{t("Mensaje", "Message")}</th>
      <th scope="col">{t("Remitente y fecha", "Sender and date")}</th><th scope="col">{t("Vencimiento", "Due")}</th><th scope="col">{t("Acciones", "Actions")}</th>
    </tr></thead><tbody>
    {!tasks.length && <tr><td colSpan={5} className="eva-empty-cell">{completed ? t("Sin tareas completadas.", "No completed tasks.") : t("Sin tareas pendientes.", "No pending tasks.")}</td></tr>}
    {tasks.map((task) => <tr key={task.id}>
      <th scope="row"><button type="button" className="link eva-record-select" aria-pressed={selected?.id === task.id}
        onClick={() => selectTask(task.id)}>{task.customer_name}</button>
        {task.read_at !== undefined && <small>{task.read_at ? t("Leída", "Read") : t("Sin leer", "Unread")}</small>}</th>
      <td className="preserve-lines" data-label={t("Mensaje", "Message")}>{task.body}</td>
      <td data-label={t("Remitente y fecha", "Sender and date")}>{task.sender || "—"}<br />
        <time dateTime={task.created_at}>{new Date(task.created_at).toLocaleString(t("es-US", "en-US"))}</time></td>
      <td data-label={t("Vencimiento", "Due")} className={task.due_at && new Date(task.due_at) <= new Date() && !task.completed_at ? "task-overdue" : undefined}>
        {task.due_at ? new Date(task.due_at).toLocaleString(t("es-US", "en-US")) : "—"}</td>
      <td data-label={t("Acciones", "Actions")}><div className="row">
        <button type="button" className="secondary" onClick={() => selectTask(task.id)}>{t("Ver actividad", "Open activity")}</button>
        {task.attachment_path && <button className="secondary" onClick={() => void attachment(task)}>{task.attachment_name || t("Descargar adjunto", "Download attachment")}</button>}
        {!task.completed_at && <button disabled={Boolean(busy)} onClick={() => void complete(task.id)}><Icon name="done" />{t("Completar", "Complete")}</button>}
      </div></td>
    </tr>)}</tbody></table></div>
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
  </section>;
}
