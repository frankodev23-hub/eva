"use client";
import { observedBalance } from "./observed-balance";
import { useFinancialRevision } from "./use-financial-revision";


import { OpsLoader } from "./ops-loader";
import { usePortalText } from "./account-menu";
import { useEffect, useState, type ReactNode } from "react";
import { supabase } from "./client";
import { transactionLink } from "./document-links";
import { Icon } from "./eva-icon";
import { CustomerTabPanel, FinanceIndicators, type CustomerTab } from "./customer-card";
import { Button } from "./ui/shadcn/button";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "./ui/shadcn/accordion";
import { Separator } from "./ui/shadcn/separator";
import { operationalCreditTotal, type CreditSnapshotDocument } from "./credit-availability";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";
import styles from "./customer-catalog.module.css";
import cardStyles from "./customer-card.module.css";

export type DriverFinanceStop = { day: string; sheet: string; row: string };

type Kind = "invoices" | "credits" | "unappliedPayments";
type Document = { number: string; cents: number; id?: string; memo?: string };
type Snapshot = { kind: Kind; documents: Document[]; queried_at: string };
const baseKinds: Kind[] = ["invoices", "credits"];

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function CustomerFinances({ companyId, customerId, compact = false, internalOnly = false, driverStop, tab = "summary", summary, invoices, credits }: {
  companyId: string; customerId: string; compact?: boolean; internalOnly?: boolean; driverStop?: DriverFinanceStop;
  tab?: CustomerTab; summary?: ReactNode; invoices?: ReactNode; credits?: ReactNode;
}) {
  const t = usePortalText();
  const kinds: Kind[] = driverStop ? baseKinds : [...baseKinds, "unappliedPayments"];
  const labels = { unappliedPayments: t("Pagos no aplicados (provisional)", "Unapplied payments (provisional)"), invoices: t("Facturas abiertas", "Open invoices"), credits: t("Créditos disponibles", "Available credits") };
  const [reconciliation,setReconciliation] = useState<{official:number|null; calculated:number|null; difference:number|null; status?:string; observation?:{currency?:string|null;published:string|null;observed:string;publication:string;value:number|null}|null}|null>(null);
  const [operationalCredits, setOperationalCredits] = useState<number | null>(null);
  const [cached, setCached] = useState<Snapshot[]>([]);
  const [authorized, setAuthorized] = useState<boolean>();
  const [revision, setRevision] = useState(0);
  const published=useFinancialRevision(companyId);
  const [errors, setErrors] = useState<Partial<Record<Kind | "general", string>>>({});

  useEffect(() => {
    const listener = (event: Event) => {
      if ((event as CustomEvent<string>).detail === companyId) setRevision((value) => value + 1);
    };
    window.addEventListener("eva-sync-complete", listener);
    return () => window.removeEventListener("eva-sync-complete", listener);
  }, [companyId]);
  const { day, sheet, row } = driverStop ?? {};
  useEffect(() => {
    setOperationalCredits(null);
    if (compact || driverStop) return;
    const controller = new AbortController();
    void supabase!.rpc("eva_customer_open_credit_status", { c: companyId, k: customerId })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (!controller.signal.aborted && !error) setOperationalCredits(operationalCreditTotal(data as CreditSnapshotDocument[] | null));
      });
    return () => controller.abort();
  }, [compact, driverStop, companyId, customerId, revision,published]);
  useEffect(() => {
    const controller = new AbortController();
    if (day && sheet && row) {
      setErrors({}); setAuthorized(undefined); setCached([]);
      void supabase!.rpc("load_driver_stop_finances", {
        target_company: companyId, target_customer: customerId, target_day: day, target_sheet: sheet, target_row: row,
      }).abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) setErrors({ general: error.code === "57014" ? "La consulta de saldos tardó demasiado. Vuelve a intentar." : error.message });
        else setCached(data as Snapshot[]);
        setAuthorized(!error);
      });
      return () => controller.abort();
    }
    setErrors({}); setAuthorized(undefined); setCached([]); setReconciliation(null);
    let current = true;
    void Promise.all([
      supabase!.rpc("can_read_customer_finances", { target_company: companyId, target_customer: customerId }),
      supabase!.rpc("load_customer_financial_summary", { target_company: companyId, target_customer: customerId }),
      supabase!.rpc("ev_customer_reconciliation", {target_company:companyId,target_customer:customerId}),
    ]).then(([access, result, reconciliation]) => {
      if (!current) return;
      if (access.error || result.error) {
        setErrors({ general: "financial_unavailable" });
      }
      setAuthorized(access.data === true);
      if (!reconciliation.error) setReconciliation(reconciliation.data);
      if (result.data) {
        setCached(result.data as Snapshot[]);
        if (!access.error) setErrors({});
      }
    });
    return () => { current = false; };
  }, [companyId, customerId, revision, day, sheet, row,published]);

  const observation=reconciliation?.observation;
  const shown=observedBalance(reconciliation?.official,observation?.value,observation?.published??observation?.observed,observation?.currency);
  const balance=shown ? <>{money.format(shown.value)}{shown.provisional && <small> · {t("Provisional","Provisional")} · {new Date(shown.date).toLocaleString()}</small>}</> : !observation && reconciliation?.official!=null ? money.format(reconciliation.official) : "—";
  const pending = authorized === undefined && !errors.general;
  const dots = <span className={styles.loadingDots} role="status" aria-label={t("Cargando", "Loading")}><i /><i /><i /></span>;
  if (compact) return <div className={`${styles.financeIcons} eva-search-finances`}>
    <div className={`${styles.searchAmount} ${styles.searchBalance}`}><small><Icon name="wallet"/>{t("Balance", "Balance")}</small><b>{pending ? dots : balance}</b></div>
    {kinds.map((kind) => {
      const snapshot = cached.find((row) => row.kind === kind);
      const docs = snapshot?.documents ?? [];
      if (kind === "unappliedPayments" && !docs.length) return null;
      return <div className={`${styles.searchAmount} ${kind === "credits" ? styles.searchCredit : styles.searchInvoice}`}
        data-secondary={kind === "unappliedPayments"} key={kind}>
        <small><Icon name={kind === "credits" ? "credit" : kind === "invoices" ? "invoice" : "wallet"}/>
          {kind === "invoices" ? t("Facturas", "Invoices") : kind === "credits" ? t("Créditos", "Credits") : labels[kind]}</small>
        <b>{pending ? dots : snapshot ? money.format(docs.reduce((sum, item) => sum + item.cents, 0) / 100) : "—"}</b>
      </div>;
    })}
  </div>;
  const denied = authorized === false && !errors.general;
  const total = (kind: Kind) => {
    const report = cached.find((row) => row.kind === kind);
    if (!report || denied) return "—";
    const cents = report.documents.reduce((sum, doc) => sum + doc.cents, 0);
    return money.format((kind === "credits" ? Math.abs(cents) : cents) / 100);
  };
  const payment = cached.find((row) => row.kind === "unappliedPayments");
  function documents(kind: Kind) {
    if (denied) return <p className={cardStyles.note}>{t("Saldos fuera de tu asignación.", "Balances outside your assignment.")}</p>;
    const snapshot = cached.find((row) => row.kind === kind);
    if (pending) return <OpsLoader variant="table">{t("Cargando documentos…", "Loading documents…")}</OpsLoader>;
    if (!snapshot?.documents.length) return <p className={cardStyles.note}>{snapshot
      ? t("No hay documentos abiertos.", "No open documents.") : t("Sin consulta guardada.", "No saved report.")}</p>;
    return <Table>
      <TableHeader><TableRow><TableHead>{t("Documento", "Document")}</TableHead><TableHead className="text-right">{t("Importe", "Amount")}</TableHead></TableRow></TableHeader>
      <TableBody>{snapshot.documents.map((document) => <TableRow key={document.id || document.number}>
        <TableCell className="whitespace-normal">
          {internalOnly ? document.number : <a href={transactionLink(document.number, document.id)} target="_blank" rel="noreferrer">{document.number}</a>}
          {document.memo && <small className={cardStyles.documentMemo}>{t("Memo", "Memo")} · {document.memo}</small>}
        </TableCell>
        <TableCell className="text-right">{money.format((kind === "credits" ? Math.abs(document.cents) : document.cents) / 100)}</TableCell>
      </TableRow>)}</TableBody>
    </Table>;
  }
  const errorNotice = errors.general && <div className="flex flex-wrap items-center gap-2">
    <small role="alert">{errors.general === "financial_unavailable"
      ? t("No se pudieron consultar los saldos de este cliente.", "Could not load this customer’s balances.") : errors.general}</small>
    <Button type="button" variant="outline" size="sm" onClick={() => setRevision((value) => value + 1)}>{t("Reintentar", "Retry")}</Button>
  </div>;
  return <>
    <CustomerTabPanel tab="summary" active={tab}>
      <FinanceIndicators values={pending ? [dots,dots,dots] : [denied ? "—" : balance,total("invoices"),
        denied || operationalCredits == null ? "—" : money.format(operationalCredits / 100)]}/>
      {denied ? <p className={cardStyles.note}>{t("Saldos fuera de tu asignación.", "Balances outside your assignment.")}</p> : <>
        {observation?.observed && <small className={cardStyles.note} title={observation.publication}>
          NetSuite · {t("Corte financiero","Financial cutoff")} {new Date(observation.published??observation.observed).toLocaleString()}
        </small>}
        {reconciliation?.status!=="agrees" && <small className={cardStyles.note}>
          {t("Conciliación pendiente","Reconciliation pending")}
          {reconciliation?.calculated!=null&&<> · {t("Documentos","Documents")}: {money.format(reconciliation.calculated)}</>}
          {reconciliation?.difference!=null&&<> · {t("Diferencia","Difference")}: {money.format(reconciliation.difference)}</>}
        </small>}
        {cached.some((report)=>report.kind === "credits") && <p className={cardStyles.note}>
          {t("Créditos abiertos contables", "Accounting open credits")} · {total("credits")}</p>}
        {!!payment?.documents.length && <section>
          <h3>{labels.unappliedPayments} · {total("unappliedPayments")}</h3>
          {documents("unappliedPayments")}
        </section>}
      </>}
      {errorNotice}
      {summary}
    </CustomerTabPanel>
    {(["invoices","credits"] as const).map((kind) => <CustomerTabPanel key={kind} tab={kind} active={tab}>
      <h3>{kind === "credits" ? t("Créditos abiertos contables", "Accounting open credits") : labels[kind]}
        {!denied && cached.some((report) => report.kind === kind)
          ? ` · ${cached.find((report) => report.kind === kind)?.documents.length} · ${total(kind)}` : ""}</h3>
      {errorNotice || (!(kind === "invoices" ? invoices : credits) && documents(kind))}
      {(kind === "invoices" ? invoices : credits) && <><Separator/><h3>{kind==="invoices"?t("Historial de facturas","Invoice history"):t("Historial de notas de crédito","Credit memo history")}</h3>{kind === "invoices" ? invoices : credits}</>}
      {!!cached.find((report) => report.kind === kind)?.documents.length && !denied
        && (kind === "invoices" ? invoices : credits) && <Accordion type="single" collapsible>
          <AccordionItem value="accounting">
            <AccordionTrigger>{t("Ver documentos del saldo contable","View accounting balance documents")}</AccordionTrigger>
            <AccordionContent>{documents(kind)}</AccordionContent>
          </AccordionItem>
        </Accordion>}
    </CustomerTabPanel>)}
  </>;
}
