"use client";
import { observedBalance } from "./observed-balance";
import { useFinancialRevision } from "./use-financial-revision";


import { usePortalText } from "./account-menu";
import styles from "./global-search.module.css";
import { Fragment, useEffect, useState } from "react";
import { supabase } from "./client";
import { CustomerDialog, customerName, type Customer } from "./customer-catalog";

import { documentDay, operationalCreditTotal } from "./credit-availability";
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
import { ExactDocumentDialog, exactDocumentDate, exactDocumentMoney, exactDocumentReference,
  type DocumentContext, type ExactDocument } from "./exact-documents";

type Category = "all" | "customer" | "invoice" | "credit";
type Match = { label: string; detail?: string; href?: string; customer?: Customer; document?: ExactDocument; reference?: string };

function matchCategory(match: Match) {
  if (match.customer) return "customer";
  return match.document?.kind ?? (match.reference?.startsWith("CM") ? "credit" : "invoice");
}

export function GlobalSearch({ readOnly = false, company, sellerOnly = false, context = "general", allowNetSuite = false }: {
  company: { id: string; netsuite_account: string | null }; sellerOnly?: boolean; context?: DocumentContext; allowNetSuite?: boolean; readOnly?: boolean;
}) {
  const t = usePortalText();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category>("all");
  const [matches, setMatches] = useState<Match[]>();
  const [page,setPage] = useState(0);
  const [more,setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [detailCustomer, setDetailCustomer] = useState<Customer>();
  const [detailDocument, setDetailDocument] = useState<{ document: ExactDocument; reference: string }>();
  const [documentMissing, setDocumentMissing] = useState(false);

  const [open, setOpen] = useState(false);
  const revision=useFinancialRevision(company.id,open && query.trim().length>=2 && company.netsuite_account==="5616726");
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
        const docs = account === "5616726" && number && category !== "customer";
        const clients = category === "all" || category === "customer";
        const [documents,customers] = await Promise.all([
          docs ? supabase!.rpc("eva_ops_search", {c:company.id,exact_reference:number,lookup_context:context,page,category}).abortSignal(request.signal) : null,
          clients ? (sellerOnly ? supabase!.rpc("filtered_customer_catalog", {
            target_company:company.id,query_text:term,page_number:page,shared_catalog:false,
            filter_location:null,filter_route:null,filter_seller:null,filter_terms:null,
          }) : supabase!.rpc("search_customers",{target_company:company.id,query_text:term,page_number:page})).abortSignal(request.signal) : null,
        ]);
        if(request.signal.aborted)return;
        const rows = (documents?.data ?? []) as {document:ExactDocument}[];
        const people = (customers?.data ?? []) as Customer[];
        setMore(rows.length>20 || people.length>25);
        const results:Match[] = [
          ...people.slice(0,25).map(customer=>({customer,label:customerName(customer),detail:String(customer.fields["Customer Location"]??"")})),
          ...rows.slice(0,20).map(({document})=>({document,label:document.customer||document.number,reference:document.number})),
        ];
        if(documents?.error || customers?.error)setError(t("Consulta incompleta. Vuelve a intentarlo.","Incomplete search. Try again."));
        else if(docs && !results.length && !page && allowNetSuite && number && /^(INV|CM)\d{5,}$/.test(number)){
          setDocumentMissing(true);
          results.push({label:t("Buscar en NetSuite","Search in NetSuite"),href:transactionLink(number),reference:number});
        }
        setMatches(results);
      } catch {
        if (!request.signal.aborted) setError(t("No se pudo completar la búsqueda.", "The search could not be completed."));
      } finally { if (!request.signal.aborted) setBusy(false); }
    }
    return () => { request.abort(); window.clearTimeout(timer); };
  }, [open, revision, page, category, query, company.id, company.netsuite_account, sellerOnly, context, allowNetSuite, t]);

  function changeQuery(value: string) {
    setPage(0); setMore(false); setQuery(value);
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
    { title: t("Notas de crédito", "Credit memos"), icon: "credit", includes: (match: Match) => match.document?.kind === "credit" },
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
      <Tabs value={category} onValueChange={(value) => {setPage(0);setMore(false);setCategory(value as Category);}} className="gap-0">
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
            {busy && <div className="px-4 py-6 text-center text-sm text-muted-foreground" role="status"><span className="ops-spin" aria-label={t("Buscando…", "Searching…")}/></div>}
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
              <CommandGroup heading={title.toUpperCase()} aria-label={title}>
                {items.map((match, rowIndex) => {
                  const { label, detail, document, customer, href } = match;
                  const key = document ? document.kind + ":" + document.id : customer?.internal_id ?? href ?? label;
                  const seller = customer?.fields["Sales Rep"];
                  const location = customer ? detail?.split(":").at(-1)?.trim() : detail;
                  const metadata = sellerOnly ? "" : [location, typeof seller === "string" ? seller.trim() : null].filter(Boolean).join(" · ");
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
                        {document ? <div className={styles.metadata}><span>{document.number}</span>{document.kind==="credit" && document.poNumber && <span> · PO # {document.poNumber}</span>} · <time dateTime={documentDay(document.date) || undefined}>{exactDocumentDate(document.date)}</time></div>
                          : metadata && <div className={styles.metadata}>{metadata}</div>}
                      </div>
                    </div>
                    {customer && <>
                        <span className={styles.balance}><small className={styles.mobileAmountLabel}><Icon name="wallet"/>{t("Balance","Balance")}</small>{catalogBalance(customer,company.netsuite_account==="5616726")}</span>
                        <span className={styles.invoices}><small className={styles.mobileAmountLabel}><Icon name="invoice"/>{t("Facturas","Invoices")}</small>{openAmount(customer.fields.evaInvoiceCents)}</span>
                        <span className={styles.credits}><small className={styles.mobileAmountLabel}><Icon name="credit"/>{t("Créditos","Credits")}</small>{openAmount(availableCredits(customer.fields.evaOpenCredits))}</span>
                      </>}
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
          {!busy && (page>0||more) && <div className="flex justify-between p-2">
            <Button disabled={!page} onClick={()=>setPage(page-1)}>{t("Anterior","Previous")}</Button>
            <Button disabled={!more} onClick={()=>setPage(page+1)}>{t("Siguiente","Next")}</Button>
          </div>}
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
      account={company.netsuite_account} sellerView={sellerOnly} internalOnly={sellerOnly || readOnly} readOnly={readOnly} onClose={() => setDetailCustomer(undefined)} />}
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
      {doc.balancePending ? <small>{t("Actualización pendiente","Update pending")}</small> : <FinancialStatusBadge document={doc} className={styles.status} />}
      {status && <small>NetSuite · {status}</small>}
    </div>
  </div>;
}

function catalogBalance(customer: Customer,cad:boolean) {
  const fields=customer.fields;
  const observed=typeof fields.evaBalanceObserved==="string"?fields.evaBalanceObserved:null;
  const raw=String(fields.Balance??"").trim();
  const value=raw?Number(raw.replace(/[$,]/g,"")):NaN;
  if(cad){
    const result=fields.evaBalanceRun && observedBalance(fields.Balance,fields.evaBalanceHistorical,observed,fields.evaBalanceCurrency);
    if(!result)return <small>— · Pendiente</small>;
    return <span title={new Date(result.date).toLocaleString()}>
      {new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(result.value)}
      {result.provisional && <small> · Provisional · {new Date(result.date).toLocaleString()}</small>}
    </span>;
  }
  const text=Number.isFinite(value)?new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(value):"—";
  return <span title={observed?"NetSuite · "+new Date(observed).toLocaleString():undefined}>{text}</span>;
}

const openMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function openAmount(cents: unknown) {
  return typeof cents === "number" && Number.isSafeInteger(cents) ? openMoney.format(cents / 100) : "—";
}

function availableCredits(value: unknown) {
  if (!Array.isArray(value) || !value.every(doc => Number.isSafeInteger(doc?.cents))) return null;
  return operationalCreditTotal(value);
}
