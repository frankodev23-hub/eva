"use client";

import { usePortalText } from "./account-menu";
import styles from "./customer-catalog.module.css";
import { useState, type FormEvent } from "react";
import { supabase } from "./client";
import { CustomerDialog, customerName, type Customer } from "./customer-catalog";
import { CustomerFinances } from "./customer-finances";
import { transactionLink } from "./document-links";
import { Icon } from "./eva-icon";
import { ExactDocumentDialog, exactDocumentDate, exactDocumentMoney, exactDocumentReference, findExactDocuments,
  type DocumentContext, type ExactDocument } from "./exact-documents";

type Match = { label: string; detail?: string; href?: string; customer?: Customer; document?: ExactDocument; reference?: string };
export function GlobalSearch({ company, sellerOnly = false, context = "general", allowNetSuite = false }: {
  company: { id: string; netsuite_account: string | null }; sellerOnly?: boolean; context?: DocumentContext; allowNetSuite?: boolean;
}) {
  const t = usePortalText();
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Match[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [detailCustomer, setDetailCustomer] = useState<Customer>();
  const [detailDocument, setDetailDocument] = useState<{ document: ExactDocument; reference: string }>();
  const [documentMissing, setDocumentMissing] = useState(false);
  const [financeRevision, setFinanceRevision] = useState(0);
  const [open, setOpen] = useState(false);
  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = query.trim();
    if (term.length < 2) return;
    setOpen(true); setBusy(true); setError(""); setMatches(undefined); setDocumentMissing(false);
    try {
      const account = company.netsuite_account;
      const number = exactDocumentReference(term);
      if (account === "5616726" && number) {
        const records = await findExactDocuments(company.id, number, context);
        setDocumentMissing(!records.length);
        if (records.length) setMatches(records.map((document) => ({
          label: document.customer || document.number, document, reference: number,
          detail: [document.number, exactDocumentDate(document.date), exactDocumentMoney(document.amount, document.currency),
            document.kind === "credit" ? t("Nota de crédito", "Credit memo") : t("Factura", "Invoice"), document.status].filter(Boolean).join(" · "),
        })));
        else {
          const references = /^(INV|CM)/.test(number) ? [number] : ["INV" + number, "CM" + number];
          setMatches(allowNetSuite ? references.map((reference) => ({
            label: t("Buscar en NetSuite", "Search in NetSuite") + " · " + reference, href: transactionLink(reference),
          })) : []);
        }
      } else {
        const result = await (sellerOnly ? supabase!.rpc("filtered_customer_catalog", {
          target_company: company.id, query_text: term, page_number: 0, shared_catalog: false,
          filter_location: null, filter_route: null, filter_seller: null, filter_terms: null,
        }) : supabase!.rpc("search_customers", { target_company: company.id, query_text: term, page_number: 0 }));
        if (result.error) throw new Error(result.error.message);
        setMatches((result.data as Customer[]).slice(0, 10).map((row) => ({
          label: customerName(row), detail: String(row.fields["Customer Location"] ?? ""),
          customer: row,
        })));
      }
    } catch { setError(t("No se pudo completar la búsqueda.", "The search could not be completed.")); }
    finally { setBusy(false); }
  }
  return <><div className="eva-global-search" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
    <form onSubmit={(event) => void search(event)}>
      <input type="search" required minLength={2} maxLength={120} value={query} onChange={(event) => setQuery(event.target.value)}
        onFocus={() => { if (matches || busy) setOpen(true); }} aria-label={t("Buscar clientes, facturas o créditos", "Search customers, invoices or credits")}
        placeholder={t("Buscar clientes, INV o CM", "Search customers, INV or CM")} />
      <button className="secondary executive-search-submit" aria-label={t("Buscar", "Search")} disabled={busy} aria-busy={busy}>
        <Icon name={busy ? "refresh" : "search"} /><span>{t("Buscar", "Search")}</span>
      </button>
    </form>
    {open && <div className="eva-search-results eva-page-enter">
      <div className="eva-search-results-header"><b>{t("Resultados", "Results")}</b>
        <button type="button" className="secondary eva-compact-icon" aria-label={t("Cerrar resultados", "Close results")} onClick={() => setOpen(false)}><Icon name="close" /></button></div>
      {busy && <span className={styles.loadingDots} role="status" aria-label={t("Buscando", "Searching")}><i /><i /><i /></span>}
      {error && <p role="alert">{error}</p>}
      {documentMissing ? <p>{t("No se encontró un documento disponible en EVA con este número.", "No document is available in EVA for this number.")}</p> :
        matches?.length === 0 && <p>{t("Sin coincidencias.", "No matches.")}</p>}
      <ul>{matches?.map(({ label, detail, href, customer, document, reference }) => <li key={document ? document.kind + ":" + document.id : customer?.internal_id ?? JSON.stringify([label, href, detail])}>
        {customer ? <div className="eva-search-result-row">
          <div className="eva-search-result-identity">
            <button type="button" className="link" onClick={() => setDetailCustomer(customer)}><Icon name="store" /><strong>{label}</strong></button>
            <small>{[detail, customer.fields["Sales Rep"]].filter((part) => typeof part === "string" && part.trim()).join(" · ")}</small>
          </div>
          {company.netsuite_account !== "5616726" && <div className="eva-search-finances"><div className={`${styles.searchAmount} ${styles.searchBalance}`}><small><Icon name="wallet"/>{t("Balance", "Balance")}</small><b>{(() => {
            const raw = String(customer.fields.Balance ?? "").trim();
            const value = raw ? Number(raw.replace(/[$,]/g, "")) : NaN;
            return Number.isFinite(value) ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value) : "—";
          })()}</b></div></div>}
          {company.netsuite_account === "5616726" && <CustomerFinances key={financeRevision} companyId={company.id} customerId={customer.internal_id} compact />}
          <button type="button" className="secondary eva-dense-icon eva-search-open"
            onClick={() => setDetailCustomer(customer)} aria-label={t("Abrir ficha","Open customer card")}><Icon name="view" /></button>
        </div> : document && reference ? <div className="eva-search-document-row">
          <button className="link" type="button" onClick={() => {
            const handled = context === "billing" && !window.dispatchEvent(new CustomEvent("eva-billing-document-detail", {
              cancelable: true, detail: { companyId: company.id, document },
            }));
            if (!handled) setDetailDocument({ document, reference });
          }}><Icon name={document.kind === "credit" ? "credit" : "invoice"}/><b>{label}</b></button>
          <small>{detail}</small>
        </div> : <>{href ? <a href={href} target="_blank" rel="noreferrer">{label}</a> : <b>{label}</b>}{detail && <small>{detail}</small>}</>}
      </li>)}</ul>
    </div>}
  </div>
    {detailDocument && <ExactDocumentDialog key={detailDocument.document.kind + detailDocument.document.id}
      companyId={company.id} {...detailDocument} context={context} onClose={() => setDetailDocument(undefined)} />}
    {detailCustomer && <CustomerDialog key={detailCustomer.internal_id} customer={detailCustomer} companyId={company.id}
      account={company.netsuite_account} internalOnly={sellerOnly} showHistory={sellerOnly} onClose={() => { setDetailCustomer(undefined); setFinanceRevision((value) => value + 1); }} />}
  </>;
}
