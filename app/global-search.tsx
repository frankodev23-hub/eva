"use client";

import { usePortalText } from "./account-menu";
import { ExternalLink } from "lucide-react";
import styles from "./customer-catalog.module.css";
import { useState, type FormEvent } from "react";
import { message, supabase } from "./client";
import { CustomerDialog, customerName, customerRecordLink, type Customer } from "./customer-catalog";
import { CustomerFinances } from "./customer-finances";
import { transactionLink } from "./document-links";
import { Icon } from "./eva-icon";
import { invoiceQuery } from "./invoice-number";
import { requestNetSuite } from "./netsuite-bridge";

type Match = { label: string; detail?: string; href?: string; customer?: Customer };
export function GlobalSearch({ company, sellerOnly = false }: { company: { id: string; netsuite_account: string | null }; sellerOnly?: boolean }) {
  const t = usePortalText();
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Match[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [detailCustomer, setDetailCustomer] = useState<Customer>();
  const [financeRevision, setFinanceRevision] = useState(0);
  const [open, setOpen] = useState(false);
  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = query.trim();
    if (term.length < 2) return;
    setOpen(true); setBusy(true); setError(""); setMatches(undefined);
    try {
      const account = company.netsuite_account;
      const number = invoiceQuery(term);
      if (sellerOnly && number) {
        const result = await supabase!.rpc("read_eva_transaction_archive", {
          target_company: company.id, document_kind: number.startsWith("CM") ? "credit" : "invoice", search_term: number,
        });
        if (result.error) throw new Error(result.error.message);
        const records = result.data as { id: string; document: { number: string; customer: string; date?: string; amount?: number; status?: string } }[];
        setMatches(records.filter(({ document }) => document.number.toUpperCase() === number).map(({ document }) => ({
          label: document.number,
          detail: [document.customer,document.date,document.status,document.amount == null ? "" :
            new Intl.NumberFormat("en-US",{ style: "currency", currency: "USD" }).format(document.amount / 100)].filter(Boolean).join(" · "),
        })));
      } else if (account === "5616726" && number) {
        const fallback = { label: number, detail: "Buscar número exacto en NetSuite", href: transactionLink(number) };
        setMatches([fallback]);
        if (!number.startsWith("CM")) {
          const saved = await supabase!.rpc("cached_sales_invoice", { target_company: company.id, reference: number });
          if (saved.data?.some((row: { invoice_id?: string }) => row.invoice_id)) {
            setMatches(saved.data.map((row: { number: string; invoice_id?: string; customer: string }) => ({
              label: row.number, detail: row.customer, href: transactionLink(row.number, row.invoice_id),
            })));
            return;
          }
        }
        try {
          const report = await requestNetSuite<{ invoices?: { document: string; customer: string; invoiceId?: string }[] }>({
            type: "eva-read-cad-invoices-range", from: "1900-01-01", to: "", documentNumber: number,
            locationId: "@ALL@", credit: number.startsWith("CM"),
          });
          setMatches(report.invoices?.length ? report.invoices.map((row) => ({
            label: number, detail: row.customer, href: transactionLink(number, row.invoiceId),
          })) : [fallback]);
        } catch { /* The exact search link remains usable without the extension. */ }
      } else {
        const result = await (sellerOnly ? supabase!.rpc("filtered_customer_catalog", {
          target_company: company.id, query_text: term, page_number: 0, shared_catalog: false,
          filter_location: null, filter_route: null, filter_seller: null, filter_terms: null,
        }) : supabase!.rpc("search_customers", { target_company: company.id, query_text: term, page_number: 0 }));
        if (result.error) throw new Error(result.error.message);
        setMatches((result.data as Customer[]).slice(0, 10).map((row) => ({
          label: customerName(row), detail: String(row.fields["Customer Location"] ?? ""),
          href: sellerOnly ? undefined : customerRecordLink(account, row.internal_id), customer: row,
        })));
      }
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  return <><div className="eva-global-search" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
    <form onSubmit={(event) => void search(event)}>
      <input type="search" required minLength={2} maxLength={120} value={query} onChange={(event) => setQuery(event.target.value)}
        onFocus={() => { if (matches || busy) setOpen(true); }} aria-label={t("Buscar clientes, facturas o créditos", "Search customers, invoices or credits")}
        placeholder={t("Buscar clientes, INV o CM", "Search customers, INV or CM")} />
      <button className="secondary" aria-label={t("Buscar", "Search")} disabled={busy} aria-busy={busy}><Icon name={busy ? "refresh" : "search"} /></button>
    </form>
    {open && <div className="eva-search-results eva-page-enter">
      <div className="eva-dashboard-heading"><b>{t("Resultados", "Results")}</b>
        <button type="button" className="secondary" aria-label={t("Cerrar resultados", "Close results")} onClick={() => setOpen(false)}><Icon name="close" /></button></div>
      {busy && <span className={styles.loadingDots} role="status" aria-label={t("Buscando", "Searching")}><i /><i /><i /></span>}
      {error && <p role="alert">{error}</p>}
      {matches?.length === 0 && <p>{t("Sin coincidencias.", "No matches.")}</p>}
      <ul>{matches?.map(({ label, detail, href, customer }) => <li key={customer?.internal_id ?? JSON.stringify([label, href, detail])}>
        {customer ? <div className={styles.searchResult}>
          <div className={styles.searchIdentity}><b title={label}>{label}</b>{detail && <small title={detail}>{detail}</small>}</div>
          {company.netsuite_account !== "5616726" && <div className={`${styles.searchAmount} ${styles.searchBalance}`}><small>{t("Balance", "Balance")}</small><b>{(() => {
            const raw = String(customer.fields.Balance ?? "").trim();
            const value = raw ? Number(raw.replace(/[$,]/g, "")) : NaN;
            return Number.isFinite(value) ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value) : "—";
          })()}</b></div>}
          {company.netsuite_account === "5616726" && <CustomerFinances key={financeRevision} companyId={company.id} customerId={customer.internal_id} compact />}
          <div className={styles.searchIcons}>
            <button type="button" className={styles.smallIcon} title="Vista rápida" aria-label="Vista rápida" onClick={() => setDetailCustomer(customer)}><Icon name="view" /></button>
            {href && <a className={styles.smallIcon} href={href} target="_blank" rel="noreferrer" title="Abrir en NetSuite" aria-label="Abrir en NetSuite"><ExternalLink size={15} /></a>}
          </div>
        </div> : <>{href ? <a href={href} target="_blank" rel="noreferrer">{label}</a> : <b>{label}</b>}{detail && <small>{detail}</small>}</>}
      </li>)}</ul>
    </div>}
  </div>
    {detailCustomer && <CustomerDialog key={detailCustomer.internal_id} customer={detailCustomer} companyId={company.id}
      account={company.netsuite_account} internalOnly={sellerOnly} showHistory={sellerOnly} onClose={() => { setDetailCustomer(undefined); setFinanceRevision((value) => value + 1); }} />}
  </>;
}
