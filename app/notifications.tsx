"use client";

import { Icon } from "./eva-icon";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./client";

type Task = { id: string; customer_name: string; body: string; due_at: string | null;
  created_at: string; completed_at: string | null; attachment_name: string | null; attachment_path: string | null };

export function Notifications({ company }: { company: string }) {
  const [pending, setPending] = useState<Task[]>([]);
  const [history, setHistory] = useState<Task[]>([]);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string>();
  const requestNumber = useRef(0);
  const load = useCallback(async () => {
    const request = ++requestNumber.current;
    const unique = (data: Task[]) => [...new Map(data.map((task) => [task.id, task])).values()];
    const response = await supabase!.rpc("customer_notifications_inbox", { target_company: company, show_completed: false });
    if (request !== requestNumber.current) return;
    if (response.error) setError(response.error.message);
    else setPending(unique(response.data as Task[]));
    if (completed) {
      const result = await supabase!.rpc("customer_notifications_inbox", { target_company: company, show_completed: true });
      if (request !== requestNumber.current) return;
      if (result.error) setError(result.error.message);
      else setHistory(unique(result.data as Task[]));
    }
  }, [company, completed]);

  useEffect(() => {
    void load();
    const refresh = () => { if (!document.hidden) void load(); };
    const interval = window.setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    window.addEventListener("eva-notification-change", refresh);
    return () => {
      requestNumber.current++;
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("eva-notification-change", refresh);
    };
  }, [load]);

  async function complete(id: string) {
    setBusy(id); setError("");
    try {
      const result = await supabase!.rpc("complete_customer_notification", { target_company: company, target_notification: id });
      if (result.error) throw new Error(result.error.message);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo completar la tarea.");
    } finally { setBusy(undefined); }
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
  return <details className="card notification-panel">
    <summary><Icon name="bell" /> <strong>Notificaciones</strong> <span className="notification-count">{pending.length}{pending.length === 100 ? "+" : ""} pendientes</span></summary>
    {error && <p role="alert">{error}</p>}
    <label className="inline-check"><input type="checkbox" checked={completed} onChange={(event) => setCompleted(event.target.checked)} /> Ver completadas</label>
    {!tasks.length && <p className="muted">Sin tareas {completed ? "completadas" : "pendientes"}.</p>}
    {tasks.map((task) => <article className="followup-entry" key={task.id}>
      <strong>{task.customer_name}</strong>
      <p className="preserve-lines">{task.body}</p>
      {task.due_at && <p className={new Date(task.due_at) <= new Date() && !task.completed_at ? "task-overdue" : "muted"}>
        {new Date(task.due_at) <= new Date() && !task.completed_at ? "Recordatorio vencido · " : "Recordatorio · "}
        {new Date(task.due_at).toLocaleString("es-US")}</p>}
      <div className="row">
        {task.attachment_path && <button className="secondary" onClick={() => void attachment(task)}>{task.attachment_name || "Descargar adjunto"}</button>}
        {!task.completed_at && <button disabled={Boolean(busy)} onClick={() => void complete(task.id)}><Icon name="done" />Completar mi tarea</button>}
      </div>
    </article>)}
  </details>;
}
