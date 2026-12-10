"use client";

import { useEffect, useRef, useState } from "react";
import { parseCsv } from "../../../integrations/netsuite-browser/ev-csv.mjs";
import { supabase } from "../../client";
import { requestNetSuite } from "../../netsuite-bridge";

type Block = { block_id: number; source: string; date_from: string; date_to: string; staged_run: string | null };
type Progress = { source: string; blocks: number; confirmed: number; rows: number };
type Plan = { plan_id: string; date_from: string; date_to: string; pending_days: number };
type Timing = { started: number; remaining: number; completed: number };
const dayMs = 86_400_000;

function duration(seconds: number) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}

type Status = { paused: boolean; next: Block | null; progress: Progress[]; capacity: { state: string; used_percent: number } };

async function stageHistory(company: string, block: Block, csv: string, signal: AbortSignal) {
  if (!supabase) throw new Error("Supabase no configurado.");
  const parsed: string[][] = parseCsv(csv);
  const headers = parsed.shift()?.map(value => value.trim()) ?? [];
  if (!headers.length || new Set(headers).size !== headers.length || headers.some(value => !value) ||
      !parsed.length || parsed.some(row => row.length !== headers.length)) {
    throw new Error("La captura tiene encabezados o filas inválidas.");
  }
  // Match the Python backend's sorted keys and compact UTF-8 serialization,
  // so an interrupted upload can continue using its original manifest.
  const ordered = headers.map((key, index) => ({ key, index })).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const rows = parsed.map(row => Object.fromEntries(ordered.map(({ key, index }) => [key, row[index]])));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(rows)));
  const manifest = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  const scope = { target_company: company };
  const { data: begin, error: beginError } = await supabase.rpc("ev_stage_begin_history", {
    ...scope, target_source: block.source, target_block: block.block_id, window_from: block.date_from,
    window_to: block.date_to, total_rows: rows.length, manifest,
  }).abortSignal(signal);
  signal.throwIfAborted();
  if (beginError) throw new Error(beginError.message);
  if (typeof begin?.run_id !== "string") throw new Error("Supabase no devolvió el identificador de la captura.");
  if (begin.confirmed) return begin.run_id as string;
  const run = { ...scope, target_run: begin.run_id as string };
  for (let offset = 0; offset < rows.length; offset += 500) {
    signal.throwIfAborted();
    const { error } = await supabase.rpc("ev_stage_batch", {
      ...run, batch_index: offset / 500, input_rows: rows.slice(offset, offset + 500),
    }).abortSignal(signal);
    signal.throwIfAborted();
    if (error) throw new Error(error.message);
  }
  const { error } = await supabase.rpc("ev_stage_finish", run).abortSignal(signal);
  signal.throwIfAborted();
  if (error) throw new Error(error.message);
  return run.target_run;
}

