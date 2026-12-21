"use client";

import { useEffect, useState } from "react";
import { usePortalText } from "./account-menu";
import { supabase } from "./client";
import { transactionLink } from "./document-links";
import { SharedModal } from "./shared-modal";
import { invoiceDate } from "./invoice-number";
import { creditAvailability } from "./credit-availability";
import { FinancialStatusBadge } from "./financial-status-badge";
import type { PrintableDocument, PrintableLine } from "./document-pdf";
import { DocumentPreview } from "./document-preview";
import { Button } from "./ui/shadcn/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";
import { Printer } from "lucide-react";

export type DocumentContext = "general" | "billing" | "sales" | "collections";
export type ExactDocument = {
  balancePending?:boolean;
  id: string; kind: "invoice" | "credit"; number: string; poNumber?: string | null; date: string | null; due: string | null;
  customer: string; seller?: string | null; territory?: string | null; location?: string | null;
  status?: string | null; currency?: string | null; amount?: number | null; balance?: number | null;
  observedAppliedPayments?: number | null; observedPaymentApplications?: number | null;
  verifiedSettlementDay?: string | null; verifiedDaysLate?: number | null;
  source?: string | null; terms?: string | null; created?: string | null; modified?: string | null; routeEligible: boolean; memo?: string | null;
};
type Detail = {
  document: ExactDocument;
  lines: (PrintableLine & { estimatedCost?: number | null; estimatedProfit?: number | null; margin?: number | null })[];
  applications: { number: string | null; date: string | null; type: string | null; linkType: string | null;
    appliedTo: string | null; amount: number | null; method?: string | null; reference?: string | null }[];
  commercialLineTotal?: number | null;
  print?: Partial<PrintableDocument>;
};

function documentRequest(companyId: string, reference: string, context: DocumentContext, document: ExactDocument) {
  return supabase!.rpc("eva_document_print_detail", {
    c: companyId, reference, context, document_id: document.id, kind: document.kind,
  });
}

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

