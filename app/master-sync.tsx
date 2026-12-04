"use client";

import { useEffect, useRef, useState } from "react";
import { usePortalText } from "./account-menu";
import { supabase } from "./client";
import { Icon } from "./eva-icon";
import styles from "./master-sync.module.css";
import { requestNetSuite } from "./netsuite-bridge";
import { syncProductSales } from "./product-sales";
import { syncTransactionArchive, type SyncKind } from "./transaction-archive";

type Report = SyncKind | "purchases";
type Result = { report: Report; count?: number; detail?: string };

const reports = [
  { id: "invoice", icon: "invoice", es: "Facturas", en: "Invoices" },
  { id: "credit", icon: "wallet", es: "Créditos", en: "Credits" },
  { id: "other", icon: "folder", es: "Otros tipos", en: "Other types" },
  { id: "purchases", icon: "sales", es: "Compras", en: "Purchases" },
] as const;
const timeZone = "America/New_York";
const clock = new Intl.DateTimeFormat("es-US", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function purchasesEndDate() {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short" }).format(new Date());
  const end = new Date(today + "T00:00:00Z");
  end.setUTCDate(end.getUTCDate() + 7);
  return end.toISOString().slice(0, 10);
}

function errorDetail(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return fallback;
}

export function MasterSync({ companyId, cad, reload }: {
  companyId: string; cad: boolean; reload: () => void;
}) {
  const t = usePortalText();
  const dialog = useRef<HTMLDialogElement>(null);
  const running = useRef(false);
  const [syncing, setSyncing] = useState(false);
  const [selected, setSelected] = useState<Report[]>([]);
  const [results, setResults] = useState<Result[]>([]);
  const [notice, setNotice] = useState("");
  const [lastSync, setLastSync] = useState<string>();
  const [clockStatus, setClockStatus] = useState<"loading" | "empty" | "error">("loading");

  useEffect(() => {
    if (!cad) return;
    let active = true;
    void supabase!.rpc("last_eva_netsuite_sync", { target_company: companyId }).then(({ data, error }) => {
      if (!active) return;
      if (typeof data === "string" && Number.isFinite(Date.parse(data))) {
        setLastSync((current) => !current || Date.parse(data) > Date.parse(current) ? data : current);
      } else setClockStatus(error ? "error" : "empty");
    });
    return () => { active = false; };
  }, [cad, companyId]);

  function refreshViews() {
    window.dispatchEvent(new CustomEvent("eva-sync-complete", { detail: companyId }));
    reload();
  }

  async function synchronize() {
    if (!cad || running.current || !selected.length) return;
    running.current = true;
    setSyncing(true);
    setNotice("");
    setResults([]);
    const fallback = t("No se pudo completar la actualización.", "Could not complete the update.");
    let lease: string | undefined;
    let succeeded = false;
    try {
      const { available } = await requestNetSuite<{ available: boolean }>({ type: "eva-has-netsuite-tab" });
      if (!available) throw new Error(t("Abre NetSuite en otra pestaña e inicia sesión.", "Open NetSuite in another tab and sign in."));
      const claim = await supabase!.rpc("claim_eva_netsuite_sync", { target_company: companyId, on_entry: true });
      if (claim.error) throw claim.error;
      if (!claim.data) throw new Error(t("Ya hay una actualización en curso para esta empresa.", "An update is already running for this company."));
      lease = claim.data as string;
      const to = purchasesEndDate();

      for (const { id } of reports.filter(({ id }) => selected.includes(id))) {
        let result: Result;
        try {
          if (id === "purchases") {
            result = { report: id, count: await syncProductSales(companyId, to) };
          } else {
            const { count, unverified, reconciliationError } = await syncTransactionArchive(companyId, id);
            const detail = reconciliationError || (unverified ? t(`Créditos anteriores sin verificar: ${unverified}`, `Older credits not verified: ${unverified}`) : undefined);
            result = { report: id, count, detail };
          }
          succeeded = true;
        } catch (error) {
          result = { report: id, detail: errorDetail(error, fallback) };
        }
        setResults((current) => [...current, result]);
      }
    } catch (error) {
      setNotice(errorDetail(error, fallback));
    } finally {
      try {
        if (lease) {
          const release = await supabase!.rpc("release_eva_netsuite_sync", { target_company: companyId, lease, succeeded });
          if (release.error) throw release.error;
          if (succeeded) {
            const { data, error } = await supabase!.rpc("last_eva_netsuite_sync", { target_company: companyId });
            if (error) throw error;
            if (typeof data === "string" && Number.isFinite(Date.parse(data))) setLastSync(data);
          }
        }
      } catch (error) {
        setNotice(errorDetail(error, fallback));
      } finally {
        running.current = false;
        setSyncing(false);
        if (lease) refreshViews();
      }
    }
  }

  return <div className="eva-master-sync">
    <button type="button" className="secondary" disabled={syncing} aria-busy={syncing}
      aria-haspopup={cad ? "dialog" : undefined}
      onClick={() => cad ? dialog.current?.showModal() : refreshViews()}>
      <Icon name="refresh" />
      <span className="eva-master-sync-label">
        <span>{t("Actualizar datos", "Refresh data")}</span>
        {cad && <small className="eva-netsuite-sync-time" role="status">
          {syncing ? t("Sincronizando NetSuite…", "Syncing NetSuite…")
            : lastSync ? <time dateTime={lastSync} title={t("Última sincronización con NetSuite · hora de Nueva York", "Last NetSuite sync · New York time")}>
              {t("Actualizado", "Updated")} {clock.format(new Date(lastSync))}
            </time> : clockStatus === "loading" ? t("Consultando hora…", "Checking last sync…")
            : clockStatus === "empty" ? t("Sin sincronización", "No sync yet")
            : t("Hora no disponible", "Last sync unavailable")}
        </small>}
      </span>
    </button>
    {cad && <dialog ref={dialog} className={styles.panel} aria-labelledby="eva-sync-heading"
      onCancel={(event) => { if (running.current) event.preventDefault(); }}>
      <div className={styles.header}>
        <span className={styles.headerIcon}><Icon name="refresh" /></span>
        <strong id="eva-sync-heading">{t("Actualizar datos", "Refresh data")}</strong>
        <button type="button" className={`secondary ${styles.close}`} aria-label={t("Cerrar", "Close")}
          disabled={syncing} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
      </div>
      <form onSubmit={(event) => { event.preventDefault(); void synchronize(); }}>
        <fieldset className={styles.selection} disabled={syncing}>
          <legend>{t("Reportes de NetSuite", "NetSuite reports")}</legend>
          {reports.map(({ id, icon, es, en }) => <label key={id} className={styles.option}>
            <span className={styles.optionIcon}><Icon name={icon} /></span>
            <span className={styles.optionLabel}>{t(es, en)}</span>
            <span className={styles.switch}>
              <input type="checkbox" role="switch" checked={selected.includes(id)}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setSelected((current) => checked ? [...current, id] : current.filter((report) => report !== id));
                }} />
              <span aria-hidden="true" />
            </span>
          </label>)}
          <button type="submit" className={styles.submit} disabled={!selected.length || syncing}>
            <Icon name="refresh" />{syncing ? t("Actualizando…", "Updating…") : t("Actualizar selección", "Update selected")}
            <span>{selected.length}</span>
          </button>
        </fieldset>
      </form>
      {(notice || results.length > 0) && <div className={styles.results} role="status">
        {notice && <div>{notice}</div>}
        {results.map(({ report, count, detail }) => {
          const label = reports.find(({ id }) => id === report)!;
          return <div key={report} className={styles.result}>
            <span>{t(label.es, label.en)}</span>
            {count !== undefined && <strong>{count.toLocaleString()} {t("actualizados", "updated")}</strong>}
            {detail && <span className={styles.error}>{detail}</span>}
          </div>;
        })}
      </div>}
    </dialog>}
  </div>;
}
