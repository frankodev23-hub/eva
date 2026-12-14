"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { usePortalText } from "./account-menu";
import { api, supabase } from "./client";
import { invoiceDate } from "./invoice-number";
import { Icon } from "./eva-icon";
import styles from "./master-sync.module.css";
import { requestNetSuite } from "./netsuite-bridge";
import { syncCustomerCatalog } from "./netsuite-sync";
import { parseCreditProducts } from "./credit-product-csv";
import { netSuiteReportSources } from "./netsuite-report-sources";
import { syncProductSales } from "./product-sales";
import { syncTransactionArchive, type SyncKind } from "./transaction-archive";

type Report = SyncKind | "purchases" | "customers" | "products";
type Result = { report: Report; count?: number; detail?: string; partial?: boolean };

export const netSuiteSyncReports = [
  { id: "invoice", icon: "invoice", es: "Facturas", en: "Invoices" },
  { id: "credit", icon: "wallet", es: "Créditos", en: "Credits" },
  { id: "other", icon: "folder", es: "Otros tipos", en: "Other types" },
  { id: "customers", icon: "people", es: "Clientes", en: "Customers" },
  { id: "products", icon: "grid", es: "Productos", en: "Products" },
  { id: "purchases", icon: "sales", es: "Compras", en: "Purchases" },
] as const;
const reports = netSuiteSyncReports;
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

async function syncCreditDetail(companyId: string, token: string, period?: { from: string; to: string }, signal?: AbortSignal) {
  const { rows, complete } = await requestNetSuite<{ rows?: Record<string, string>[]; complete?: boolean }>({
    type: "eva-read-credit-details-2870",
  }, signal);
  if (!complete || !rows) throw new Error("NetSuite no confirmó la lectura completa del 2870.");
  if (!rows.length) return { count: 0, inserted: 0 };
  const fields = ["sales rep", "date", "document number", "transaction type", "customer project cad external id",
    "customer", "item vendor name code", "location name", "item name", "quantity", "description", "unit price", "total"];
  const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';
  const csv = [fields.map(quote).join(","), ...rows.map((row) =>
    fields.map((field) => quote(row[field] ?? "")).join(","))].join("\n");
  const form = new FormData();
  form.set("file", new Blob([csv], { type: "text/csv" }), "NetSuite-reporte-2870.csv");
  const query = period ? "?" + new URLSearchParams({ from_day: period.from, to_day: period.to }) : "";
  const response = await fetch(`${api}/v1/companies/${companyId}/credits/sync-2870${query}`, {
    method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form, signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.detail || "EVA no pudo guardar el detalle del 2870.");
  return result as { count: number; inserted: number };
}

function creditSyncToday() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York", dateStyle: "short" }).format(new Date());
}

