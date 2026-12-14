"use client";

import { usePortalText } from "./account-menu";
import { useEffect, useState } from "react";
import { supabase } from "./client";
import { transactionLink } from "./document-links";
import { Icon } from "./eva-icon";
import { CustomerCue, CustomerSummary } from "./customer-cue";
import styles from "./customer-catalog.module.css";

export type DriverFinanceStop = { day: string; sheet: string; row: string };

type Kind = "invoices" | "credits" | "unappliedPayments";
type Document = { number: string; cents: number; id?: string; memo?: string };
type Snapshot = { kind: Kind; documents: Document[]; queried_at: string };
const baseKinds: Kind[] = ["invoices", "credits"];

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function CustomerFinances({ companyId, customerId, compact = false, internalOnly = false, driverStop }: { companyId: string; customerId: string; compact?: boolean; internalOnly?: boolean; driverStop?: DriverFinanceStop }) {
  const t = usePortalText();
  const kinds: Kind[] = driverStop ? baseKinds : [...baseKinds, "unappliedPayments"];
  const labels = { unappliedPayments: t("Pagos no aplicados (provisional)", "Unapplied payments (provisional)"), invoices: t("Facturas abiertas", "Open invoices"), credits: t("Créditos disponibles", "Available credits") };
  const [reconciliation,setReconciliation] = useState<{official:number; calculated:number; difference:number}|null>(null);
  const [cached, setCached] = useState<Snapshot[]>([]);
  const [authorized, setAuthorized] = useState<boolean>();
  const [revision, setRevision] = useState(0);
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
  }, [companyId, customerId, revision, day, sheet, row]);

  const hasBalance = kinds.every((kind) => cached.some((snapshot) => snapshot.kind === kind));
  const balance = reconciliation?.official != null ? money.format(reconciliation.official) : hasBalance ? money.format(cached.reduce((total, snapshot) =>
    total + snapshot.documents.reduce((sum, document) => sum + document.cents, 0), 0) / 100) : "—";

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
  if (authorized === false && !errors.general) return <small>{t("Saldos fuera de tu asignación.", "Balances outside your assignment.")}</small>;
  return <div className={compact ? styles.compactFinances : styles.finances} aria-busy={authorized === undefined}>
    <div className={styles.balance}><Icon name="wallet" /><div>{reconciliation?.official == null && hasBalance
      ? t("Saldo calculado", "Calculated balance") : t("Balance general", "Account balance")}
      <strong>{pending ? dots : balance}</strong></div></div>
    {kinds.map((kind) => {
      const snapshot = cached.find((row) => row.kind === kind);
      const docs = snapshot?.documents ?? [];
      const total = docs.reduce((sum, document) => sum + document.cents, 0);
      return <section className={kind === "credits" ? styles.creditCard : styles.invoiceCard} key={kind}>
        <CustomerCue icon={kind === "credits" ? "credit" : kind === "invoices" ? "invoice" : "wallet"}
          tone={kind === "credits" ? "credit" : "information"}>{labels[kind]}{snapshot && ` · ${docs.length}`}</CustomerCue>
        <strong>{pending ? dots : snapshot ? money.format((kind === "credits" ? Math.abs(total) : total) / 100) : "—"}</strong>
        {docs.length > 0 && <details><CustomerSummary icon="folder">{t("Ver documentos", "View documents")}</CustomerSummary><ul>{docs.map((document) => <li className={styles.documentRow} key={document.id || document.number}>
          {internalOnly ? <span>{document.number}</span> : <a href={transactionLink(document.number, document.id)} target="_blank" rel="noreferrer">{document.number}</a>}
          {!compact && <span>{money.format((kind === "credits" ? Math.abs(document.cents) : document.cents) / 100)}</span>}
          {document.memo && <small>{t("Memo", "Memo")} · {document.memo}</small>}
        </li>)}</ul></details>}
        {errors[kind] && <small role="alert">{errors[kind]}</small>}
      </section>;
    })}
    {reconciliation?.difference != null && <small> {t("Diferencia provisional", "Provisional difference")}: {money.format(reconciliation.difference)} · {t("Calculado", "Calculated")}: {money.format(reconciliation.calculated)}</small>}
    <div className={styles.financeTools}>
      {errors.general && <div className="row"><small role="alert">{errors.general === "financial_unavailable"
        ? t("No se pudieron consultar los saldos de este cliente.", "Could not load this customer’s balances.") : errors.general}</small>
        <button type="button" className="secondary" onClick={() => setRevision((value) => value + 1)}>
          <Icon name="refresh" /> Reintentar
        </button></div>}
      {!cached.length && authorized && !errors.general && <small>{t("Sin consulta guardada.", "No saved report.")}</small>}
    </div>
  </div>;
}