export function ExactDocumentDialog({ companyId, document, reference, context, onClose, allowNetSuite = context === "billing" }: {
  companyId: string; document: ExactDocument; reference: string; context: DocumentContext; onClose: () => void; allowNetSuite?: boolean;
}) {
  const t = usePortalText();
  const [detail, setDetail] = useState<Detail>();
  const [error, setError] = useState(false);
  const [preview, setPreview] = useState<Blob>();
  const [generating, setGenerating] = useState(false);
  const [printError, setPrintError] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    void documentRequest(companyId,document.number,context,document).abortSignal(request.signal).then(({ data, error }) => {
      if (!request.signal.aborted) {
        const next = data as Detail | null;
        if (error || !next?.document || !Array.isArray(next.lines) || !Array.isArray(next.applications)) {
          setDetail(undefined);
          setError(true);
        } else {
          setError(false);
          setDetail(next);
        }
      }
    });
    return () => request.abort();
  }, [companyId, context, document, reference]);

  async function preparePreview() {
    setGenerating(true); setPrintError(false);
    try {
      const {data,error}=await supabase!.rpc("eva_document_print_with_profile",{
        c:companyId,reference:document.number,context,document_id:document.id,kind:document.kind,
      });
      const current=data as (Detail & {currentCompanyProfile?: import("./company-document-settings").CompanyDocumentProfile}) | null;
      if(error || !current?.document || !Array.isArray(current.lines) || !current.lines.length) throw new Error("missing_document");
      const {generateDocumentPdf}=await import("./document-pdf");
      setPreview(await generateDocumentPdf({...current.document,...current.print,lines:current.lines,commercialTotal:current.commercialLineTotal,currentCompanyProfile:current.currentCompanyProfile}));
    } catch {
      setPrintError(true);
    } finally {setGenerating(false);}
  }

  const doc = detail?.document ?? document;
  const credit = doc.kind === "credit" ? creditAvailability(doc) : null;
  const applicationTotal=(type:string)=>{
    const linked=detail?.applications.filter(row=>row.type===type) ?? [];
    return linked.length && linked.every(row=>row.amount!=null) ? linked.reduce((sum,row)=>sum+row.amount!,0) : null;
  };
  const fields = [
    [t("Cliente", "Customer"), doc.customer], [t("Fecha", "Date"), exactDocumentDate(doc.date)],
    [t("Importe original", "Original amount"), exactDocumentMoney(doc.amount, doc.currency)],
    [t("Pagos vinculados", "Linked payments"), exactDocumentMoney(applicationTotal("payment"),doc.currency)],
    [t("Créditos vinculados", "Linked credits"), exactDocumentMoney(applicationTotal("credit"),doc.currency)],
    [t("Saldo pendiente", "Remaining balance"), exactDocumentMoney(doc.balance, doc.currency)],
    [t("Suma de líneas comerciales","Commercial line total"), detail?.commercialLineTotal == null ? null : exactDocumentMoney(detail.commercialLineTotal,doc.currency,false)],
    [t("Estado en NetSuite", "NetSuite status"), doc.status],
    [t("Disponibilidad operativa", "Operational availability"), credit && {
      available: t("Disponible","Available"), expired: t("No disponible — Vencido","Unavailable — Expired"),
      applied: t("No disponible — Aplicado","Unavailable — Applied"), excluded: t("No disponible — Anulado o excluido","Unavailable — Voided or excluded"),
      unknown: t("Disponibilidad sin confirmar","Availability unconfirmed"),
    }[credit.state]],
    [t("Vencimiento", "Due date"), doc.due ? exactDocumentDate(doc.due) : null],
    [t("Vendedor", "Sales rep"), doc.seller], [t("Ruta / territorio", "Route / territory"), doc.territory],
    [t("Locación", "Location"), doc.location], [t("Términos", "Terms"), doc.terms],
    [t("Creado", "Created"), doc.created], [t("Última modificación disponible", "Last available update"), doc.modified],
  ];
  const showCosts = detail?.lines.some((line) => "estimatedCost" in line);
  return <SharedModal title={doc.number} onClose={onClose} className="sm:max-w-3xl">
    <div className="flex flex-wrap items-center gap-2">
      <FinancialStatusBadge document={doc} />
      {!!detail?.lines.length && <Button variant="outline" size="sm" disabled={generating} onClick={()=>void preparePreview()}>
        <Printer/>{generating?t("Preparando PDF…","Preparing PDF…"):t("Vista previa PDF","PDF preview")}
      </Button>}
    </div>
    {printError && <p role="alert">{t("No se pudo generar el PDF con los datos autorizados.","Could not generate the PDF with authorized data.")}</p>}
    <dl className="eva-document-fields">{fields.filter(([, value]) => Boolean(value)).map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {(doc.memo || document.memo) && <p><strong>Memo</strong> · {doc.memo || document.memo}</p>}
    {allowNetSuite && /^[1-9]\d{0,17}$/.test(doc.id) &&
      <a href={transactionLink(doc.kind === "credit" ? "CM1" : "INV1", doc.id)} target="_blank" rel="noreferrer">
        {t("Abrir en NetSuite", "Open in NetSuite")}
      </a>}
    {error ? <p role="status">{t("No se pudo consultar el detalle adicional.", "Additional details could not be loaded.")}</p> :
      !detail && <p role="status">{t("Consultando detalle…", "Loading details…")}</p>}
    {detail && <>
      <h3>{t("Productos", "Products")}</h3>
      {detail.lines.length ? <div className="table-scroll"><table><thead><tr>
        {[t("Producto", "Product"), t("Cantidad", "Quantity"), t("Unidad", "Unit"), t("Precio", "Price"), t("Importe", "Amount"),
          ...(showCosts ? [t("Costo est.", "Est. cost"), t("Utilidad est.", "Est. profit"), t("Margen est.", "Est. margin")] : [])]
          .map((label) => <th key={label}>{label}</th>)}
      </tr></thead><tbody>{detail.lines.map((line, index) => <tr key={index}>
        <td>{line.item ?? line.catalogName ?? "—"}
          {line.catalogName && line.item && line.catalogName !== line.item && <small className="block">{line.catalogName}</small>}
          {line.code && <small className="block text-muted-foreground">{line.code}</small>}</td><td>{line.quantity ?? "—"}</td><td>{line.unit ?? "—"}</td>
        <td>{exactDocumentMoney(line.unitPrice, doc.currency, false)}</td><td>{exactDocumentMoney(line.amount, doc.currency, false)}</td>
        {showCosts && <><td>{exactDocumentMoney(line.estimatedCost, doc.currency, false)}</td>
          <td>{exactDocumentMoney(line.estimatedProfit, doc.currency, false)}</td><td>{line.margin == null ? "—" : line.margin + "%"}</td></>}
      </tr>)}</tbody></table></div> : <p>{t("No hay líneas de producto disponibles en EVA.", "No product lines are available in EVA.")}</p>}
      <h3>{t("Pagos y créditos aplicados", "Applied payments and credits")}</h3>
      {detail.applications.length ? <Table>
        <TableHeader><TableRow>{[t("Documento","Document"),t("Fecha","Date"),t("Método","Method"),t("Referencia","Reference"),t("Aplicado","Applied")].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{detail.applications.map((entry,index)=><TableRow key={index}>
          <TableCell>{entry.number ?? "—"}<small className="block">{entry.type==="credit"?t("Crédito","Credit"):entry.type==="payment"?t("Pago","Payment"):entry.linkType}</small></TableCell>
          <TableCell>{exactDocumentDate(entry.date)}</TableCell><TableCell>{entry.method ?? "—"}</TableCell><TableCell>{entry.reference ?? "—"}</TableCell>
          <TableCell>{exactDocumentMoney(entry.amount,doc.currency)}</TableCell>
        </TableRow>)}</TableBody>
      </Table> : <p>{t("Las fuentes disponibles no contienen aplicaciones vinculadas.", "Available sources contain no linked applications.")}</p>}
    </>}
    {preview && <DocumentPreview number={doc.number} pdf={preview} onClose={()=>setPreview(undefined)}/>}
  </SharedModal>;
}