export function CompactHistory({ incrementalActive }: { incrementalActive: boolean }) {
  const [from, setFrom] = useState("2025-01-01");
  const [to, setTo] = useState("");
  const [status, setStatus] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [timing, setTiming] = useState<Timing>();
  const [clock, setClock] = useState(Date.now);
  const controller = useRef<AbortController | null>(null);
  const databasePlan = useRef<{ company: string; plan: string; from: string; to: string } | null>(null);
  const pauseRequested = useRef(false);

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  async function rpc<T>(name: string, params: object) {
    if (!supabase) throw new Error("Supabase no configurado.");
    const { data, error } = await supabase.rpc(name, params);
    if (error) throw new Error(error.message);
    return data as T;
  }

  async function pause() {
    pauseRequested.current = true;
    const plan = databasePlan.current;
    if (!plan) return;
    try {
      setStatus(await rpc<Status>("ev_compact_history_control_range", {
        target_company: plan.company, target_plan: plan.plan, window_from: plan.from, window_to: plan.to, should_pause: true,
      }));
      setNotice("Pausa solicitada. El avance confirmado está guardado.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  async function start() {
    if (!supabase || controller.current || incrementalActive) return;
    const abort = new AbortController();
    controller.current = abort;
    pauseRequested.current = false;
    databasePlan.current = null;
    setBusy(true);
    setError("");
    setTiming(undefined);
    try {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Inicia sesión en Business.");
      const { data: company, error: companyError } = await supabase.from("companies")
        .select("id").eq("netsuite_account", "5616726").ilike("name", "cad import inc").single();
      if (companyError || !company) throw new Error("Empresa CAD no disponible.");
      const scope = { target_company: company.id };
      const plans = await rpc<Plan[]>("ev_compact_history_queue_range", { ...scope, window_from: from, window_to: to });
      if (!plans.length) { setNotice("El rango ya está cubierto por la importación compacta."); return; }
      const started = Date.now();
      const totalDays = plans.reduce((sum, plan) => sum + Number(plan.pending_days), 0);
      let completed = 0;
      setClock(started);
      setTiming({ started, remaining: totalDays, completed });
      for (const plan of plans) {
        if (abort.signal.aborted || pauseRequested.current) break;
        databasePlan.current = { company: company.id, plan: plan.plan_id, from, to };
        const control = { ...scope, target_plan: plan.plan_id, window_from: from, window_to: to };
        let state = await rpc<Status>("ev_compact_history_control_range", { ...control, should_pause: pauseRequested.current });
        while (!abort.signal.aborted) {
          setStatus(state);
          const block = state.next;
          if (state.paused || pauseRequested.current) { setNotice("Histórico pausado."); break; }
          if (!block) break;
          if (state.capacity.state === "stop") throw new Error("Capacidad al 85 %. El bloque sigue pendiente.");
          setNotice(`${block.source} · ${block.date_from} a ${block.date_to}`);
          let phase = "descarga";
          try {
            let empty = false;
            let run = block.staged_run;
            if (!run) {
              const capture = await requestNetSuite<{ rows: number; csv?: string }>({
                type: "eva-stage-ev-csv", report: block.source, mode: "historical",
                from: block.date_from, to: block.date_to,
              }, AbortSignal.any([abort.signal, AbortSignal.timeout(110_000)]));
              if (!capture.csv) throw new Error("NetSuite no devolvió un CSV verificable.");
              if (capture.rows >= 30_000) throw new Error("La captura alcanzó el límite de filas.");
              if (pauseRequested.current) break;
              if (capture.rows === 0) {
                phase = "verificación de exportación vacía";
                const [headers, ...rows] = parseCsv(capture.csv);
                if (!headers?.length || rows.length) throw new Error("El CSV vacío es inválido.");
                await rpc("ev_compact_history_empty", {
                  ...scope, target_block: block.block_id, csv_headers: headers.map((header: string) => header.trim()),
                });
                empty = true;
              } else {
                phase = "staging en Supabase";
                run = await stageHistory(company.id, block, capture.csv, abort.signal);
              }
            }
            if (abort.signal.aborted || pauseRequested.current) break;
            phase = "confirmación";
            if (!empty) await rpc("ev_compact_history_confirm", { ...scope, target_block: block.block_id, target_run: run });
            completed += Math.round((Date.parse(block.date_to)-Date.parse(block.date_from))/dayMs)+1;
            setTiming({ started, remaining: Math.max(0,totalDays-completed), completed });
          } catch (reason) {
            if (abort.signal.aborted || pauseRequested.current) break;
            const detail = reason instanceof Error ? reason.message : String(reason);
            const resize = /MiB|límite de filas|CSV demasiado grande|30,000 filas|statement timeout|tiempo de ejecución|tiempo permitido|90 segundos/i.test(detail);
            if (!resize) throw new Error(`${phase}: ${detail}`);
            state = await rpc<Status>("ev_compact_history_control_range", control);
            if (state.paused || state.next?.block_id !== block.block_id) continue;
            if (block.date_from === block.date_to) {
              throw new Error(`${phase}: ${block.source} del ${block.date_from} sigue pendiente. ${detail}`);
            }
            await rpc("ev_compact_history_split", { ...scope, target_block: block.block_id });
          }
          state = await rpc<Status>("ev_compact_history_control_range", control);
        }
        if (state.paused) { pauseRequested.current = true; break; }
      }
      if (pauseRequested.current) setNotice("Histórico pausado.");
      else if (!abort.signal.aborted) setNotice("Todos los bloques pendientes del período están confirmados.");
    } catch (reason) {
      if (!abort.signal.aborted && !pauseRequested.current) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }

  return <section>
    <h2>Importación histórica compacta</h2>
    <p>Sales Details, Sales Orders e Item Fulfillments. Mantén abierta esta página durante la carga. Los bloques que cruzan el límite del rango se importan completos.</p>
    <form onSubmit={event => { event.preventDefault(); void start(); }}>
      <label>Desde <input type="date" min="2025-01-01" value={from} onChange={event => setFrom(event.target.value)} required disabled={busy} /></label>{" "}
      <label>Hasta <input type="date" value={to} onChange={event => setTo(event.target.value)} required min={from || undefined} disabled={busy} /></label>{" "}
      <button disabled={busy || incrementalActive}>Iniciar o reanudar</button>{" "}
      <button type="button" disabled={!busy} onClick={() => void pause()}>Pausar histórico</button>
    </form>
    {incrementalActive && <p>Pausa el programador incremental y espera que termine su ejecución antes de iniciar.</p>}
    <p role="status">{notice}</p>
    {error && <p role="alert">{error}</p>}
    {timing && busy && <p>
      Transcurrido: {duration(Math.max(0,clock-timing.started)/1000)}.{" "}
      {timing.completed > 0
        ? `Tiempo restante estimado: ${duration(Math.max(0,clock-timing.started)/1000 * timing.remaining/timing.completed)}.`
        : "Calculando el tiempo restante tras confirmar el primer bloque."}
    </p>}
    {status && <ul>
      <li>Capacidad utilizada: {status.capacity.used_percent}%</li>
      {status.progress.map(row => <li key={row.source}>{row.source}: {row.confirmed}/{row.blocks} bloques · {row.rows} filas</li>)}
    </ul>}
  </section>;
}
