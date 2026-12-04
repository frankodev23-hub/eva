"use client";

import { usePortalText } from "./account-menu";
import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent } from "react";
import { message } from "./client";
import { Icon } from "./eva-icon";
import { syncCustomerCatalog } from "./netsuite-sync";
import { syncTransactionArchive, type SyncKind } from "./transaction-archive";

import styles from "./master-sync.module.css";

type Option = SyncKind | "catalog";
type Result = { option: Option; count?: number; warning?: string; error?: string };
const options: Option[] = ["invoice", "credit", "other", "catalog"];
const icons = { invoice: "invoice", credit: "wallet", other: "folder", catalog: "people" } as const;


export function MasterSync({ companyId, token, admin, reload }: {
  companyId: string; token: string; admin: boolean; reload: () => void; revision: number;
}) {
  const t = usePortalText();
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Option[]>(["invoice"]);
  const [references, setReferences] = useState({ invoice: "", credit: "" });
  const [results, setResults] = useState<Result[]>([]);
  const [activeOption, setActiveOption] = useState<Option>();
  const [open, setOpen] = useState(false);
  const running = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const labels = { invoice: t("Facturas", "Invoices"), credit: t("Créditos", "Credits"),
    other: t("Otros tipos", "Other types"), catalog: t("Clientes y vendedores", "Customers and sales reps") };

  function refreshViews() {
    window.dispatchEvent(new CustomEvent("eva-sync-complete", { detail: companyId }));
    reload();
  }

  function openSync() {
    if (!admin) {
      refreshViews();
      return;
    }
    const panel = dialog.current;
    if (panel && !panel.open) panel.showModal();
    setOpen(true);
  }

  const showSync = useEffectEvent(openSync);
  useEffect(() => {
    const request = (event: Event) => {
      if ((event as CustomEvent<string>).detail === companyId) showSync();
    };
    window.addEventListener("eva-sync-request", request);
    return () => window.removeEventListener("eva-sync-request", request);
  }, [companyId]);

  async function sync(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!admin || running.current || !selected.length) return;
    const queue = options.filter((option) => selected.includes(option)).map((option) => ({
      option,
      number: option === "invoice" || option === "credit" ? references[option].trim().toUpperCase().replace(/\s+/g, "") : "",
    }));
    const invalid = queue.filter(({ option, number }) => number &&
      !(option === "invoice" ? /^INV\d{1,18}$/ : /^CM\d{1,18}$/).test(number));
    if (invalid.length) {
      setResults(invalid.map(({ option }) => ({ option, error: option === "invoice" ?
        t("Usa el número completo, por ejemplo INV123.", "Use the full number, e.g. INV123.") :
        t("Usa el número completo, por ejemplo CM123.", "Use the full number, e.g. CM123.") })));
      return;
    }

    running.current = true;
    setBusy(true); setResults([]);
    let succeeded = false;
    try {
      for (const { option, number } of queue) {
        setActiveOption(option);
        try {
          let count: number;
          let warning: string | undefined;
          if (option === "catalog") {
            const today = new Intl.DateTimeFormat("sv-SE", {
              timeZone: "America/New_York", dateStyle: "short",
            }).format(new Date());
            const shift = (days: number) => new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10);
            const totals = await syncCustomerCatalog(companyId, token, { from: shift(-1), to: shift(7) });
            count = totals.created + totals.updated;
          } else {
            const archived = await syncTransactionArchive(companyId, option, number || undefined);
            count = archived.count;
            warning = archived.reconciliationError ?? (archived.unverified ?
              t(`${archived.unverified} créditos sin verificar.`, `${archived.unverified} credits unverified.`) : undefined);
          }
          setResults((current) => [...current, { option, count, warning }]);
          succeeded = true;
        } catch (reason) {
          const detail = message(reason);
          const code = typeof reason === "object" && reason !== null && "code" in reason ? reason.code : null;
          const missingMigration = code === "PGRST202" || code === "42883";
          setResults((current) => [...current, { option, error: missingMigration ?
            t("Falta una función de sincronización en Supabase. Revisa las migraciones del proyecto publicado.", "The sync function is missing in Supabase. Check the deployed project's migrations.") :
            /sincronización activa/.test(detail) ?
            t("Hay otra actualización en curso. Intenta cuando termine.", "Another update is running. Try again when it finishes.") : detail }]);
        }
      }
      if (succeeded) refreshViews();
    } finally {
      running.current = false;
      setActiveOption(undefined);
      setBusy(false);
    }
  }

  return <div className="eva-master-sync">
    <button type="button" className="secondary" onClick={openSync} aria-haspopup={admin ? "dialog" : undefined} aria-expanded={admin ? open : undefined}>
      <Icon name="refresh" />{admin ? t("Actualizar datos", "Sync data") : t("Recargar datos", "Reload data")}
    </button>
    {admin && <dialog ref={dialog} aria-labelledby={titleId} onClose={() => setOpen(false)} className={styles.panel}>
      <header className={styles.header}>
        <span className={styles.headerIcon}><Icon name="refresh" /></span>
        <strong id={titleId}>{t("Actualizar datos", "Sync data")}</strong>
        <button type="button" className={`secondary ${styles.close}`} aria-label={t("Cerrar", "Close")} onClick={() => dialog.current?.close()}>
          <Icon name="close" />
        </button>
      </header>
      <form onSubmit={(event) => void sync(event)} aria-busy={busy}>
        <fieldset className={styles.selection} disabled={busy}>
          <legend>{t("Reportes", "Reports")}</legend>
          {options.map((option) => {
            const checked = selected.includes(option);
            return <label className={styles.option} key={option}>
              <span className={styles.optionIcon}><Icon name={icons[option]} /></span>
              <span className={styles.optionLabel}>{labels[option]}</span>
              <span className={styles.switch}>
                <input type="checkbox" role="switch" checked={checked} onChange={(event) => {
                  const enabled = event.target.checked;
                  setSelected((current) => enabled ? [...current, option] : current.filter((item) => item !== option));
                }} />
                <span aria-hidden="true" />
              </span>
            </label>;
          })}
          {(selected.includes("invoice") || selected.includes("credit")) && <details className={styles.references}>
            <summary>{t("Buscar un documento específico", "Find a specific document")}</summary>
            {(["invoice", "credit"] as const).filter((kind) => selected.includes(kind)).map((kind) => <label key={kind}>
              {kind === "invoice" ? t("Número de factura", "Invoice number") : t("Número de crédito", "Credit number")}
              <input value={references[kind]} onChange={(event) => {
                const value = event.target.value;
                setReferences((current) => ({ ...current, [kind]: value }));
              }} maxLength={24} placeholder={kind === "invoice" ? "INV123" : "CM123"} />
            </label>)}
          </details>}
          <button type="submit" className={styles.submit} disabled={!selected.length} aria-busy={busy}>
            <Icon name="refresh" />{busy ? t("Actualizando…", "Updating…") : t("Actualizar", "Update")}
            {selected.length > 0 && <span>{selected.length}</span>}
          </button>
        </fieldset>
      </form>
      {(activeOption || results.length > 0) && <div className={styles.results} aria-live="polite">
        {activeOption && <div className={styles.result}><span>{labels[activeOption]}</span><small>{t("En curso", "In progress")}</small></div>}
        {results.map(({ option, count, warning, error }) => <div className={styles.result} key={option}>
          <span>{labels[option]}</span>
          {error ? <small className={styles.error} role="alert">{error}</small> : <strong>{count} {t("actualizados", "updated")}</strong>}
          {warning && <small className={styles.error}>{warning}</small>}
        </div>)}
      </div>}
    </dialog>}
  </div>;
}
