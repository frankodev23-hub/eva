"use client";

import { useEffect, useRef, useState } from "react";
import { usePortalText } from "./account-menu";
import { supabase } from "./client";
import { transactionLink } from "./document-links";
import { Icon } from "./eva-icon";
import { invoiceDate } from "./invoice-number";

export type DocumentContext = "general" | "billing" | "sales" | "collections";
export type ExactDocument = {
  id: string; kind: "invoice" | "credit"; number: string; date: string | null; due: string | null;
  customer: string; seller?: string | null; territory?: string | null; location?: string | null;
  status?: string | null; currency?: string | null; amount?: number | null; balance?: number | null;
  terms?: string | null; created?: string | null; modified?: string | null; routeEligible: boolean;
};
type Detail = {
  document: ExactDocument;
  lines: { item: string | null; quantity: number | null; unit: string | null; unitPrice: number | null; amount: number | null;
    estimatedCost?: number | null; estimatedProfit?: number | null; margin?: number | null }[];
  applications: { number: string | null; date: string | null; type: string | null; linkType: string | null;
    appliedTo: string | null; amount: number | null }[];
};

export function exactDocumentReference(value: string) {
  const key = value.replace(/[\s#-]+/g, "").toUpperCase();
  return /^(?:INV|CM)?\d{1,18}$/.test(key) ? key : null;
}

export async function findExactDocuments(companyId: string, reference: string, context: DocumentContext, signal?: AbortSignal) {
  const request = supabase!.rpc("eva_find_documents", {
    target_company: companyId, exact_reference: reference, lookup_context: context,
  });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw new Error(error.message);
  return (data as { document: ExactDocument }[]).map(({ document }) => document);
}

export function exactDocumentMoney(amount: number | null | undefined, currency?: string | null, cents = true) {
  if (amount == null || !Number.isFinite(amount)) return "—";
  const value = amount / (cents ? 100 : 1);
  const options: Intl.NumberFormatOptions = currency && /^[A-Z]{3}$/.test(currency)
    ? { style: "currency", currency } : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return new Intl.NumberFormat("en-US", options).format(value);
}

export function exactDocumentDate(date: string | null | undefined) {
  return date ? invoiceDate(date) || date : "—";
}

export function ExactDocumentDialog({ companyId, document, reference, context, onClose }: {
  companyId: string; document: ExactDocument; reference: string; context: DocumentContext; onClose: () => void;
}) {
  const t = usePortalText();
  const dialog = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<Detail>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    if (context === "billing") return;
    const request = new AbortController();
    void supabase!.rpc("eva_exact_document_detail", {
      target_company: companyId, exact_reference: reference, lookup_context: context,
      document_id: document.id, document_kind: document.kind,
    }).abortSignal(request.signal).then(({ data, error }) => {
      if (!request.signal.aborted) {
        if (error || !data) setError(true);
        else setDetail(data as Detail);
      }
    });
    return () => request.abort();
  }, [companyId, context, document.id, document.kind, reference]);

  const doc = detail?.document ?? document;
  const fields = [
    [t("Cliente", "Customer"), doc.customer], [t("Fecha", "Date"), exactDocumentDate(doc.date)],
    [t("Importe", "Amount"), exactDocumentMoney(doc.amount, doc.currency)], [t("Saldo", "Balance"), exactDocumentMoney(doc.balance, doc.currency)],
    [t("Estado", "Status"), doc.status], [t("Vencimiento", "Due date"), doc.due ? exactDocumentDate(doc.due) : null],
    [t("Vendedor", "Sales rep"), doc.seller], [t("Ruta / territorio", "Route / territory"), doc.territory],
    [t("Locación", "Location"), doc.location], [t("Términos", "Terms"), doc.terms],
    [t("Creado", "Created"), doc.created], [t("Última modificación disponible", "Last available update"), doc.modified],
  ];
  const showCosts = detail?.lines.some((line) => "estimatedCost" in line);
  return <dialog ref={dialog} className="eva-profile-dialog eva-exact-document-dialog" aria-label={doc.number} onClose={onClose}>
    <header><h2>{doc.number}</h2><button className="secondary eva-dialog-close" type="button" aria-label={t("Cerrar", "Close")}
      onClick={() => dialog.current?.close()}><Icon name="close" /></button></header>
    <dl className="eva-document-fields">{fields.filter(([, value]) => Boolean(value)).map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {context === "billing" && /^[1-9]\d{0,17}$/.test(doc.id) &&
      <a href={transactionLink(doc.kind === "credit" ? "CM1" : "INV1", doc.id)} target="_blank" rel="noreferrer">
        {t("Abrir en NetSuite", "Open in NetSuite")}
      </a>}
    {error ? <p role="status">{t("No se pudo consultar el detalle adicional.", "Additional details could not be loaded.")}</p> :
      !detail && context !== "billing" && <p role="status">{t("Consultando detalle…", "Loading details…")}</p>}
    {detail && <>
      <h3>{t("Productos", "Products")}</h3>
      {detail.lines.length ? <div className="table-scroll"><table><thead><tr>
        {[t("Producto", "Product"), t("Cantidad", "Quantity"), t("Unidad", "Unit"), t("Precio", "Price"), t("Importe", "Amount"),
          ...(showCosts ? [t("Costo est.", "Est. cost"), t("Utilidad est.", "Est. profit"), t("Margen est.", "Est. margin")] : [])]
          .map((label) => <th key={label}>{label}</th>)}
      </tr></thead><tbody>{detail.lines.map((line, index) => <tr key={index}>
        <td>{line.item ?? "—"}</td><td>{line.quantity ?? "—"}</td><td>{line.unit ?? "—"}</td>
        <td>{exactDocumentMoney(line.unitPrice, doc.currency, false)}</td><td>{exactDocumentMoney(line.amount, doc.currency, false)}</td>
        {showCosts && <><td>{exactDocumentMoney(line.estimatedCost, doc.currency, false)}</td>
          <td>{exactDocumentMoney(line.estimatedProfit, doc.currency, false)}</td><td>{line.margin == null ? "—" : line.margin + "%"}</td></>}
      </tr>)}</tbody></table></div> : <p>{t("No hay líneas de producto disponibles en EVA.", "No product lines are available in EVA.")}</p>}
      <h3>{t("Pagos y créditos aplicados", "Applied payments and credits")}</h3>
      {detail.applications.length ? <ul>{detail.applications.map((entry, index) =>
        <li key={index}>{[entry.number, entry.type, entry.linkType, entry.appliedTo, exactDocumentDate(entry.date),
          exactDocumentMoney(entry.amount, doc.currency)].filter(Boolean).join(" · ")}</li>)}</ul> :
        <p>{t("No hay aplicaciones vinculadas disponibles en EVA.", "No linked applications are available in EVA.")}</p>}
    </>}
  </dialog>;
}
