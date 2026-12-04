"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { usePortalText } from "./account-menu";
import { message, supabase } from "./client";
import { Icon } from "./eva-icon";
import { requestNetSuite } from "./netsuite-bridge";
import { syncProductSales } from "./product-sales";
import { syncCustomerCatalog } from "./netsuite-sync";
import { syncRecentTransactionArchive } from "./transaction-archive";

// Supabase sets the five-minute cadence across browsers.
const interval = 30 * 1000;
const clock = new Intl.DateTimeFormat("es-US", { timeZone: "America/New_York",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function MasterSync({ companyId, cad, token, reload }: {
  companyId: string; cad: boolean; token: string; reload: () => void;
}) {
  const t = usePortalText();
  const running = useRef(false);
  const lastAttempt = useRef(0);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState("");
  const [lastSync, setLastSync] = useState<string>();
  const [clockStatus, setClockStatus] = useState<"loading" | "empty" | "error">("loading");

  const lastSeen = useRef<number | undefined>(undefined);

  async function readLastSync(isCurrent = () => true) {
    const { data, error } = await supabase!.rpc("last_eva_netsuite_sync", { target_company: companyId });
    if (!isCurrent()) return false;
    if (error || typeof data !== "string") {
      setClockStatus(error ? "error" : "empty");
      return false;
    }
    const latest = Date.parse(data);
    if (!Number.isFinite(latest) || (lastSeen.current !== undefined && latest <= lastSeen.current)) return false;
    lastSeen.current = latest;
    setLastSync(data);
    return true;
  }

  function refreshViews() {
    window.dispatchEvent(new CustomEvent("eva-sync-complete", { detail: companyId }));
    reload();
  }

  const readClock = useEffectEvent(async (isCurrent: () => boolean) => {
    if (await readLastSync(isCurrent) && isCurrent()) refreshViews();
  });
  const synchronize = useEffectEvent(async (isCurrent: () => boolean, onEntry = false) => {
    if (!isCurrent() || running.current || (!onEntry && Date.now() - lastAttempt.current < interval)) return;
    running.current = true;
    lastAttempt.current = Date.now();
    let lease: string | undefined;
    let succeeded = false;
    try {
      // Presence is only a preflight; the verified report reader checks the actual session.
      let available: boolean;
      try {
        ({ available } = await requestNetSuite<{ available: boolean }>({ type: "eva-has-netsuite-tab" }));
      } catch {
        return;
      }
      if (!available || !isCurrent()) return;
      const claim = await supabase!.rpc("claim_eva_netsuite_sync", { target_company: companyId, on_entry: onEntry });
      if (claim.error) throw claim.error;
      if (!claim.data) return;
      lease = claim.data as string;
      if (!isCurrent()) return;
      setSyncing(true);
      setNotice("");
      const { from, to } = await syncRecentTransactionArchive(companyId);
      if (isCurrent()) {
        await syncCustomerCatalog(companyId, token, { from, to });
        await syncProductSales(companyId, to);
        succeeded = true;
      }
    } catch (error) {
      if (isCurrent()) setNotice(message(error));
    } finally {
      try {
        if (lease) {
          await supabase!.rpc("release_eva_netsuite_sync", { target_company: companyId, lease, succeeded });
          if (isCurrent()) {
            if (succeeded) await readLastSync(isCurrent);
            if (isCurrent()) refreshViews();
          }
        }
      } finally {
        running.current = false;
        if (isCurrent()) setSyncing(false);
      }
    }
  });

  useEffect(() => {
    if (!cad) return;
    let current = true;
    const tick = () => {
      void readClock(() => current);
      void synchronize(() => current);
    };
    const timer = window.setInterval(tick, interval);
    window.addEventListener("focus", tick);
    const startup = window.setTimeout(() => {
      void readClock(() => current);
      void synchronize(() => current, true);
    }, 0);
    return () => {
      current = false;
      window.clearTimeout(startup);
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [cad, companyId]);

  return <div className="eva-master-sync">
    <button type="button" className="secondary" disabled={syncing} aria-busy={syncing}
      onClick={() => { refreshViews(); if (cad) void readLastSync(); }}
      title={notice || t("Recargar los datos guardados en EVA", "Reload saved data from EVA")}>
      <Icon name="refresh" />
      <span className="eva-master-sync-label">
        <span>{t("Actualizar datos", "Refresh data")}</span>
        {cad && <small className="eva-netsuite-sync-time" role="status">
          {syncing ? t("Sincronizando NetSuite…", "Syncing NetSuite…")
            : lastSync ? <time dateTime={lastSync} title={t("Última sincronización con NetSuite · hora de Nueva York", "Last NetSuite sync · New York time")}>
              NetSuite · {clock.format(new Date(lastSync))}
            </time> : clockStatus === "loading" ? t("Consultando hora…", "Checking last sync…")
            : clockStatus === "empty" ? t("Sin sincronización", "No sync yet")
            : t("Hora no disponible", "Last sync unavailable")}
        </small>}
      </span>
    </button>
    {notice && <span className="sr-only" role="status">{t("Sincronización automática", "Automatic sync")}: {notice}</span>}
  </div>;
}
