"use client";

import { usePortalText } from "./account-menu";
import styles from "./global-search.module.css";
import { Fragment, useEffect, useState } from "react";
import { supabase } from "./client";
import { CustomerDialog, customerName, type Customer } from "./customer-catalog";
import { CustomerFinances } from "./customer-finances";
import { documentDay } from "./credit-availability";
import { FinancialStatusBadge } from "./financial-status-badge";
import { ActionTooltip } from "./ui/action-tooltip";
import { Badge } from "./ui/shadcn/badge";
import { transactionLink } from "./document-links";
import { Icon } from "./eva-icon";
import { Button } from "./ui/shadcn/button";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "./ui/shadcn/command";
import { Kbd } from "./ui/shadcn/kbd";
import { Separator } from "./ui/shadcn/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/shadcn/tabs";
import { ExactDocumentDialog, exactDocumentDate, exactDocumentMoney, exactDocumentReference, findExactDocuments,
  type DocumentContext, type ExactDocument } from "./exact-documents";

type Category = "all" | "customer" | "invoice" | "credit";
type Match = { label: string; detail?: string; href?: string; customer?: Customer; document?: ExactDocument; reference?: string };

function matchCategory(match: Match) {
  if (match.customer) return "customer";
  return match.document?.kind ?? (match.reference?.startsWith("CM") ? "credit" : "invoice");
}

