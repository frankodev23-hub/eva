"use client";

import { useEffect, useState } from "react";
import { supabase } from "./client";
import { usePortalText } from "./account-menu";

type Source = { source: string; accepted_at: string | null; validated_at: string | null; run_status: string | null;
  changes: number | null; closed_through: string | null; covered_through?: string | null; interval_minutes?: number };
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
        const { data, error } = await supabase!.rpc("eva_admin_capture_status", { c: companyId }).abortSignal(controller.signal);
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
  const failed = sources?.filter((source) => source.run_status === "failed" || source.run_status === "cancelled").length ?? 0;
  const stale = sources?.filter((source) => Date.now() - lastCapture(source) > Math.max(staleAfter, 3 * (source.interval_minutes ?? 0) * 60_000)).length ?? 0;
  const label = error ? t("Estado no disponible", "Status unavailable") : !sources ? t("Consultando capturas", "Checking captures") :
    failed ? t("Hay fuentes con errores o cancelaciones", "Some sources failed or were cancelled") :
    !sources.some(lastCapture) ? t("Sin capturas registradas", "No recorded captures") :
    stale ? t(`${stale} fuentes requieren revisión`, `${stale} sources need review`) :
    t("Fuentes con actividad reciente", "Sources with recent activity");
  const format = (date: string | null) => date ? new Intl.DateTimeFormat(t("es-US", "en-US"), {
    timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(new Date(date)) : "?";
  return <section className="card">
    <h2>{t("Estado del sincronizador", "Sync status")}</h2>
    <p role="status">{label}</p>
    {stale > 0 && <p>{t("En el equipo sincronizador, abre Chrome en el perfil de EVA, verifica que NetSuite tenga sesión activa y revisa el ?ltimo resultado del programador en modo normal.",
      "On the sync computer, open Chrome in the EVA profile, verify the NetSuite session, and check the scheduler?s last result in normal mode.")}</p>}
    {sources?.length ? <div className="table-scroll"><table><thead><tr>
      <th>{t("Fuente", "Source")}</th><th>{t("Captura validada", "Validated capture")}</th><th>{t("Publicación", "Publication")}</th>
      <th>{t("Cambios publicados", "Published changes")}</th><th>{t("Cobertura", "Coverage")}</th><th>{t("Última ejecución", "Last run")}</th>
    </tr></thead><tbody>{sources.map((source) => <tr key={source.source}><th scope="row">{source.source}</th>
      <td>{format(source.validated_at)}</td><td>{format(source.accepted_at)}</td><td>{source.changes ?? "—"}</td>
      <td>{source.closed_through ?? source.covered_through ?? "—"}</td><td>{source.run_status ?? "—"}</td></tr>)}</tbody></table></div> : null}
  </section>;
}
