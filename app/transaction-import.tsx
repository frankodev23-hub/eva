"use client";

import { useRef, useState } from "react";
import { usePortalText } from "./account-menu";
import { message } from "./client";
import { importTransactionArchive } from "./transaction-archive";
import { parseTransactionCsv, type Transaction } from "./transaction-csv";

export function TransactionImport({ companyId, reload }: { companyId: string; reload: () => void }) {
  const t = usePortalText();
  const input = useRef<HTMLInputElement>(null);
  const [records, setRecords] = useState<Transaction[]>([]);
  const [busy, setBusy] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  async function preview(file?: File) {
    setRecords([]); setError(""); setStatus("");
    if (!file) return;
    setBusy(t("Validando CSV…", "Validating CSV…"));
    try { setRecords(parseTransactionCsv(await file.text())); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(""); }
  }
  async function save() {
    setError(""); setStatus(""); setBusy(t("Preparando carga…", "Preparing import…"));
    try {
      const { count } = await importTransactionArchive(companyId, records, setBusy);
      setStatus(t(`${count} documentos guardados en EVA.`, `${count} documents saved in EVA.`));
      setRecords([]);
      if (input.current) input.current.value = "";
      window.dispatchEvent(new CustomEvent("eva-sync-complete", { detail: companyId }));
      reload();
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(""); }
  }
  return <section className="card">
    <h2>{t("Transacciones de NetSuite · Reporte 2474", "NetSuite transactions · Report 2474")}</h2>
    <p>{t("Exporta el reporte 2474 en CSV, para todos los clientes y tipos, desde el 1/1/2020 hasta hoy.",
      "Export report 2474 as a CSV for all customers and types from January 1, 2020 through today.")}</p>
    <p>{t("Columnas obligatorias", "Required columns")} · Type, Document Number, Date Created</p>
    <p>{t("Incluye Customer ID (ID interno del cliente) para vincular los documentos con el catálogo.",
      "Include Customer ID (customer internal ID) to link the documents to the customer catalog.")}</p>
    <label>{t("Archivo CSV de NetSuite", "NetSuite CSV")}
      <input ref={input} type="file" accept=".csv,text/csv" disabled={!!busy} onChange={(event) => void preview(event.target.files?.[0])} />
    </label>
    {records.length > 0 && <div className="row">
      <span>{t("Facturas", "Invoices")} · {records.filter(({ kind }) => kind === "invoice").length}</span>
      <span>{t("Créditos", "Credits")} · {records.filter(({ kind }) => kind === "credit").length}</span>
      <span>{t("Otros documentos", "Other documents")} · {records.filter(({ kind }) => kind === "other").length}</span>
      <button disabled={!!busy} onClick={() => void save()}>{t("Guardar en EVA", "Save to EVA")}</button>
    </div>}
    {(busy || status) && <p role="status">{busy || status}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