export function GlobalSearch({ company, sellerOnly = false, context = "general", allowNetSuite = false }: {
  company: { id: string; netsuite_account: string | null }; sellerOnly?: boolean; context?: DocumentContext; allowNetSuite?: boolean;
}) {
  const t = usePortalText();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category>("all");
  const [matches, setMatches] = useState<Match[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [detailCustomer, setDetailCustomer] = useState<Customer>();
  const [detailDocument, setDetailDocument] = useState<{ document: ExactDocument; reference: string }>();
  const [documentMissing, setDocumentMissing] = useState(false);

  const [open, setOpen] = useState(false);
  useEffect(() => {
    const term = query.trim();
    if (!open || term.length < 2) return;
    const request = new AbortController();
    const timer = window.setTimeout(() => void search(), 350);
    async function search() {
      setBusy(true); setError(""); setMatches(undefined); setDocumentMissing(false);
      try {
        const account = company.netsuite_account;
        const number = exactDocumentReference(term);
        if (account === "5616726" && number) {
          const records = await findExactDocuments(company.id, number, context, request.signal);
          if (request.signal.aborted) return;
          setDocumentMissing(!records.length);
          if (records.length) setMatches(records.map((document) => ({
            label: document.customer || document.number, document, reference: number,
          })));
          else {
            const references = /^(INV|CM)/.test(number) ? [number] : ["INV" + number, "CM" + number];
            setMatches(allowNetSuite ? references.map((reference) => ({
              label: t("Buscar en NetSuite", "Search in NetSuite") + " · " + reference, href: transactionLink(reference), reference,
            })) : []);
          }
        } else {
          const result = await (sellerOnly ? supabase!.rpc("filtered_customer_catalog", {
            target_company: company.id, query_text: term, page_number: 0, shared_catalog: false,
            filter_location: null, filter_route: null, filter_seller: null, filter_terms: null,
          }) : supabase!.rpc("search_customers", { target_company: company.id, query_text: term, page_number: 0 })).abortSignal(request.signal);
          if (request.signal.aborted) return;
          if (result.error) throw new Error(result.error.message);
          setMatches((result.data as Customer[]).slice(0, 10).map((row) => ({
            label: customerName(row), detail: String(row.fields["Customer Location"] ?? ""),
            customer: row,
          })));
        }
      } catch {
        if (!request.signal.aborted) setError(t("No se pudo completar la búsqueda.", "The search could not be completed."));
      } finally { if (!request.signal.aborted) setBusy(false); }
    }
    return () => { request.abort(); window.clearTimeout(timer); };
  }, [open, query, company.id, company.netsuite_account, sellerOnly, context, allowNetSuite, t]);

  function changeQuery(value: string) {
    setQuery(value);
    setMatches(undefined);
    setError("");
    setDocumentMissing(false);
    setBusy(value.trim().length >= 2);
  }

  function select(match: Match) {
    setOpen(false);
    const { customer, document, reference, href } = match;
    if (customer) setDetailCustomer(customer);
    else if (document && reference) {
      const handled = context === "billing" && !window.dispatchEvent(new CustomEvent("eva-billing-document-detail", {
        cancelable: true, detail: { companyId: company.id, document },
      }));
      if (!handled) setDetailDocument({ document, reference });
    } else if (href) window.open(href, "_blank", "noopener,noreferrer");
  }
  const groups = [
    { title: t("Clientes", "Customers"), icon: "store", includes: (match: Match) => !!match.customer },
    { title: t("Facturas", "Invoices"), icon: "invoice", includes: (match: Match) => match.document?.kind === "invoice" },
    { title: t("Créditos", "Credits"), icon: "credit", includes: (match: Match) => match.document?.kind === "credit" },
    { title: "NetSuite", icon: "search", includes: (match: Match) => !!match.href },
  ] as const;
  const filtered = matches?.filter((match) => category === "all" || matchCategory(match) === category) ?? [];
  const visibleGroups = groups.map((group) => ({ ...group, items: filtered.filter(group.includes) })).filter(({items}) => items.length);
  const filters = [
    ["all", t("Todos", "All")], ["customer", t("Clientes", "Customers")],
    ["invoice", t("Facturas", "Invoices")], ["credit", t("Créditos", "Credits")],
  ] as const;
  const [viewport, setViewport] = useState<{top: number; height: number}>();
  useEffect(() => {
    if (!open) return;
    const visible = window.visualViewport;
    if (!visible) return;
    const update = () => setViewport({top: visible.offsetTop, height: visible.height});
    update();
    visible.addEventListener("resize", update);
    visible.addEventListener("scroll", update);
    return () => {
      visible.removeEventListener("resize", update);
      visible.removeEventListener("scroll", update);
    };
  }, [open]);
  const viewportStyle = viewport ? {
    "--search-viewport-top": `${viewport.top}px`,
    "--search-viewport-height": `${viewport.height}px`,
  } as React.CSSProperties : undefined;
  return <>
    <Button type="button" variant="ghost" className="w-full min-w-0 justify-start gap-1.5 bg-muted px-2 text-muted-foreground md:h-8 md:gap-2"
      aria-haspopup="dialog" aria-label={t("Buscar en EVA", "Search EVA")} onClick={() => setOpen(true)}>
      <Icon name="search"/><span className="min-w-0 truncate text-xs">
        <span className="md:hidden">{t("Buscar facturas, clientes…", "Search invoices, customers…")}</span>
        <span className="hidden md:inline">{t("Buscar clientes, INV o CM", "Search customers, INV or CM")}</span>
      </span>
    </Button>
    <CommandDialog title={t("Buscar en EVA", "Search EVA")} description={t("Busca clientes, facturas y créditos.", "Search customers, invoices and credits.")}
      open={open} onOpenChange={setOpen} shouldFilter={false} contentStyle={viewportStyle} className="eva-command sm:max-w-[48rem]">
      <CommandInput value={query} onValueChange={changeQuery} maxLength={120}
        placeholder={t("Buscar clientes, INV o CM", "Search customers, INV or CM")}/>
      <Tabs value={category} onValueChange={(value) => setCategory(value as Category)} className="gap-0">
        <div className={styles.filterBar}>
          <TabsList aria-label={t("Categoría de búsqueda", "Search category")} onKeyDown={(event) => {
            if (["Enter", " ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
              event.stopPropagation();
            }
          }}>
            {filters.map(([value, label]) => <TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}
          </TabsList>
        </div>
        <Separator/>
        <TabsContent value={category}>
          <CommandList className="max-h-[min(60dvh,26rem)]" aria-busy={busy}>
            {busy && <div className="px-4 py-6 text-center text-sm text-muted-foreground" role="status">{t("Buscando…", "Searching…")}</div>}
            {error && <div className="px-4 py-6 text-center text-sm" role="alert">{error}</div>}
            {!busy && !error && !visibleGroups.length && <CommandEmpty>
              {query.trim().length < 2 ? t("Ingresa al menos dos caracteres.", "Enter at least two characters.") :
                documentMissing ? t("El documento no está disponible en EVA.", "The document is unavailable in EVA.") : t("Sin coincidencias.", "No matches.")}
            </CommandEmpty>}
            {visibleGroups.map(({ title, icon, items }, index) => <div key={title}>
              {index > 0 && <Separator/>}
              {icon === "store" && <div className={styles.columns}>
                <span className={styles.clientHeading}>{t("Cliente", "Customer")}</span>
                <span className={styles.balance}><Icon name="wallet"/>{t("Balance", "Balance")}</span>
                <span className={styles.invoices}><Icon name="invoice"/>{t("Facturas", "Invoices")}</span>
                <span className={styles.credits}><Icon name="credit"/>{t("Créditos", "Credits")}</span>
              </div>}
              <CommandGroup heading={icon === "store" ? undefined : title} aria-label={title}>
                {items.map((match, rowIndex) => {
                  const { label, detail, document, customer, href } = match;
                  const key = document ? document.kind + ":" + document.id : customer?.internal_id ?? href ?? label;
                  const seller = customer?.fields["Sales Rep"];
                  const location = customer ? detail?.split(":").at(-1)?.trim() : detail;
                  const metadata = [location, typeof seller === "string" ? seller.trim() : null].filter(Boolean).join(" · ");
                  return <Fragment key={key}>
                    {rowIndex > 0 && <Separator className="sm:hidden"/>}
                    <CommandItem value={key} onSelect={() => select(match)}
                    className={customer ? styles.customerRow : styles.documentRow} data-seller-customer={sellerOnly && !!customer || undefined}>
                    <div className={styles.identity}>
                      <Icon name={icon}/>
                      <div className={styles.names}>
                        <div className={styles.name}>{label}</div>
                        {sellerOnly && customer && typeof customer.fields.Terms === "string" && customer.fields.Terms.trim() &&
                          <Badge variant="secondary" className={styles.sellerTerms}>{customer.fields.Terms.trim()}</Badge>}
                        {document ? <div className={styles.metadata}><span>{document.number}</span> · <time dateTime={documentDay(document.date) || undefined}>{exactDocumentDate(document.date)}</time></div>
                          : metadata && !(sellerOnly && customer) && <div className={styles.metadata}>{metadata}</div>}
                      </div>
                    </div>
                    {customer && (company.netsuite_account === "5616726"
                      ? <CustomerFinances companyId={company.id} customerId={customer.internal_id} compact/>
                      : <>
                        <span className={styles.balance}><small className={styles.mobileAmountLabel}><Icon name="wallet"/>{t("Balance","Balance")}</small>{catalogBalance(customer)}</span>
                        <span className={styles.invoices}><small className={styles.mobileAmountLabel}><Icon name="invoice"/>{t("Facturas","Invoices")}</small>—</span>
                        <span className={styles.credits}><small className={styles.mobileAmountLabel}><Icon name="credit"/>{t("Créditos","Credits")}</small>—</span>
                      </>)}
                    {document && <DocumentAmounts document={document}/>}
                    <ActionTooltip label={t("Abrir ficha","Open record")}>
                      <Button asChild variant="ghost" size="icon" className={styles.open}>
                        <span aria-hidden="true"><Icon name="view"/></span>
                      </Button>
                    </ActionTooltip>
                    </CommandItem>
                  </Fragment>;
                })}
              </CommandGroup>
            </div>)}
          </CommandList>
        </TabsContent>
      </Tabs>
      <div className={styles.shortcuts}>
        <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> {t("Navegar", "Navigate")}</span>
        <span><Kbd>Enter</Kbd> {t("Abrir", "Open")}</span>
        <span><Kbd>Esc</Kbd> {t("Cerrar", "Close")}</span>
      </div>
    </CommandDialog>
    {detailDocument && <ExactDocumentDialog key={detailDocument.document.kind + detailDocument.document.id}
      companyId={company.id} {...detailDocument} context={context} onClose={() => setDetailDocument(undefined)} />}
    {detailCustomer && <CustomerDialog key={detailCustomer.internal_id} customer={detailCustomer} companyId={company.id}
      account={company.netsuite_account} internalOnly={sellerOnly} showHistory={sellerOnly} onClose={() => setDetailCustomer(undefined)} />}
  </>;
}

function DocumentAmounts({ document: doc }: { document: ExactDocument }) {
  const t = usePortalText();
  const status = doc.status?.trim() ?? "";
  return <div className={styles.documentAmounts}>
    <div className={styles.amounts}>
      <strong>{exactDocumentMoney(doc.amount,doc.currency)}</strong>
      {doc.balance != null && <small>{t("Saldo","Balance")} {exactDocumentMoney(doc.balance,doc.currency)}</small>}
    </div>
    <div className={styles.documentStatus}>
      <FinancialStatusBadge document={doc} className={styles.status} />
      {status && <small>NetSuite · {status}</small>}
    </div>
  </div>;
}

function catalogBalance(customer: Customer) {
  const raw = String(customer.fields.Balance ?? "").trim();
  const value = raw ? Number(raw.replace(/[$,]/g, "")) : NaN;
  return Number.isFinite(value) ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value) : "—";
}
