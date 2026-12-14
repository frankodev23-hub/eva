"use client";

import { AudioLines, Bell, CalendarDays, Camera, Check, ChevronDown, ChevronLeft, ChevronRight, Download, Ellipsis, LoaderCircle, MessageSquare, Mic, Paperclip, Plus, Search, Square, X } from "lucide-react";
import { enUS, es } from "react-day-picker/locale";
import { ActionTooltip } from "./ui/action-tooltip";
import { DatePicker } from "./ui/date-picker";
import { RecordPagination } from "./ui/record-pagination";
import { Badge } from "./ui/shadcn/badge";
import { Button } from "./ui/shadcn/button";
import { Calendar } from "./ui/shadcn/calendar";
import { Card } from "./ui/shadcn/card";
import { Checkbox } from "./ui/shadcn/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/shadcn/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/shadcn/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/shadcn/dropdown-menu";
import { Field, FieldLabel } from "./ui/shadcn/field";
import { Input } from "./ui/shadcn/input";
import { Label } from "./ui/shadcn/label";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/shadcn/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { Separator } from "./ui/shadcn/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "./ui/shadcn/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/shadcn/tabs";
import { Textarea } from "./ui/shadcn/textarea";
import { useIsMobile } from "./ui/shadcn/use-mobile";
import { usePortalText } from "./account-menu";
import { Icon } from "./eva-icon";
import { Switch } from "./ui/shadcn/switch";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ChangeEvent } from "react";
import { api, message, supabase } from "./client";
import { schedulingIntent } from "./scheduling";

