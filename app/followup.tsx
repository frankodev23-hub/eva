"use client";

import { usePortalText } from "./account-menu";
import { Icon } from "./eva-icon";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { api, message, supabase } from "./client";
import { schedulingIntent } from "./scheduling";

type Entry = {
  id: string; internal_id: string; author_id: string; body: string; kind: "note" | "activity";
  due_at: string | null; assignee_id: string | null; completed_at: string | null;
  attachment_path: string | null; attachment_name: string | null; created_at: string;
};
type Teammate = { user_id: string; email: string; active: boolean };
type Customer = { internal_id: string; name: string; phone?: string | null };
type CatalogMatch = Customer & { exact: boolean; score: number };

function dial(phone: string) {
  return `tel:${phone.replace(/[^+\d]/g, "")}`;
}
const BUCKET = "eva-followups";
const ATTACHMENT_TYPES = ".jpg,.jpeg,.png,.webp,.pdf,.txt,.csv,.docx,.xlsx";

async function requireData<T>(request: PromiseLike<{ data: T | null; error: { message: string } | null }>) {
  const result = await request;
  if (result.error) throw new Error(result.error.message);
  if (result.data === null) throw new Error("La operación no devolvió datos.");
  return result.data;
}

async function followupRequest(token: string, company: string, customer: string | undefined, path: string, options?: RequestInit) {
  const response = await fetch(`${api}/v1/companies/${company}/followup/${customer ? `${customer}/` : ""}${path}`, {
    ...options, headers: { ...options?.headers, Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(typeof error?.detail === "string" ? error.detail : "No se pudo completar la operación.");
  }
  return response;
}

async function finish(company: string, activity: string) {
  const done = await requireData(supabase!.rpc("complete_customer_activity", {
    target_company: company, target_activity: activity,
  }));
  if (!done) throw new Error("La actividad ya fue completada o tu cuenta no puede cerrarla.");
}

function formatDate(date: string | null) {
  return date ? new Date(date).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" }) : "";
}

export function FollowupDialog({ company, customer, token, user, canManage, initialDue, onClose, onChange, chat = false }: {
  company: string; customer?: Customer; token: string; user: string; canManage: boolean;
  initialDue?: string; chat?: boolean; onClose: () => void; onChange: (date?: string) => void;
}) {
  const t = usePortalText();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const recorder = useRef<MediaRecorder | null>(null);
  const microphone = useRef<MediaStream | null>(null);
  const recordingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alive = useRef(false);
  const uploaded = useRef<{ file: File; path: string } | undefined>(undefined);
  const [sentMessage, setSentMessage] = useState("");
  const [share, setShare] = useState(false);
  const [body, setBody] = useState("");
  const [due, setDue] = useState(initialDue || "");
  const [calendarCustomer, setCalendarCustomer] = useState("");
  const [assignee, setAssignee] = useState(user);
  const [file, setFile] = useState<File>();
  const [pendingAudio, setPendingAudio] = useState<File>();
  const [audioUrl, setAudioUrl] = useState("");
  const [audioAttempted, setAudioAttempted] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [team, setTeam] = useState<Teammate[]>([]);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const internalId = customer?.internal_id;
  const [choices, setChoices] = useState<Customer[]>([]);
  const [chosen, setChosen] = useState("");
  const draftIntent = schedulingIntent(body);

  const load = useCallback(async () => {
    const [history, people] = await Promise.all([
      internalId ? requireData<Entry[]>(supabase!.from("customer_followups").select("*")
        .eq("company_id", company).eq("internal_id", internalId)
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(page * 20, page * 20 + 20).returns<Entry[]>()) : Promise.resolve([]),
      requireData<Teammate[]>(supabase!.rpc("followup_team", { target_company: company })),
    ]);
    setEntries(history);
    setTeam(people);
  }, [company, internalId, page]);

  useEffect(() => { void load().catch((reason) => setError(message(reason))); }, [load]);
  useEffect(() => {
    alive.current = true;
    const element = dialog.current;
    if (element && !element.open) { if (chat) element.show(); else element.showModal(); }
    return () => {
      alive.current = false;
      clearTimeout(recordingTimer.current);
      if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
      microphone.current?.getTracks().forEach((track) => track.stop());
    };
  }, [chat]);

  useEffect(() => {
    if (!pendingAudio) { setAudioUrl(""); return; }
    const url = URL.createObjectURL(pendingAudio);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingAudio]);

  async function run(task: () => Promise<void>) {
    setError("");
    setStatus("");
    setBusy(true);
    try { await task(); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  async function resolveCustomer(name: string) {
    if (customer) return customer;
    const selected = choices.find((choice) => choice.internal_id === chosen);
    if (selected) return selected;
    if (!name) throw new Error("Dime el nombre del cliente. Ejemplo: llamar al cliente Dani Smith Market.");
    const results = await requireData<CatalogMatch[]>(supabase!.rpc("find_followup_customers", {
      target_company: company, customer_name: name,
    }));
    const exact = results.filter((item) => item.exact);
    const matches = exact.length ? exact : results;
    const [first, second] = matches;
    if (first && ((first.exact && !second)
      || (first.score >= 0.84 && (!second || first.score - second.score >= 0.06)))) return first;
    if (!matches.length) throw new Error(`No encontré «${name}». Usa el nombre del catálogo o abre la fila del cliente.`);
    setChoices(matches);
    setChosen("");
    throw new Error("Hay varios clientes con ese nombre. Elige el correcto y vuelve a agendar.");
  }

  async function persist(text: string, form?: HTMLFormElement) {
    const note = text.trim();
    const intent = schedulingIntent(note);
    if (!customer && !intent && !(initialDue && calendarCustomer.trim())) {
      throw new Error("Indica qué quieres agendar y el nombre del cliente.");
    }
    const date = due ? new Date(due) : intent?.due;
    if ((intent || due) && (!date || !Number.isFinite(date.getTime()) || date <= new Date())) {
      throw new Error("La fecha indicada no es válida o ya pasó. Elige otra en Programar en el calendario.");
    }
    const target = await resolveCustomer(calendarCustomer.trim() || intent?.customer || "");
    const targetId = target.internal_id;
    let path: string | null = null;
    if (file) {
      if (file.name.length > 255) throw new Error("El nombre del adjunto supera 255 caracteres.");
      if (file.size > 10 * 1024 * 1024) throw new Error("El adjunto supera 10 MB.");
      if (uploaded.current?.file !== file) {
        const destination = `${company}/${targetId}/${user}/${crypto.randomUUID()}`;
        await requireData(supabase!.storage.from(BUCKET).upload(destination, file, { upsert: false }));
        uploaded.current = { file, path: destination };
      }
      path = uploaded.current.path;
    }
    const payload = {
      target_company: company, target_customer: targetId, note_body: note,
      file_path: path, file_name: file?.name || null,
    };
    let delivered: number | null = null;
    if (share) {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([payload, due])));
      const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const storageKey = `eva:pending-notification:${user}:${hash}`;
      const stored = sessionStorage.getItem(storageKey);
      const attempt: { id: string; due: string | null } = stored
        ? JSON.parse(stored)
        : { id: crypto.randomUUID(), due: date?.toISOString() ?? null };
      sessionStorage.setItem(storageKey, JSON.stringify(attempt));
      delivered = await requireData<number>(supabase!.rpc("share_customer_notification_once", {
        ...payload, reminder_due: attempt.due, request_id: attempt.id,
      }));
      sessionStorage.removeItem(storageKey);
    }
    if (!share) await requireData(supabase!.rpc("save_customer_followup", {
      ...payload, activity_due: date?.toISOString() ?? null, activity_assignee: date ? assignee : null,
    }));
    if (share) window.dispatchEvent(new Event("eva-notification-change"));
    form?.reset();
    uploaded.current = undefined;
    if (chat) setSentMessage(note);
    setBody(""); setDue(initialDue || ""); setCalendarCustomer(""); setAssignee(user); setFile(undefined); setChoices([]); setChosen("");
    setStatus(delivered !== null ? `Aviso enviado a ${delivered} personas. Cada destinatario tiene su propia tarea.` : date ? `Agendado · ${target.name} · ${formatDate(date.toISOString())}${target.phone ? ` · ${target.phone}` : ""}.` : "Seguimiento guardado.");
    onChange(date?.toISOString());
    if (internalId) {
      if (page === 0) await load();
      else setPage(0);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    void run(() => persist(body, form));
  }

  async function startRecording() {
    setError("");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        throw new Error("El micrófono requiere HTTPS o localhost y un navegador compatible.");
      }
      setBusy(true);
      setStatus("");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      microphone.current = stream;
      setPendingAudio(undefined);
      setAudioAttempted(false);
      const media = new MediaRecorder(stream);
      recorder.current = media;
      const chunks: Blob[] = [];
      const startedAt = performance.now();
      media.onerror = () => {
        setError("El navegador no pudo grabar. Revisa el micrófono seleccionado.");
      };
      media.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
      media.onstop = () => {
        clearTimeout(recordingTimer.current);
        stream.getTracks().forEach((track) => track.stop());
        if (!alive.current) return;
        setRecording(false);
        if (performance.now() - startedAt < 800) {
          setError("La grabación fue demasiado breve. Graba una frase completa.");
          return;
        }
        if (!chunks.length) { setError("La grabación quedó vacía."); return; }
        const mime = (media.mimeType || chunks[0].type || "audio/webm").split(";")[0];
        const extension = mime.includes("mp4") ? "mp4" : mime.includes("ogg") ? "ogg" : "webm";
        const audio = new File(chunks, `eva.${extension}`, { type: mime });
        setPendingAudio(audio);
        setStatus("Escucha la grabación y pulsa Transcribir audio.");
      };
      media.start();
      setRecording(true);
      recordingTimer.current = setTimeout(() => { if (media.state === "recording") media.stop(); }, 180_000);
    } catch (reason) {
      microphone.current?.getTracks().forEach((track) => track.stop());
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  async function transcribeAudio(audio: File) {
    setAudioAttempted(true);
    await run(async () => {
      if (!audio.size || audio.size > 10 * 1024 * 1024) throw new Error("Selecciona un audio de hasta 10 MB.");
      const upload = new FormData();
      upload.append("file", audio);
      const response = await followupRequest(token, company, internalId, "transcribe", { method: "POST", body: upload });
      const { text } = await response.json();
      const transcript = [body.trim(), text].filter(Boolean).join("\n").slice(0, 12000);
      setBody(transcript);
      setChoices([]); setChosen("");
      setPendingAudio(undefined);
      setAudioAttempted(false);
      if (!share && !body.trim() && !file && schedulingIntent(transcript)) {
        await persist(transcript);
      } else {
        setStatus("Dictado transcrito. Revisa el texto antes de guardar.");
      }
    });
  }

  async function download(report: "xlsx" | "docx") {
    await run(async () => {
      const response = await followupRequest(token, company, internalId, `report/${report}`);
      downloadBlob(await response.blob(), `EVA-seguimiento-${internalId}.${report}`);
    });
  }

  async function attachment(entry: Entry) {
    if (!entry.attachment_path) return;
    const blob = await requireData(supabase!.storage.from(BUCKET).download(entry.attachment_path));
    downloadBlob(blob, entry.attachment_name || "adjunto");
  }

  const person = (id: string | null) => team.find((item) => item.user_id === id)?.email || "Empleado";
  return <dialog ref={dialog} className={`customer-dialog followup-dialog${chat ? " eva-chat-window" : ""}`} onKeyDown={(event) => { if (chat && event.key === "Escape") dialog.current?.close(); }} aria-labelledby={title} onClose={onClose}>
    <div className="dialog-title">
      <div><h2 id={title}>{chat && <img className="executive-assistant-mark" src="/eva-mark.svg" width={24} height={24} alt="" />}Hablar con EVA</h2>
        {customer && <p className="muted">{customer.name} · {internalId}
          {customer.phone && <> · <a href={dial(customer.phone)}>{customer.phone}</a></>}
        </p>}
      </div>
      <button className="secondary" onClick={() => dialog.current?.close()}><Icon name="close" />Cerrar</button>
    </div>
    {chat && <p className="eva-chat-bubble">{t("Hola, soy EVA. ¿Qué quieres registrar o programar?", "Hi, I’m EVA. What would you like to record or schedule?")}</p>}
    {error && <p role="alert">{error}</p>}
    {chat && sentMessage && <p className="eva-chat-user">{sentMessage}</p>}
    {status && <p className={chat ? "eva-chat-bubble" : undefined} role="status">{status}</p>}
    <form className="stack" onSubmit={save}>
      {customer && <label className="inline-check"><input type="checkbox" checked={share} disabled={busy || recording}
        onChange={(event) => setShare(event.target.checked)} /> Notificación compartida</label>}
      <label>{customer ? "Seguimiento" : "¿Qué quieres agendar?"}<textarea value={body} onChange={(event) => {
        setBody(event.target.value); setChoices([]); setChosen("");
      }} maxLength={12000} rows={4}
        placeholder={initialDue ? "Ej. Revisar saldo con el cliente" : customer ? "Llamar al cliente a la una de la tarde" : "Llamar al cliente Dani Smith Market"} /></label>
      {initialDue && !customer && <label>Buscar cliente por nombre
        <input value={calendarCustomer} onChange={(event) => {
          setCalendarCustomer(event.target.value); setChoices([]); setChosen("");
        }} placeholder="Ej. Bravo Supermarket Paterson" />
      </label>}
      {choices.length > 0 && <label>Cliente<select value={chosen} onChange={(event) => setChosen(event.target.value)} required>
        <option value="">Selecciona el cliente</option>
        {choices.map((choice) => <option key={choice.internal_id} value={choice.internal_id}>
          {choice.name} · {choice.phone || choice.internal_id}
        </option>)}
      </select></label>}
      <div className="row">
        <button type="button" className="secondary" disabled={busy}
          onClick={() => recording ? recorder.current?.stop() : void startRecording()}>
          {recording ? "Detener grabación" : "Grabar voz"}
        </button>
        <label>Cargar audio<input type="file" accept=".webm,.mp4,.m4a,.mp3,.ogg,.wav,.flac"
          disabled={busy || recording} onChange={(event) => {
            setError(""); setStatus(""); setAudioAttempted(false);
            setPendingAudio(event.target.files?.[0]);
          }} /></label>
        {customer && <label>Foto o documento<input type="file" accept={ATTACHMENT_TYPES} disabled={busy || recording}
          onChange={(event) => setFile(event.target.files?.[0])} /></label>}
      </div>
      {pendingAudio && audioUrl && !recording && <div className="row" key={audioUrl}>
        <audio controls src={audioUrl} aria-label="Escuchar audio antes de transcribir" />
        <button type="button" className="secondary" disabled={busy} onClick={() => void transcribeAudio(pendingAudio)}>
          {audioAttempted ? "Reintentar transcripción" : "Transcribir audio"}
        </button>
      </div>}
      <details open={initialDue ? true : undefined}>
        <summary>{share ? "Fecha del recordatorio" : "Programar en el calendario"}</summary>
        <div className="row">
          <label>Fecha y hora<input type="datetime-local" value={due} onChange={(event) => setDue(event.target.value)} /></label>
          {!share && <label>Asignar a<select value={assignee} onChange={(event) => setAssignee(event.target.value)}>
            <option value={user}>A mí</option>
            {team.filter((item) => item.active && item.user_id !== user).map((item) =>
              <option key={item.user_id} value={item.user_id}>{item.email}</option>)}
          </select></label>}
        </div>
      </details>
      <div className="row"><button disabled={busy || recording || (!body.trim() && (!file || (Boolean(due) && !share)))}>
        {share ? "Enviar notificación" : due || draftIntent || !customer ? "Agendar" : "Guardar seguimiento"}
      </button></div>
    </form>
    {customer && <section className="catalog-block">
      <div className="row followup-heading"><h3>Historial del cliente</h3>
        <button className="secondary" disabled={busy || recording} onClick={() => void download("xlsx")}><Icon name="download" />Exportar Excel</button>
        <button className="secondary" disabled={busy || recording} onClick={() => void download("docx")}><Icon name="download" />Exportar Word</button>
      </div>
      {entries.length === 0 && <p className="muted">Sin seguimiento registrado.</p>}
      {entries.slice(0, 20).map((entry) => <article className="followup-entry" key={entry.id}>
        <small>{person(entry.author_id)} · {formatDate(entry.created_at)}</small>
        {entry.body && <p className="preserve-lines">{entry.body}</p>}
        {entry.due_at && <p>{entry.completed_at ? "Completada" : "Programada"} · {formatDate(entry.due_at)} · {person(entry.assignee_id)}</p>}
        {entry.attachment_name && <button className="link" disabled={busy || recording} onClick={() => void run(() => attachment(entry))}>{entry.attachment_name}</button>}
        {entry.kind === "note" && (canManage || entry.author_id === user) && schedulingIntent(entry.body)?.due &&
          <button className="secondary" disabled={busy || recording} onClick={() => void run(async () => {
            const date = schedulingIntent(entry.body)?.due;
            if (!date) throw new Error("La nota ya no indica una fecha disponible.");
            const done = await requireData(supabase!.rpc("schedule_followup_note", {
              target_company: company, target_note: entry.id, activity_due: date.toISOString(),
            }));
            if (!done) throw new Error("La nota ya está agendada o tu cuenta no puede editarla.");
            await load(); onChange(date.toISOString()); setStatus(`Actividad agendada · ${formatDate(date.toISOString())}.`);
          })}><Icon name="calendar" />Agendar esta nota</button>}
        {entry.due_at && !entry.completed_at && (canManage || [entry.author_id, entry.assignee_id].includes(user)) &&
          <button className="secondary" disabled={busy || recording} onClick={() => void run(async () => {
            await finish(company, entry.id); await load(); onChange(); setStatus("Actividad completada.");
          })}><Icon name="done" />Completar actividad</button>}
      </article>)}
      {(page > 0 || entries.length > 20) && <div className="row">
        <button className="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}><Icon name="left" />Anterior</button>
        <button className="secondary" disabled={entries.length <= 20} onClick={() => setPage(page + 1)}><Icon name="right" />Siguiente</button>
      </div>}
    </section>}
    {customer && <form className="catalog-block stack" onSubmit={(event) => {
      event.preventDefault();
      void run(async () => {
        setAnswer("");
        const response = await followupRequest(token, company, internalId, "consult", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question }),
        });
        setAnswer((await response.json()).text);
      });
    }}>
      <label>Consultar a EVA sobre el historial
        <input value={question} onChange={(event) => setQuestion(event.target.value)} minLength={3} maxLength={1600}
          placeholder="¿Qué debo confirmar antes de llamar?" required />
      </label>
      <div className="row"><button disabled={busy || recording}><Icon name="search" />Consultar</button></div>
      {answer && <p className="preserve-lines" role="status">{answer}</p>}
    </form>}
  </dialog>;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function localMonth(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function localDay(date: Date) {
  return `${localMonth(date)}-${String(date.getDate()).padStart(2, "0")}`;
}

function newEventTime(day: string) {
  const date = new Date(`${day}T09:00`);
  const now = new Date();
  if (localDay(now) === day && date <= now) {
    date.setTime(Math.ceil((now.getTime() + 1) / 900_000) * 900_000);
  }
  return `${localDay(date)}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function FollowupCalendar({ company, user, canManage, revision, agendaDate, onOpen, onCreate }: {
  company: string; user: string; canManage: boolean; revision: number; agendaDate?: string; onOpen: (customer: Customer) => void; onCreate: (date: string) => void;
}) {
  const [month, setMonth] = useState(() => localMonth(new Date()));
  const [day, setDay] = useState(() => localDay(new Date()));
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [mine, setMine] = useState(false);
  const [showsDue, setShowsDue] = useState(false);
  const [scheduled, setScheduled] = useState<Entry[]>([]);
  const [contacts, setContacts] = useState<Customer[]>([]);
  const [due, setDue] = useState<Entry[]>([]);
  const [dueCount, setDueCount] = useState(0);
  const [team, setTeam] = useState<Teammate[]>([]);
  const [error, setError] = useState("");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!agendaDate) return;
    setOpen(true);
    setShowsDue(false);
    setMonth(localMonth(new Date(agendaDate)));
    setDay(localDay(new Date(agendaDate)));
    setPage(0);
  }, [agendaDate]);

  const load = useCallback(async () => {
    const pending = supabase!.from("customer_followups").select("*", { count: "exact" })
      .eq("company_id", company).eq("kind", "activity").eq("assignee_id", user)
      .is("completed_at", null).lte("due_at", new Date().toISOString())
      .order("due_at").range(showsDue ? page * 20 : 0, showsDue ? page * 20 + 19 : 0);
    const reminders = await pending;
    if (reminders.error) throw new Error(reminders.error.message);
    setDueCount(reminders.count ?? 0);
    setDue(reminders.data ?? []);
    if (!open || showsDue) return;
    const start = new Date(`${month}-01T00:00:00`);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
    const selected = new Date(`${day}T00:00:00`);
    const nextDay = new Date(selected.getFullYear(), selected.getMonth(), selected.getDate() + 1);
    let agenda = supabase!.from("customer_followups").select("*")
      .eq("company_id", company).eq("kind", "activity")
      .gte("due_at", selected.toISOString()).lt("due_at", nextDay.toISOString());
    if (mine) agenda = agenda.eq("assignee_id", user);
    const [records, totals] = await Promise.all([
      requireData<Entry[]>(agenda.order("due_at").order("id")
        .range(page * 20, page * 20 + 20).returns<Entry[]>()),
      requireData<{ event_day: string; event_count: number }[]>(supabase!.rpc("followup_month_counts", {
        target_company: company, range_start: start.toISOString(), range_end: end.toISOString(),
        browser_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, only_mine: mine,
      })),
    ]);
    setScheduled(records);
    setCounts(Object.fromEntries(totals.map((total) => [total.event_day, Number(total.event_count)])));
  }, [company, day, mine, month, open, page, showsDue, user]);

  useEffect(() => {
    const refresh = () => void load().catch((reason) => setError(message(reason)));
    refresh();
    const timer = setInterval(refresh, 30_000);
    return () => clearInterval(timer);
  }, [load, revision]);

  useEffect(() => {
    if (open) void requireData<Teammate[]>(supabase!.rpc("followup_team", { target_company: company }))
      .then(setTeam).catch((reason) => setError(message(reason)));
  }, [company, open]);

  const visible = showsDue ? due : scheduled;
  useEffect(() => {
    const ids = [...new Set(visible.map((item) => item.internal_id))];
    let active = true;
    if (ids.length === 0) { setContacts([]); return; }
    void requireData<Customer[]>(supabase!.rpc("followup_customer_contacts", {
      target_company: company, customer_ids: ids,
    })).then((result) => { if (active) setContacts(result); })
      .catch((reason) => { if (active) setError(message(reason)); });
    return () => { active = false; };
  }, [company, visible]);

  async function complete(id: string) {
    setBusy(true); setError("");
    try { await finish(company, id); await load(); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  const first = new Date(`${month}-01T00:00:00`);
  const leading = (first.getDay() + 6) % 7;
  const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const dates = Array.from({ length: Math.ceil((leading + lastDay) / 7) * 7 }, (_, index) =>
    new Date(first.getFullYear(), first.getMonth(), index - leading + 1));
  const today = localDay(new Date());

  function moveMonth(offset: number) {
    const target = new Date(first.getFullYear(), first.getMonth() + offset, 1);
    setMonth(localMonth(target)); setDay(localDay(target)); setPage(0);
  }

  const list = showsDue ? due : scheduled.slice(0, 20);
  const next = showsDue ? (page + 1) * 20 < dueCount : scheduled.length > 20;
  return <section className="card eva-followup-calendar" aria-label="Calendario de seguimiento">
    <div className="row followup-heading">
      <h2><Icon name="calendar" /> Seguimiento</h2>
      <button className="secondary" aria-label={open ? "Ocultar calendario" : "Ver calendario"} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? "close" : "calendar"} />
      </button>
    </div>
    <p className="eva-calendar-status" role="status"><Icon name="bell" /> {dueCount ? `${dueCount} recordatorios pendientes` : "Sin recordatorios pendientes"}</p>
    {error && <p role="alert">{error}</p>}
    {open && <>
      <div className="eva-calendar-options">
        <label><Icon name="view" /><select aria-label="Vista" value={showsDue ? "due" : "month"} onChange={(event) => {
          setShowsDue(event.target.value === "due"); setPage(0);
        }}><option value="month">Mes</option><option value="due">Pendientes</option></select></label>
        {!showsDue && <label className="inline-check"><input type="checkbox" checked={mine} onChange={(event) => {
          setMine(event.target.checked); setPage(0);
        }} /> Mis actividades</label>}
      </div>
      {!showsDue && <>
        <div className="calendar-month-heading">
          <button type="button" className="secondary" aria-label="Mes anterior" onClick={() => moveMonth(-1)}><Icon name="left" /></button>
          <strong>{first.toLocaleDateString("es", { month: "long", year: "numeric" })}</strong>
          <button type="button" className="secondary" aria-label="Mes siguiente" onClick={() => moveMonth(1)}><Icon name="right" /></button>
        </div>
        <div className="calendar-grid">
          {["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((label) => <span className="calendar-weekday" key={label}>{label}</span>)}
          {dates.map((date) => {
            const key = localDay(date);
            return <button type="button" key={key} className="calendar-day"
              data-outside={localMonth(date) !== month} aria-pressed={key === day}
              aria-current={key === today ? "date" : undefined}
              aria-label={`${date.toLocaleDateString("es", { dateStyle: "full" })}, ${counts[key] || 0} eventos`}
              onClick={() => { setMonth(localMonth(date)); setDay(key); setPage(0); }}>
              <span>{date.getDate()}</span>{counts[key] > 0 && <small>{counts[key]}</small>}
            </button>;
          })}
        </div>
        <div className="row calendar-day-heading">
          <strong>{new Date(`${day}T12:00:00`).toLocaleDateString("es", { dateStyle: "medium" })}</strong>
          <button onClick={() => onCreate(newEventTime(day))}><Icon name="plus" />Nuevo evento</button>
        </div>
      </>}
      {list.length === 0 && <p className="muted">Sin actividades en esta vista.</p>}
      {list.map((item) => {
        const contact = contacts.find(({ internal_id }) => internal_id === item.internal_id);
        return <article className="followup-entry" key={item.id}>
        <strong>{formatDate(item.due_at)}</strong>
        {" · "}{team.find(({ user_id }) => user_id === item.assignee_id)?.email || "Empleado"}
        {" · "}{item.completed_at ? "Completada" : "Pendiente"}
        <p><strong>{contact?.name || `Cliente ${item.internal_id}`}</strong>
          {contact?.phone && <> · <a href={dial(contact.phone)}>{contact.phone}</a></>}
        </p>
        <p className="preserve-lines">{item.body}</p>
        <div className="row">
          <button className="link" onClick={() => onOpen(contact || { internal_id: item.internal_id, name: "Cliente" })}>
            Ver seguimiento
          </button>
          {!item.completed_at && (canManage || [item.author_id, item.assignee_id].includes(user)) &&
            <button className="secondary" disabled={busy} onClick={() => void complete(item.id)}><Icon name="done" />Completar actividad</button>}
        </div>
      </article>; })}
      {(page > 0 || next) && <div className="row">
        <button className="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}><Icon name="left" />Anterior</button>
        <button className="secondary" disabled={!next} onClick={() => setPage(page + 1)}><Icon name="right" />Siguiente</button>
      </div>}
    </>}
  </section>;
}
