"use client";

import { useEffect, useState } from "react";
import { supabase } from "./client";
import { usePortalText } from "./account-menu";

type Source = { source: string; published_at: string | null; run_status: string | null };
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
        const { data, error } = await supabase!.rpc("eva_sync_publication_status", { c: companyId }).abortSignal(controller.signal);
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
  const stamps = (sources ?? []).flatMap((source) => source.published_at && Number.isFinite(Date.parse(source.published_at))
    ? [Date.parse(source.published_at)] : []);
  const last = stamps.length ? new Date(Math.max(...stamps)) : null;
  const failed = sources?.filter((source) => source.run_status === "failed" || source.run_status === "cancelled").length ?? 0;
  const stale = sources?.filter((source) => !source.published_at || Date.now() - Date.parse(source.published_at) > staleAfter).length ?? 0;
  const label = error ? t("Estado no disponible", "Status unavailable") : !sources ? t("Consultando publicaciones", "Checking publications") :
    failed ? t("Hay fuentes con errores o cancelaciones", "Some sources failed or were cancelled") :
    !last ? t("Sin publicaciones registradas", "No recorded publications") :
    stale ? t("Hay fuentes sin publicar en las últimas 2 h", "Some sources have not published in the past 2 hours") :
    t("Última publicación", "Last publication");
  return <span className="eva-sync-indicator" data-attention={error || failed > 0 || stale > 0} role="status"
    title={sources?.map((source) => source.source + " · " + (source.published_at ?? "—") + " · " + (source.run_status ?? "—")).join("\n")}>
    {label}{last && <> · <time dateTime={last.toISOString()}>{last.toLocaleString(t("es-US", "en-US"), {
      timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    })} NY</time></>}
  </span>;
}