type Entry = {
  id: string; internal_id: string; author_id: string; body: string; kind: "note" | "activity";
  due_at: string | null; assignee_id: string | null; completed_at: string | null;
  shared_notification?: boolean; attachment_path: string | null; attachment_name: string | null; created_at: string;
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
  const formId = useId();
  const mobile = useIsMobile();
  const mobileTitle = useRef<HTMLHeadingElement>(null);
  const [opener] = useState(() => typeof document==="undefined" ? null : document.activeElement);
  const [tab,setTab] = useState("followup");
  const audioInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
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
    return () => {
      alive.current = false;
      clearTimeout(recordingTimer.current);
      if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
      microphone.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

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
  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const next = event.currentTarget.files?.[0];
    if (next) setFile(next);
    event.currentTarget.value = "";
  }
  const busyInput = busy || recording;
  const locale = t("es","en");
  const title = t("Hablar con EVA","Talk to EVA");
  const name = customer?.name;
  const content = <Tabs value={tab} onValueChange={setTab} className="min-h-0 gap-0 overflow-hidden">
    {customer && <div className="shrink-0 px-3 py-2 sm:px-4">
      <TabsList className="grid h-10 w-full grid-cols-2" aria-label={t("Secciones de seguimiento","Follow-up sections")}>
        <TabsTrigger value="followup">{t("Seguimiento","Follow-up")}</TabsTrigger>
        <TabsTrigger value="history">{t("Historial","History")}</TabsTrigger>
      </TabsList>
    </div>}
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 sm:px-4">
      {error && <p role="alert" className="mb-2 text-sm text-destructive">{error}</p>}
      {status && <p role="status" className="mb-2 text-sm text-muted-foreground">{status}</p>}
      <TabsContent value="followup">
        {chat && <p className="m-0 mb-2 text-sm text-muted-foreground">{t("¿Qué quieres registrar o programar?","What would you like to record or schedule?")}</p>}
        {chat && sentMessage && <p className="m-0 mb-3 whitespace-pre-wrap break-words rounded-md bg-muted p-2 text-sm">{sentMessage}</p>}
        <form id={formId} data-slot="followup-form" className="grid min-w-0 gap-3" onSubmit={save}>
          <Field>
            <FieldLabel htmlFor={formId+"-body"}>{customer ? t("Instrucciones o comentarios","Instructions or comments") : t("¿Qué quieres agendar?","What would you like to schedule?")}</FieldLabel>
            <Textarea id={formId+"-body"} value={body} onChange={(event)=>{setBody(event.target.value);setChoices([]);setChosen("");}}
              maxLength={12000} rows={3} className="min-h-18 resize-y [font-family:inherit]"
              placeholder={customer ? t("Ej. Revisar saldo con el cliente","For example, review this customer’s balance") : t("Ej. Llamar al cliente mañana a la una","For example, call the customer tomorrow at one")} />
          </Field>
          {initialDue && !customer && <Field><FieldLabel htmlFor={formId+"-customer"}>{t("Buscar cliente por nombre","Search by customer name")}</FieldLabel>
            <Input id={formId+"-customer"} value={calendarCustomer} onChange={(event)=>{setCalendarCustomer(event.target.value);setChoices([]);setChosen("");}} />
          </Field>}
          {!!choices.length && <Field><FieldLabel htmlFor={formId+"-choice"}>{t("Cliente","Customer")}</FieldLabel>
            <Select value={chosen} onValueChange={setChosen} required><SelectTrigger id={formId+"-choice"} className="w-full"><SelectValue placeholder={t("Selecciona el cliente","Select customer")} /></SelectTrigger>
              <SelectContent>{choices.map((choice)=><SelectItem key={choice.internal_id} value={choice.internal_id}>{choice.name}{choice.phone ? " · "+choice.phone : ""}</SelectItem>)}</SelectContent>
            </Select>
          </Field>}
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("Multimedia y adjuntos","Media and attachments")}>
            <input type="file" ref={audioInput} accept=".webm,.mp4,.m4a,.mp3,.ogg,.wav,.flac" hidden onChange={(event)=>{
              setError("");setStatus("");setAudioAttempted(false);setPendingAudio(event.currentTarget.files?.[0]);event.currentTarget.value="";
            }} />
            {customer && <>
              <input type="file" ref={photoInput} accept="image/jpeg,image/png,image/webp" capture="environment" hidden onChange={chooseFile} />
              <input type="file" ref={fileInput} accept={ATTACHMENT_TYPES} hidden onChange={chooseFile} />
            </>}
            <ActionTooltip label={recording?t("Detener grabación","Stop recording"):t("Grabar voz","Record voice")}>
              <Button type="button" variant={recording?"destructive":"outline"} size="icon" className="size-11 border-border"
                aria-label={recording?t("Detener grabación","Stop recording"):t("Grabar voz","Record voice")} disabled={busy}
                onClick={()=>recording?recorder.current?.stop():void startRecording()}>{recording?<Square />:<Mic />}</Button>
            </ActionTooltip>
            <ActionTooltip label={t("Cargar audio","Upload audio")}><Button type="button" variant="outline" size="icon" className="size-11 border-border"
              aria-label={t("Cargar audio","Upload audio")} disabled={busyInput} onClick={()=>audioInput.current?.click()}><AudioLines /></Button></ActionTooltip>
            {customer && <>
              <ActionTooltip label={t("Tomar foto","Take photo")}><Button type="button" variant="outline" size="icon" className="size-11 border-border"
                aria-label={t("Tomar foto","Take photo")} disabled={busyInput} onClick={()=>photoInput.current?.click()}><Camera /></Button></ActionTooltip>
              <ActionTooltip label={t("Adjuntar documento","Attach document")}><Button type="button" variant="outline" size="icon" className="size-11 border-border"
                aria-label={t("Adjuntar documento","Attach document")} disabled={busyInput} onClick={()=>fileInput.current?.click()}><Paperclip /></Button></ActionTooltip>
            </>}
          </div>
          {pendingAudio && audioUrl && !recording && <div className="grid min-w-0 gap-2 rounded-md border border-border p-2">
            <FollowupAttachment name={pendingAudio.name} disabled={busy} onRemove={()=>{setPendingAudio(undefined);setAudioAttempted(false);}} />
            <audio className="w-full min-w-0" controls src={audioUrl} aria-label={t("Escuchar audio antes de transcribir","Preview audio before transcribing")} />
            <Button type="button" variant="outline" size="sm" className="w-fit border-border" disabled={busy} onClick={()=>void transcribeAudio(pendingAudio)}>
              {audioAttempted?t("Reintentar transcripción","Retry transcription"):t("Transcribir audio","Transcribe audio")}
            </Button>
          </div>}
          {file && <div className="rounded-md border border-border px-2"><FollowupAttachment name={file.name} disabled={busyInput} onRemove={()=>setFile(undefined)} /></div>}
          {customer && <div className="flex min-h-10 items-center gap-2">
            <Checkbox id={formId+"-share"} checked={share} disabled={busyInput} onCheckedChange={(value)=>setShare(value===true)} />
            <Label htmlFor={formId+"-share"}>{t("Notificación compartida","Shared notification")}</Label>
          </div>}
          <Collapsible defaultOpen={Boolean(initialDue)} className="border-t border-border pt-1">
            <CollapsibleTrigger asChild><Button type="button" variant="ghost" className="group min-h-10 w-full justify-between gap-2 border-0 bg-transparent px-0 text-foreground">
              <CalendarDays />{t("Programar recordatorio","Schedule reminder")}
              <ChevronDown className="ml-auto group-data-[state=open]:rotate-180" />
            </Button></CollapsibleTrigger>
            <CollapsibleContent className="grid gap-3 pb-2">
              <div className="flex flex-wrap items-end gap-2">
                <DatePicker value={due.slice(0,10)} label={t("Fecha del recordatorio","Reminder date")}
                  onChange={(date)=>setDue(date+"T"+(due.slice(11,16)||"09:00"))} disabled={busyInput} />
                {due && <><TimeSelect id={formId+"-hours"} label={t("Hora","Hour")} value={due.slice(11,13)} count={24}
                  onChange={(value)=>setDue(due.slice(0,11)+value+due.slice(13,16))} />
                  <TimeSelect id={formId+"-minutes"} label={t("Minutos","Minutes")} value={due.slice(14,16)} count={60}
                    onChange={(value)=>setDue(due.slice(0,14)+value)} />
                  <Button type="button" variant="ghost" size="sm" className="border-0 bg-transparent text-foreground" onClick={()=>setDue("")}>{t("Quitar fecha","Clear date")}</Button></>}
              </div>
              {!share && <Field><FieldLabel htmlFor={formId+"-assignee"}>{t("Asignar a","Assign to")}</FieldLabel>
                <Select value={assignee} onValueChange={setAssignee}><SelectTrigger id={formId+"-assignee"} className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value={user}>{t("A mí","Me")}</SelectItem>
                    {team.filter((item)=>item.active && item.user_id!==user).map((item)=><SelectItem key={item.user_id} value={item.user_id}>{item.email}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>}
            </CollapsibleContent>
          </Collapsible>
        </form>
      </TabsContent>
      {customer && <TabsContent value="history" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="m-0 text-sm font-semibold">{t("Historial del cliente","Customer history")}</h3>
          <DropdownMenu><DropdownMenuTrigger asChild><Button type="button" size="sm" variant="outline" className="border-border" disabled={busyInput}><Download />{t("Exportar","Export")}<ChevronDown /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={()=>void download("xlsx")}>{t("Exportar Excel","Export Excel")}</DropdownMenuItem>
              <DropdownMenuItem onSelect={()=>void download("docx")}>{t("Exportar Word","Export Word")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {entries.length===0 && <p className="text-sm text-muted-foreground">{t("Sin seguimiento registrado.","No follow-up recorded.")}</p>}
        <ol className="m-0 list-none divide-y divide-border p-0">
          {entries.slice(0,20).map((entry)=><li key={entry.id} className="space-y-1 py-2">
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
              <span className="min-w-0 break-all">{person(entry.author_id)}</span>
              <time dateTime={entry.created_at}>{formatDate(entry.created_at)}</time>
            </div>
            {entry.body && <p className="m-0 whitespace-pre-wrap break-words text-sm">{entry.body}</p>}
            {entry.due_at && <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
              <Badge variant="outline" data-tone={entry.completed_at?"success":"info"}>{entry.completed_at?t("Completada","Completed"):t("Programada","Scheduled")}</Badge>
              {formatDate(entry.due_at)} · {person(entry.assignee_id)}
            </div>}
            <div className="flex flex-wrap gap-1">
              {entry.attachment_name && <Button type="button" variant="link" size="sm" className="h-auto max-w-full whitespace-normal break-all border-0 bg-transparent px-0"
                disabled={busyInput} onClick={()=>void run(()=>attachment(entry))}><Paperclip />{entry.attachment_name}</Button>}
              {entry.kind==="note" && (canManage || entry.author_id===user) && schedulingIntent(entry.body)?.due &&
                <Button type="button" variant="outline" size="sm" className="border-border" disabled={busyInput} onClick={()=>void run(async()=>{
                  const date=schedulingIntent(entry.body)?.due;
                  if (!date) throw new Error("La nota ya no indica una fecha disponible.");
                  const done=await requireData(supabase!.rpc("schedule_followup_note",{target_company:company,target_note:entry.id,activity_due:date.toISOString()}));
                  if (!done) throw new Error("La nota ya está agendada o tu cuenta no puede editarla.");
                  await load();onChange(date.toISOString());setStatus(`Actividad agendada · ${formatDate(date.toISOString())}.`);
                })}><CalendarDays />{t("Agendar esta nota","Schedule this note")}</Button>}
              {entry.due_at && !entry.completed_at && (canManage || [entry.author_id,entry.assignee_id].includes(user)) &&
                <Button type="button" variant="outline" size="sm" className="border-border" disabled={busyInput} onClick={()=>void run(async()=>{
                  await finish(company,entry.id);await load();onChange();setStatus("Actividad completada.");
                })}><Check />{t("Completar actividad","Complete activity")}</Button>}
            </div>
          </li>)}
        </ol>
        {(page>0 || entries.length>20) && <RecordPagination page={page} hasNext={entries.length>20} busy={busyInput} onChange={setPage} />}
        <Separator />
        <form data-slot="followup-consult" className="grid gap-2" onSubmit={(event)=>{
          event.preventDefault();void run(async()=>{
            setAnswer("");
            const response=await followupRequest(token,company,internalId,"consult",{
              method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({question}),
            });
            setAnswer((await response.json()).text);
          });
        }}>
          <Field><FieldLabel htmlFor={formId+"-question"}>{t("Consultar a EVA sobre el historial","Ask EVA about this history")}</FieldLabel>
            <Input id={formId+"-question"} value={question} onChange={(event)=>setQuestion(event.target.value)} minLength={3} maxLength={1600} required />
          </Field>
          <Button type="submit" variant="outline" size="sm" className="w-fit border-border" disabled={busyInput}><Search />{t("Consultar","Ask")}</Button>
          {answer && <p className="m-0 whitespace-pre-wrap break-words text-sm" role="status">{answer}</p>}
        </form>
      </TabsContent>}
    </div>
    {tab==="followup" && <footer className="flex shrink-0 justify-end border-t border-border bg-background px-3 pt-2.5 pb-[max(.75rem,env(safe-area-inset-bottom))] sm:px-4">
      <Button type="submit" form={formId} className="min-h-11 border-0" disabled={busyInput || (!body.trim() && (!file || (Boolean(due) && !share)))}>
        {busy && <LoaderCircle className="motion-safe:animate-spin" />}
        {share?t("Enviar notificación","Send notification"):due || draftIntent || !customer?t("Agendar","Schedule"):t("Guardar seguimiento","Save follow-up")}
      </Button>
    </footer>}
  </Tabs>;
  const identity = name ? <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
    <strong className="break-words font-medium text-foreground">{name}</strong>
    {customer?.phone && <a href={dial(customer.phone)} className="text-muted-foreground underline-offset-4 hover:underline">{customer.phone}</a>}
  </span> : null;
  const focusTitle = (event: Event) => {
    event.preventDefault();
    mobileTitle.current?.focus();
  };
  const restoreFocus = (event: Event) => {
    if (opener instanceof HTMLElement && opener.isConnected) {
      event.preventDefault();
      opener.focus();
    }
  };
  const onOpenChange = (open: boolean) => { if (!open) onClose(); };
  return mobile ? <Sheet open onOpenChange={onOpenChange}>
    <SheetContent side="bottom" closeLabel={t("Cerrar","Close")} onOpenAutoFocus={focusTitle} onCloseAutoFocus={restoreFocus}
      className="max-h-[calc(100dvh-env(safe-area-inset-top)-.5rem)] gap-0 overflow-hidden rounded-t-xl border-border">
      <SheetHeader className="shrink-0 border-b border-border py-3 pr-16 text-left">
        <SheetTitle ref={mobileTitle} tabIndex={-1} className="m-0 text-base outline-none">{title}</SheetTitle>
        <SheetDescription className={identity?"m-0":"sr-only"}>{identity || (locale==="es"?"Seguimiento y agenda":"Follow-up and calendar")}</SheetDescription>
      </SheetHeader>
      {content}
    </SheetContent>
  </Sheet> : <Dialog open onOpenChange={onOpenChange}>
    <DialogContent closeLabel={t("Cerrar","Close")} onCloseAutoFocus={restoreFocus}
      className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden border-border p-0 sm:max-w-xl">
      <DialogHeader className="shrink-0 border-b border-border px-4 py-3 pr-16">
        <DialogTitle className="m-0 text-base">{title}</DialogTitle>
        <DialogDescription className={identity?"m-0":"sr-only"}>{identity || (locale==="es"?"Seguimiento y agenda":"Follow-up and calendar")}</DialogDescription>
      </DialogHeader>
      {content}
    </DialogContent>
  </Dialog>;
}

function FollowupAttachment({name,disabled,onRemove}: {name:string;disabled:boolean;onRemove:()=>void}) {
  const t=usePortalText();
  return <div className="flex min-w-0 items-center gap-2">
    <Paperclip className="size-4 shrink-0 text-muted-foreground" />
    <span className="min-w-0 flex-1 break-all text-xs">{name}</span>
    <ActionTooltip label={t("Quitar adjunto","Remove attachment")}><Button type="button" variant="ghost" size="icon" className="size-10 border-0 bg-transparent text-foreground"
      aria-label={t("Quitar adjunto","Remove attachment")+" · "+name} disabled={disabled} onClick={onRemove}><X /></Button></ActionTooltip>
  </div>;
}

function TimeSelect({id,label,value,count,onChange}: {id:string;label:string;value:string;count:number;onChange:(value:string)=>void}) {
  return <div className="grid gap-1">
    <Label htmlFor={id} className="text-xs">{label}</Label>
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="min-w-16 border-border"><SelectValue /></SelectTrigger>
      <SelectContent className="z-[75]">{Array.from({length:count},(_,i)=>String(i).padStart(2,"0")).map((number)=><SelectItem key={number} value={number}>{number}</SelectItem>)}</SelectContent>
    </Select>
  </div>;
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

function shiftFollowupDay(day: string, offset: number) {
  const date = new Date(day+"T12:00:00");
  date.setDate(date.getDate()+offset);
  return localDay(date);
}

export function FollowupCalendar({ company, user, canManage, revision, agendaDate, onOpen, onCreate, seller = false }: {
  company: string; user: string; canManage: boolean; revision: number; agendaDate?: string; seller?: boolean; onOpen: (customer: Customer) => void; onCreate: (date: string) => void;
}) {
  const t = usePortalText();
  const mineId = useId();
  const [sellerView,setSellerView] = useState<"day"|"upcoming"|"completed"|"overdue">("day");
  const [dateOpen,setDateOpen] = useState(false);
  const [sellerLoaded,setSellerLoaded] = useState("");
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

  const sellerKey = JSON.stringify([company,user,day,month,mine,sellerView,page,revision,showsDue]);
  function chooseDay(value: string) {
    setDay(value);setMonth(value.slice(0,7));setSellerView("day");setShowsDue(false);setPage(0);
  }

  useEffect(() => {
    if (!agendaDate) return;
    setOpen(true);
    setShowsDue(false);
    setSellerView("day");
    setMonth(localMonth(new Date(agendaDate)));
    setDay(localDay(new Date(agendaDate)));
    setPage(0);
  }, [agendaDate]);

  const load = useCallback(async (signal?: AbortSignal) => {
    const pending = supabase!.from("customer_followups").select("*", { count: "exact" })
      .eq("company_id", company).eq("kind", "activity").eq("assignee_id", user)
      .is("completed_at", null).lte("due_at", new Date().toISOString())
      .order("due_at").range(showsDue ? page * 20 : 0, showsDue ? page * 20 + 19 : 0);
    const reminders = await (signal ? pending.abortSignal(signal) : pending);
    if (signal?.aborted) return;
    if (reminders.error) throw new Error(reminders.error.message);
    setDueCount(reminders.count ?? 0);
    setDue(reminders.data ?? []);
    if (!open || showsDue) { if (seller) setSellerLoaded(sellerKey); return; }
    const start = new Date(`${month}-01T00:00:00`);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
    const selected = new Date(`${day}T00:00:00`);
    const nextDay = new Date(selected.getFullYear(), selected.getMonth(), selected.getDate() + 1);
    let agenda = supabase!.from("customer_followups").select("*")
      .eq("company_id", company).eq("kind", "activity");
    if (seller && sellerView==="upcoming") {
      const tomorrow = new Date(localDay(new Date())+"T00:00:00");
      tomorrow.setDate(tomorrow.getDate()+1);
      agenda=agenda.gte("due_at",tomorrow.toISOString()).is("completed_at",null);
    } else if (seller && sellerView==="completed") {
      agenda=agenda.not("completed_at","is",null);
    } else {
      agenda=agenda.gte("due_at",selected.toISOString()).lt("due_at",nextDay.toISOString());
    }
    if (signal) agenda=agenda.abortSignal(signal);
    if (mine) agenda = agenda.eq("assignee_id", user);
    const [records, totals] = await Promise.all([
      requireData<Entry[]>(agenda.order("due_at").order("id")
        .range(page * 20, page * 20 + 20).returns<Entry[]>()),
      requireData<{ event_day: string; event_count: number }[]>(supabase!.rpc("followup_month_counts", {
        target_company: company, range_start: start.toISOString(), range_end: end.toISOString(),
        browser_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, only_mine: mine,
      })),
    ]);
    if (signal?.aborted) return;
    if (seller) setSellerLoaded(sellerKey);
    setScheduled(records);
    setCounts(Object.fromEntries(totals.map((total) => [total.event_day, Number(total.event_count)])));
  }, [company, day, mine, month, open, page, showsDue, user, seller, sellerView, sellerKey]);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => void load(controller.signal).catch((reason) => {
      if (!controller.signal.aborted) setError(message(reason));
    });
    setError("");
    refresh();
    const timer = setInterval(refresh, 30_000);
    return () => { controller.abort();clearInterval(timer); };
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
  const today = localDay(new Date());

  const list = showsDue ? due : scheduled.slice(0, 20);
  const next = showsDue ? (page + 1) * 20 < dueCount : scheduled.length > 20;
  const grouped = new Map<string,Entry[]>();
  if (seller) for (const entry of list) {
    const date = entry.due_at ? localDay(new Date(entry.due_at)) : "";
    const group = grouped.get(date) ?? [];
    group.push(entry);
    grouped.set(date,group);
  }
  const selectedView=sellerView==="day" && day===today ? "today" : sellerView;
  if (seller) return <section className="min-w-0 space-y-3" aria-label={t("Mis recordatorios","My reminders")}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="m-0 flex items-center gap-2 text-base font-semibold"><Bell className="size-4" />{t("Mis recordatorios","My reminders")}</h2>
        <span className="text-xs text-muted-foreground" role="status">{dueCount===1 ? t("1 pendiente de atención","1 due")
          : dueCount>1 ? t(`${dueCount} pendientes de atención`,`${dueCount} due`) : t("Sin recordatorios pendientes","No reminders due")}</span></div>
      <Button type="button" size="sm" className="min-h-10 border-0" onClick={()=>onCreate(newEventTime(day))}><Plus />{t("Nuevo evento","New event")}</Button>
    </div>
    <Tabs value={selectedView} onValueChange={(value)=>{
      if (value==="today") {setSellerView("day");setDay(today);setMonth(today.slice(0,7));}
      else if (value==="day" || value==="upcoming" || value==="completed" || value==="overdue") setSellerView(value);
      setShowsDue(value==="overdue");setPage(0);
    }}>
      <TabsList aria-label={t("Vistas de recordatorios","Reminder views")} className="flex h-auto max-w-full flex-wrap justify-start">
        <TabsTrigger value="today">{t("Hoy","Today")}</TabsTrigger>
        <TabsTrigger value="upcoming">{t("Próximos","Upcoming")}</TabsTrigger>
        <TabsTrigger value="completed">{t("Completados","Completed")}</TabsTrigger>
        <TabsTrigger value="overdue">{t("Vencidos","Overdue")}</TabsTrigger>
        {sellerView==="day" && day!==today && <TabsTrigger value="day">{t("Fecha seleccionada","Selected date")}</TabsTrigger>}
      </TabsList>
    <TabsContent value={selectedView} className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div className="flex items-center gap-1" aria-label={t("Fecha de los recordatorios","Reminder date")}>
        <Button type="button" variant="ghost" size="icon" className="size-10 border-0 bg-transparent text-foreground" aria-label={t("Día anterior","Previous day")}
          onClick={()=>chooseDay(shiftFollowupDay(day,-1))}><ChevronLeft /></Button>
        <Popover modal open={dateOpen} onOpenChange={setDateOpen}>
          <PopoverTrigger asChild><Button type="button" variant="outline" className="min-h-10 border-border" aria-label={t("Elegir fecha de recordatorios","Choose reminder date")}>
            <CalendarDays />{new Date(day+"T12:00:00").toLocaleDateString(t("es-US","en-US"),{dateStyle:"medium"})}
          </Button></PopoverTrigger>
          <PopoverContent collisionPadding={8} align="start" className="z-[70] w-auto max-w-[calc(100vw-1rem)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto border-border p-0">
            <Calendar mode="single" autoFocus locale={t("es","en")==="es"?es:enUS} weekStartsOn={1} selected={new Date(day+"T12:00:00")}
              month={new Date(month+"-01T12:00:00")} onMonthChange={(date)=>setMonth(localMonth(date))}
              modifiers={{scheduled:Object.keys(counts).map((key)=>new Date(key+"T12:00:00"))}}
              modifiersClassNames={{scheduled:"underline decoration-2 underline-offset-4"}}
              onSelect={(date)=>{if(date){chooseDay(localDay(date));setDateOpen(false);}}} />
            <p className="m-0 px-3 pb-2 text-xs text-muted-foreground">{t("Los días subrayados tienen actividades.","Underlined dates have activities.")}</p>
          </PopoverContent>
        </Popover>
        <Button type="button" variant="ghost" size="icon" className="size-10 border-0 bg-transparent text-foreground" aria-label={t("Día siguiente","Next day")}
          onClick={()=>chooseDay(shiftFollowupDay(day,1))}><ChevronRight /></Button>
      </div>
      {!showsDue && <div className="flex min-h-10 items-center gap-2">
        <Checkbox id={mineId} className="size-4 min-h-0!" checked={mine} onCheckedChange={(checked)=>{setMine(checked===true);setPage(0);}} />
        <Label htmlFor={mineId} className="min-h-10 cursor-pointer">{t("Mis actividades","My activities")}</Label>
      </div>}
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {sellerLoaded !== sellerKey ? error ? null : <p role="status" className="text-sm text-muted-foreground">{t("Consultando recordatorios…","Loading reminders…")}</p>
      : list.length===0 ? <Card className="border-border p-3 text-sm text-muted-foreground shadow-none">{t("Sin actividades en esta vista.","No activities in this view.")}</Card>
      : [...grouped.entries()].map(([date,items])=><Card key={date} className="min-w-0 gap-0 border-border py-0 shadow-none">
        <h3 className="m-0 border-b border-border px-3 py-2 text-xs font-medium text-muted-foreground">{date?new Date(date+"T12:00:00").toLocaleDateString(t("es-US","en-US"),{dateStyle:"long"}):t("Sin fecha","No date")}</h3>
        <ul className="m-0 list-none divide-y divide-border p-0">{items.map((item)=>{
          const contact=contacts.find(({internal_id})=>internal_id===item.internal_id);
          const overdue=!item.completed_at && item.due_at && new Date(item.due_at)<new Date();
          const canComplete=!item.completed_at && (canManage || [item.author_id,item.assignee_id].includes(user));
          return <li key={item.id} className="flex min-w-0 items-start gap-2 px-3 py-2">
            <time dateTime={item.due_at || undefined} className="mt-0.5 shrink-0 text-xs text-muted-foreground tabular-nums">
              {item.due_at?new Date(item.due_at).toLocaleTimeString(t("es-US","en-US"),{hour:"2-digit",minute:"2-digit"}):"—"}
            </time>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="m-0 whitespace-pre-wrap break-words text-sm font-medium">{item.body || t("Actividad","Activity")}</p>
              <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                <span>{contact?.name || t("Cliente","Customer")}</span>
                <Badge variant="outline" data-tone={item.completed_at?"success":overdue?"danger":"warning"}>{item.completed_at?t("Completado","Completed"):overdue?t("Vencido","Overdue"):t("Pendiente","Pending")}</Badge>
                <Badge variant="outline" data-tone={item.shared_notification?"info":"neutral"}>{item.shared_notification?t("Compartida","Shared"):t("Individual","Individual")}</Badge>
              </div>
              <p className="m-0 break-all text-xs text-muted-foreground">{team.find(({user_id})=>user_id===item.assignee_id)?.email || t("Empleado","Employee")}</p>
              {contact?.phone && <a href={dial(contact.phone)} className="text-xs text-muted-foreground hover:underline">{contact.phone}</a>}
            </div>
            <DropdownMenu><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-10 border-0 bg-transparent text-foreground" aria-label={t("Acciones del recordatorio","Reminder actions")}><Ellipsis /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={()=>onOpen(contact || {internal_id:item.internal_id,name:t("Cliente","Customer")})}><MessageSquare />{t("Ver seguimiento","View follow-up")}</DropdownMenuItem>
                {canComplete && <DropdownMenuItem disabled={busy} onSelect={()=>void complete(item.id)}><Check />{t("Completar actividad","Complete activity")}</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          </li>;
        })}</ul>
      </Card>)}
    {sellerLoaded===sellerKey && (page>0 || next) && <RecordPagination page={page} hasNext={next} busy={busy} onChange={setPage} />}
    </TabsContent>
    </Tabs>
  </section>;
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
        {!showsDue && <label className="inline-check"><Switch checked={mine} onCheckedChange={(checked) => {
          setMine(checked); setPage(0);
        }}/> Mis actividades</label>}
      </div>
      {!showsDue && <>
        <Calendar mode="single" locale={t("es","en")==="es"?es:enUS} weekStartsOn={1} month={first}
          selected={new Date(day+"T12:00:00")} onMonthChange={(date)=>chooseDay(localMonth(date)+"-01")}
          onSelect={(date)=>{if(date) chooseDay(localDay(date));}}
          modifiers={{scheduled:Object.keys(counts).map((key)=>new Date(key+"T12:00:00"))}}
          modifiersClassNames={{scheduled:"underline decoration-2 underline-offset-4"}} />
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
