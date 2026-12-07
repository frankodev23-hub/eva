import { supabase } from "./client";
import { requestNetSuite } from "./netsuite-bridge";
import { normalizeTransactions, type Transaction } from "./transaction-csv";

type SyncPeriod = { from: string; to: string };
type Run = { id: string; from: string; to: string };
export type SyncKind = Transaction["kind"];
const kinds = ["invoice", "credit", "other"] as const;
const day = 86_400_000;
const iso = (value: number) => new Date(value).toISOString().slice(0, 10);

async function withArchiveRun(company: string, history: boolean, stage: (run: Run) => Promise<void | number>, selection?: { kind: SyncKind; reference?: string; period?: SyncPeriod }) {
  const started = selection?.period
    ? await supabase!.rpc("start_eva_transaction_range", {
      target_company: company, document_kind: selection.kind, first_day: selection.period.from, last_day: selection.period.to,
    })
    : selection
    ? await supabase!.rpc("start_eva_selected_transaction_sync", {
      target_company: company, document_kind: selection.kind, document_number: selection.reference ?? null,
    })
    : await supabase!.rpc("start_eva_transaction_archive", { target_company: company, full_history: history });
  if (started.error) throw started.error;
  const run = started.data as Run;
  try {
    const processed = await stage(run);
    const result = await supabase!.rpc("finish_eva_transaction_archive", { target_company: company, target_run: run.id });
    if (result.error) throw new Error(result.error.message);
    return { from: run.from, to: run.to, count: processed ?? Number(result.data) };
  } finally {
    await supabase!.rpc("cancel_eva_transaction_archive", { target_company: company, target_run: run.id });
  }
}

async function stageRange(company: string, run: Run, from: string, to: string, records: Transaction[], selection?: SyncKind) {
  for (const kind of selection ? [selection] : kinds) {
    const result = await supabase!.rpc("stage_eva_transaction_archive", {
      target_company: company, target_run: run.id, document_kind: kind,
      first_day: from, last_day: to, records: records.filter((record) => record.kind === kind),
    });
    if (result.error) throw new Error(result.error.message);
  }
}

export function importTransactionArchive(company: string, records: Transaction[], progress: (message: string) => void) {
  return withArchiveRun(company, true, async (run) => {
    const outside = records.find(({ date }) => date < run.from || date > run.to);
    if (outside) throw new Error(`${outside.number} tiene fecha ${outside.date}. El histórico admite ${run.from} → ${run.to}.`);
    const batches = new Map<string, Transaction[]>();
    for (const record of records) {
      const month = record.date.slice(0, 7);
      const batch = batches.get(month) ?? [];
      batch.push(record);
      batches.set(month, batch);
    }
    for (let from = run.from; from <= run.to;) {
      const month = from.slice(0, 7);
      const date = new Date(from + "T00:00:00Z");
      const last = iso(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
      const to = last < run.to ? last : run.to;
      progress(`Guardando lote ${month}…`);
      await stageRange(company, run, from, to, batches.get(month) ?? []);
      from = iso(Date.parse(to) + day);
    }
    let processed = 0;
    progress(`Confirmando documentos en Supabase · 0 de ${records.length.toLocaleString()}`);
    while (true) {
      const batch = await supabase!.rpc("apply_eva_historical_transaction_batch", {
        target_company: company, target_run: run.id,
      });
      if (batch.error) throw new Error(`${batch.error.message} · ${processed.toLocaleString()} documentos confirmados en este intento.`);
      const count = Number(batch.data);
      if (!count) return processed;
      processed += count;
      progress(`Confirmando documentos en Supabase · ${processed.toLocaleString()} de ${records.length.toLocaleString()}`);
    }
  });
}

function syncTransactionWindow(company: string, kind?: SyncKind, reference?: string, period?: SyncPeriod, signal?: AbortSignal) {
  return withArchiveRun(company, false, async (run) => {
    async function fetchRange(from: string, to: string): Promise<void> {
      let records: Record<string, string>[];
      try {
        const report = await requestNetSuite<{ rows?: Record<string, string>[]; complete?: boolean }>({
          type: "eva-read-general-transactions-2474", from, to, kind, reference,
        }, signal);
        if (!report.complete || !report.rows) throw new Error("NetSuite no verificó el reporte 2474 completo.");
        records = report.rows;
      } catch (error) {
        signal?.throwIfAborted();
        const detail = error instanceof Error ? error.message : String(error);
        if (reference || from >= to || !/páginas?|contador TOTAL|cambió el total/i.test(detail)) throw new Error(`${from} → ${to}: ${detail}`);
        const middle = Date.parse(from) + Math.floor((Date.parse(to) - Date.parse(from)) / day / 2) * day;
        await fetchRange(from, iso(middle));
        await fetchRange(iso(middle + day), to);
        return;
      }
      const selected = records.filter((row) => {
        const type = row.type?.trim() ?? "";
        const rowKind = /^(invoice|factura)$/i.test(type) ? "invoice" :
          /^(credit memo|nota de cr[eé]dito)$/i.test(type) ? "credit" : "other";
        return !kind || rowKind === kind;
      });
      const documents = normalizeTransactions(selected).filter((row) => !reference || row.number.toUpperCase() === reference);
      if (reference && (documents.length !== 1 || documents[0].balance === null || (kind === "credit" && !documents[0].status))) {
        throw new Error(`NetSuite no confirmó el saldo de ${reference}.`);
      }
      await stageRange(company, run, from, to, documents, kind);
    }
    await fetchRange(run.from, run.to);
    signal?.throwIfAborted();
  }, kind ? { kind, reference, period } : undefined);
}

export function syncRecentTransactionArchive(company: string) {
  return syncTransactionWindow(company);
}

export async function syncTransactionArchive(company: string, kind: SyncKind, reference?: string, verifyOlder = true, period?: SyncPeriod, signal?: AbortSignal) {
  const result = await syncTransactionWindow(company, kind, reference, period, signal);
  let count = result.count;
  let unverified = 0;
  if (kind === "credit" && !reference && verifyOlder) {
    const { data, error } = await supabase!.rpc("eva_older_credits_to_verify", { target_company: company, before_day: result.from });
    if (error) return { ...result, count, unverified, reconciliationError: error.message };
    for (const { number } of (data ?? []) as { number: string }[]) {
      try {
        count += (await syncTransactionWindow(company, kind, number, undefined, signal)).count;
      } catch {
        signal?.throwIfAborted();
        unverified++;
      }
    }
  }
  return { ...result, count, unverified, reconciliationError: undefined };
}
