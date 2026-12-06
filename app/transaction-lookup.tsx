"use client";

import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { usePortalText } from "./account-menu";
import { message, supabase } from "./client";
import { transactionLink } from "./document-links";
import type { Transaction, TransactionKind } from "./transaction-csv";

type Result = { id: string; document: Transaction };
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function TransactionLookup({ companyId, kind }: { companyId: string; kind: TransactionKind }) {
  const t = usePortalText();
  const [rows, setRows] = useState<Result[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lastTerm = useRef<string | undefined>(undefined);
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = String(new FormData(event.currentTarget).get("term") ?? "").trim();
    lastTerm.current = term;
    void load(term);
  }

  const reloadSearch = useEffectEvent(() => {
    if (lastTerm.current !== undefined) void load(lastTerm.current);
  });

  useEffect(() => {
    function onSync(event: Event) {
      if ((event as CustomEvent<string>).detail === companyId) reloadSearch();
    }
    window.addEventListener("eva-sync-complete", onSync);
    return () => window.removeEventListener("eva-sync-complete", onSync);
  }, [companyId]);

  async function load(term: string) {
    setBusy(true); setError(""); setRows(undefined);
    try {
      const result = await supabase!.rpc("read_eva_transaction_archive", {
        target_company: companyId, document_kind: kind, search_term: term || null,
      });
      if (result.error) throw new Error(result.error.message);
      setRows(result.data as Result[]);
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  const label = kind === "invoice" ? t("Facturas en EVA", "Invoices in EVA") :
    kind === "credit" ? t("Créditos en EVA", "Credits in EVA") : t("Otros documentos en EVA", "Other documents in EVA");
  return <details className="card">
    <summary>{label}</summary>
    <form onSubmit={search} className="row">
      <label>{t("Documento, cliente o tipo", "Document, customer or type")}<input name="term" maxLength={120} /></label>
      <button disabled={busy} aria-busy={busy}>{t("Buscar en EVA", "Search EVA")}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {rows?.length === 0 && <p role="status">{t("No se encontraron documentos.", "No documents found.")}</p>}
    {!!rows?.length && <div className="table-scroll"><table>
      <thead><tr>{[t("Documento", "Document"), t("Tipo", "Type"), t("Cliente", "Customer"), "Customer ID", t("Locación", "Location"), t("Fecha", "Date"),
        t("Estado", "Status"), t("Importe", "Amount"), t("Saldo", "Balance")].map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{rows.map(({ id, document }) => {
        const href = transactionLink(document.number, id);
        return <tr key={id}>
          <td>{href ? <a href={href} target="_blank" rel="noreferrer">{document.number}</a> : document.number}</td>
          <td>{document.type ?? (kind === "invoice" ? t("Factura", "Invoice") : t("Nota de crédito", "Credit memo"))}</td>
          <td>{document.customer}</td><td>{document.customerId || "—"}</td><td>{document.location || "—"}</td><td>{document.date}</td><td>{document.status || "—"}</td>
          <td>{document.amount == null ? "—" : currency.format(document.amount / 100)}</td>
          <td>{document.balance == null ? "—" : currency.format(document.balance * (kind === "credit" ? -1 : 1) / 100)}</td>
        </tr>;
      })}</tbody>
    </table></div>}
    {rows?.length === 100 && <small>{t("Se muestran hasta 100 resultados. Refina la búsqueda para ver otros documentos.",
      "Showing up to 100 results. Refine the search to find other documents.")}</small>}
  </details>;
}