export function MasterSync({ companyId, token, cad, admin, reload, manualVisible = true }: {
  companyId: string; token: string; cad: boolean; admin: boolean; reload: () => void; manualVisible?: boolean;
}) {
  const t = usePortalText();
  const dialog = useRef<HTMLDialogElement>(null);
  const running = useRef(false);
  const activeUpdate = useRef<AbortController | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const nextAuto = useRef(Date.now() + 300_000);
  const [syncing, setSyncing] = useState(false);
  const [allowed, setAllowed] = useState<Report[]>([]);
  const [selected, setSelected] = useState<Report[]>([]);
  const [creditFrom, setCreditFrom] = useState("2026-11-30");
  const [creditTo, setCreditTo] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [notice, setNotice] = useState("");
  const [lastSync, setLastSync] = useState<string>();
  const [clockStatus, setClockStatus] = useState<"loading" | "empty" | "error">("loading");

  useEffect(() => {
    if (!cad || (!admin && !allowed.length)) return;
    let active = true;
    void supabase!.rpc("last_eva_netsuite_sync", { target_company: companyId }).then(({ data, error }) => {
      if (!active) return;
      if (typeof data === "string" && Number.isFinite(Date.parse(data))) {
        setLastSync((current) => !current || Date.parse(data) > Date.parse(current) ? data : current);
      } else setClockStatus(error ? "error" : "empty");
    });
    return () => { active = false; };
  }, [cad, companyId, admin, allowed.length]);

  async function getAllowed() {
    const { data, error } = await supabase!.rpc("eva_netsuite_manual_reports", { target_company: companyId });
    if (error) throw error;
    return reports.map(({ id }) => id).filter((id) => Array.isArray(data) && data.includes(id));
  }

  const loadAllowed = useEffectEvent(async () => {
    try { setAllowed(await getAllowed()); }
    catch { setAllowed([]); }
  });

  useEffect(() => {
    if (!cad || admin) return;
    void loadAllowed();
    const refresh = () => void loadAllowed();
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => { window.removeEventListener("focus", refresh); window.clearInterval(timer); };
  }, [cad, admin, companyId]);

  async function showManualSync() {
    if (!cad) { refreshViews(); return; }
    if (running.current) { dialog.current?.showModal(); return; }
    if (!admin) {
      try {
        const latest = await getAllowed();
        setAllowed(latest);
        setSelected((current) => current.filter((id) => latest.includes(id)));
        if (!latest.length) return;
      } catch (error) {
        setNotice(errorDetail(error, t("No se pudieron verificar tus permisos.", "Could not verify your permissions.")));
        dialog.current?.showModal();
        return;
      }
    }
    dialog.current?.showModal();
  }

  function refreshViews() {
    window.dispatchEvent(new CustomEvent("eva-sync-complete", { detail: companyId }));
    reload();
  }

  const autoSync = useEffectEvent(() => {
    if (!running.current && Date.now() >= nextAuto.current) void synchronize(true);
  });

  useEffect(() => {
    if (!cad || !admin) return;
    const timer = window.setInterval(() => autoSync(), 15_000);
    return () => window.clearInterval(timer);
  }, [cad, admin, companyId]);

  async function synchronize(automatic = false) {
    const requested = automatic ? reports.map(({ id }) => id) : selected.filter((id) => admin || allowed.includes(id));
    if (!cad || (automatic && !admin) || running.current || !requested.length) return;
    const period = automatic ? undefined : { from: creditFrom, to: creditTo || creditSyncToday() };
    if (period && (!period.from || period.from > period.to || period.to > creditSyncToday())) {
      setNotice(t("Indica un rango de fechas válido hasta hoy.", "Enter a valid date range ending no later than today."));
      return;
    }
    const controller = new AbortController();
    const signal = controller.signal;
    activeUpdate.current = controller;
    running.current = true;
    setSyncing(true);
    setNotice("");
    setResults([]);
    const fallback = t("No se pudo completar la actualización.", "Could not complete the update.");
    let lease: string | undefined;
    let succeeded = false;
    try {
      const { available, verifiedSession } = await requestNetSuite<{ available: boolean; verifiedSession?: boolean }>({ type: "eva-has-netsuite-tab" }, signal);
      if (!verifiedSession) throw new Error(t("Actualiza la extensión EVA CAD a 1.9.29 para verificar la sesión de NetSuite.", "Update the EVA CAD extension to 1.9.29 to verify the NetSuite session."));
      if (!available && automatic) return;
      if (!available) throw new Error(t("Abre NetSuite en otra pestaña e inicia sesión.", "Open NetSuite in another tab and sign in."));
      const claim = await supabase!.rpc("claim_eva_netsuite_sync", { target_company: companyId, on_entry: !automatic });
      if (claim.error) throw claim.error;
      if (!claim.data && automatic) return;
      if (!claim.data) throw new Error(t("Ya hay una actualización en curso para esta empresa.", "An update is already running for this company."));
      lease = claim.data as string;
      const to = purchasesEndDate();

      const permitted = admin ? requested : await getAllowed();
      if (!admin) setAllowed(permitted);
      for (const { id } of reports.filter(({ id }) => requested.includes(id) && permitted.includes(id))) {
        signal.throwIfAborted();
        let result: Result;
        try {
          if (id === "purchases") {
            result = { report: id, count: await syncProductSales(companyId, period?.to ?? to, period?.from, signal) };
          } else if (id === "customers") {
            const stats = await syncCustomerCatalog(companyId, token, period, signal);
            result = { report: id, count: stats.created + stats.updated };
          } else if (id === "products") {
            const source = await requestNetSuite<{ rows: Record<string, string>[]; complete: boolean }>({ type: "eva-read-cad-products" }, signal);
            if (!source.complete || !source.rows.length) throw new Error("NetSuite no confirmó el catálogo completo.");
            const headers = Object.keys(source.rows[0]);
            const names = ["name", "item", "item name", "item name number", "item number"];
            const code = names.find((name) => headers.includes(name));
            if (!code || !headers.includes("upc code")) throw new Error("El reporte 2868 no incluye código y UPC.");
            const columns = ["name", ...headers.filter((name) => name !== code)];
            const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';
            const csv = [columns.map(quote).join(","), ...source.rows.map((row) =>
              columns.map((name, index) => quote(row[index === 0 ? code : name] ?? "")).join(","))].join("\n");
            const products = parseCreditProducts(csv);
            const selectedProducts = period ? products.filter((product) => {
              const modified = invoiceDate(product.last_modified?.slice(0, 10).match(/^\d{4}-\d{2}-\d{2}$/)?.[0] ?? product.last_modified ?? "");
              if (!modified) throw new Error(t("El 2868 incluye productos sin fecha de modificación válida.", "Report 2868 includes products without a valid modification date."));
              return product.code && modified >= period.from && modified <= period.to;
            }) : products;
            const saved = selectedProducts.length ? await supabase!.rpc(period ? "merge_eva_credit_products" : "replace_credit_products", {
              target_company: companyId, products: selectedProducts,
            }) : null;
            if (saved?.error) throw saved.error;
            result = { report: id, count: Number(saved?.data ?? 0) };
          } else {
            const { count, unverified, reconciliationError } = await syncTransactionArchive(companyId, id, undefined, !automatic && !period, period, signal);
            const detail = reconciliationError || (unverified ? t(`Créditos anteriores sin verificar: ${unverified}`, `Older credits not verified: ${unverified}`) : undefined);
            result = { report: id, count, detail };
            if (id === "credit") {
              const linked = await supabase!.rpc("reconcile_eva_credit_draft_documents", { target_company: companyId });
              const linkNotice = linked.error ? linked.error.message : `CM vinculados: ${Number(linked.data)}.`;
              let detail2870: string;
              try {
                const imported = await syncCreditDetail(companyId, token, period, signal);
                detail2870 = `2870: ${imported.count.toLocaleString()} líneas verificadas, ${imported.inserted.toLocaleString()} nuevas.`;
              } catch (error) {
                signal.throwIfAborted();
                detail2870 = `El 2474 se actualizó. El detalle 2870 falló: ${errorDetail(error, fallback)}`;
              }
              result.partial = Boolean(detail || linked.error || detail2870.startsWith("El 2474 se actualizó."));
              result.detail = [detail, linkNotice, detail2870].filter(Boolean).join(" ");
            }
          }
          succeeded = true;
        } catch (error) {
          signal.throwIfAborted();
          result = { report: id, detail: errorDetail(error, fallback) };
        }
        setResults((current) => [...current, result]);
        if (result.detail?.includes("Sesión de NetSuite no disponible")) break;
      }
      signal.throwIfAborted();
    } catch (error) {
      setNotice(signal.aborted ? t("Descarga cancelada. Los datos ya guardados se conservan.", "Download cancelled. Previously saved data is kept.") : errorDetail(error, fallback));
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
        nextAuto.current = Date.now() + 300_000;
        running.current = false;
        activeUpdate.current = null;
        setCancelling(false);
        setSyncing(false);
        if (lease) refreshViews();
      }
    }
  }

  if (!manualVisible || (!admin && (!cad || !allowed.length))) return null;
  return <div className="eva-master-sync">
    <button type="button" className="secondary" aria-busy={syncing}
      aria-haspopup={cad ? "dialog" : undefined}
      onClick={() => void showManualSync()}>
      <span className={syncing ? styles.spinning : undefined}><Icon name="refresh" /></span>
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
    {cad && <dialog ref={dialog} className={styles.panel} aria-labelledby="eva-sync-heading" data-keep-draft>
      <div className={styles.header}>
        <span className={styles.headerIcon}><span className={syncing ? styles.spinning : undefined}><Icon name="refresh" /></span></span>
        <strong id="eva-sync-heading">{t("Actualizar datos", "Refresh data")}</strong>
        <button type="button" className={`secondary ${styles.close}`} aria-label={t("Cerrar", "Close")}
          onClick={() => dialog.current?.close()}><Icon name="close" /></button>
      </div>
      {admin && <details>
        <summary>{t("Fuentes de NetSuite", "NetSuite sources")}</summary>
        <ul>
          <li><a href={netSuiteReportSources.creditDetails} target="_blank" rel="noreferrer">Detalle de créditos y retornos · 2870</a></li>
          <li><a href={netSuiteReportSources.products} target="_blank" rel="noreferrer">Productos · 2868</a></li>
          <li><a href={netSuiteReportSources.customers} target="_blank" rel="noreferrer">Clientes · 2865</a></li>
          <li><a href={netSuiteReportSources.purchases} target="_blank" rel="noreferrer">Compras · 2869</a></li>
        </ul>
      </details>}
      <form onSubmit={(event) => { event.preventDefault(); void synchronize(); }}>
        <fieldset className={styles.period} disabled={syncing} aria-label={t("Rango de actualización", "Update date range")}>
            <label>{t("Desde", "From")}
              <input type="date" value={creditFrom} required max={creditTo || creditSyncToday()}
                onChange={(event) => setCreditFrom(event.currentTarget.value)} />
            </label>
            <label>{t("Hasta", "To")}
              <input type="date" value={creditTo || creditSyncToday()} required min={creditFrom} max={creditSyncToday()}
                onChange={(event) => setCreditTo(event.currentTarget.value)} />
            </label>
        </fieldset>
        <fieldset className={styles.selection} disabled={syncing}>
          <legend>{t("Reportes de NetSuite", "NetSuite reports")}</legend>
          {reports.filter(({ id }) => admin || allowed.includes(id)).map(({ id, icon, es, en }) => <label key={id} className={styles.option}>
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
            <span className={syncing ? styles.spinning : undefined}><Icon name="refresh" /></span>{syncing ? t("Actualizando…", "Updating…") : t("Actualizar selección", "Update selected")}
            <span>{selected.length}</span>
          </button>
        </fieldset>
      </form>
      {syncing && <button type="button" className="secondary" disabled={cancelling} onClick={() => {
        setCancelling(true);
        activeUpdate.current?.abort();
      }}>{cancelling ? t("Cancelando…", "Cancelling…") : t("Cancelar descarga", "Cancel download")}</button>}
      {(notice || results.length > 0) && <div className={styles.results} role="status">
        <strong>{t("Resultado de la actualización", "Update results")}</strong>
        {notice && <div className={styles.resultNotice}>{notice}</div>}
        {results.map(({ report, count, detail, partial }) => {
          const label = reports.find(({ id }) => id === report)!;
          const status = count === undefined ? "error" : partial ? "partial" : count ? "success" : "unchanged";
          const labels = { error: t("Error", "Error"), partial: t("Parcial", "Partial"),
            success: count?.toLocaleString(), unchanged: t("Sin cambios", "No changes") };
          return <div key={report} className={styles.result}>
            <span className={styles.resultName}><Icon name={label.icon} />{t(label.es, label.en)}</span>
            <strong className={styles.resultBadge} data-status={status}>{labels[status]}</strong>
            {detail && <span className={styles.error}>{detail}</span>}
          </div>;
        })}
      </div>}
    </dialog>}
  </div>;
}
