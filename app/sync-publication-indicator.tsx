"use client";

import { useEffect, useState } from "react";
import { supabase } from "./client";
import { usePortalText } from "./account-menu";

type Source = { source: string; accepted_at: string | null; validated_at: string | null; run_status: string | null;
  changes: number | null; closed_through: string | null };
const staleAfter = 2 * 60 * 60 * 1000;

export function SyncPublicationIndicator({ companyId }: { companyId: string }) {
  const t = usePortalText();
  const [sources, setSources] = useState<Source[]>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function load() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const { data, error } = await supabase!.rpc("eva_capture_status", { c: companyId }).abortSignal(controller.signal);
        if (!controller.signal.aborted) {
          setError(Boolean(error));
          if (!error) setSources(data ?? []);
        }
      } finally { pending = false; }
    }
    void load();
    const timer = window.setInterval(load, 60_000);
    window.addEventListener("eva-sync-complete", load);
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("eva-sync-complete", load);
      document.removeEventListener("visibilitychange", load);
    };
  }, [companyId]);
  const lastCapture = (source: Source) => Math.max(Date.parse(source.accepted_at ?? "") || 0, Date.parse(source.validated_at ?? "") || 0);
  const stamps = (sources ?? []).map(lastCapture).filter(Boolean);
  const last = stamps.length ? new Date(Math.max(...stamps)) : null;
  const failed = sources?.filter((source) => source.run_status === "failed" || source.run_status === "cancelled").length ?? 0;
  const stale = sources?.filter((source) => Date.now() - lastCapture(source) > staleAfter).length ?? 0;
  const acceptancePending = sources?.some((source) => Date.now() - (Date.parse(source.accepted_at ?? "") || 0) > staleAfter &&
    Date.now() - lastCapture(source) <= staleAfter) ?? false;
  const label = error ? t("Estado no disponible", "Status unavailable") : !sources ? t("Consultando capturas", "Checking captures") :
    failed ? t("Hay fuentes con errores o cancelaciones", "Some sources failed or were cancelled") :
    !last ? t("Sin capturas registradas", "No recorded captures") :
    stale ? t("Hay fuentes sin capturas verificadas en 2 h", "Some sources have no verified captures in 2 hours") :
    acceptancePending ? t("Hay capturas pendientes de aceptación", "Some captures are pending acceptance") :
    t("Última captura verificada", "Last verified capture");
  return <span className="eva-sync-indicator" data-attention={error || failed > 0 || stale > 0 || acceptancePending} role="status"
    title={sources?.map((source) => [
      source.source,
      t("Captura validada", "Validated capture") + " " + (source.validated_at ?? "—"),
      t("Aceptada", "Accepted") + " " + (source.accepted_at ?? "—"),
      source.changes === 0 ? t("Sin cambios", "No changes") : source.changes === null ? t("Cambios sin confirmar", "Changes unknown") : String(source.changes),
      t("Cierre", "Closed through") + " " + (source.closed_through ?? "—"), source.run_status ?? "—",
    ].join(" · ")).join("\n")}>
    {label}{last && <> · <time dateTime={last.toISOString()}>{last.toLocaleString(t("es-US", "en-US"), {
      timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    })} NY</time></>}
  </span>;
}
