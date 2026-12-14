"use client";

import { useEffect, useState } from "react";
import { supabase } from "./client";
import { usePortalText } from "./account-menu";

type Source = { source: string; accepted_at: string | null; validated_at: string | null; run_status: string | null;
  changes: number | null; closed_through: string | null };
const staleAfter = 2 * 60 * 60 * 1000;

export function SyncPublicationIndicator({ companyId, details = false }: { companyId: string; details?: boolean }) {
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
    stale ? t("Datos pendientes de actualización", "Data update pending") :
    acceptancePending ? t("Hay capturas pendientes de aceptación", "Some captures are pending acceptance") :
    t("Última captura verificada", "Last verified capture");
  if (details) return <section className="card">
    <h2>{t("Estado del sincronizador", "Sync status")}</h2>
    <p role="status">{label}</p>
    {stale > 0 && <p>{t("En el equipo sincronizador, comprueba que Chrome siga abierto en el perfil de la extensión, que NetSuite tenga sesión activa y que el programador indique modo normal.",
      "On the sync computer, check that Chrome is open in the extension profile, NetSuite is signed in, and the scheduler is in normal mode.")}</p>}
    {sources?.length ? <div className="table-scroll"><table><thead><tr>
      <th>{t("Fuente", "Source")}</th><th>{t("Validada", "Validated")}</th><th>{t("Aceptada", "Accepted")}</th>
      <th>{t("Cambios", "Changes")}</th><th>{t("Cierre", "Closed through")}</th><th>{t("Ejecución", "Run")}</th>
    </tr></thead><tbody>{sources.map((source) => <tr key={source.source}><th scope="row">{source.source}</th>
      <td>{source.validated_at ?? "—"}</td><td>{source.accepted_at ?? "—"}</td><td>{source.changes ?? "—"}</td>
      <td>{source.closed_through ?? "—"}</td><td>{source.run_status ?? "—"}</td></tr>)}</tbody></table></div> : null}
  </section>;
  return <span className="eva-sync-indicator" data-attention={error || failed > 0 || stale > 0 || acceptancePending} role="status"
    title={details ? sources?.map((source) => [
      source.source,
      t("Captura validada", "Validated capture") + " " + (source.validated_at ?? "—"),
      t("Aceptada", "Accepted") + " " + (source.accepted_at ?? "—"),
      source.changes === 0 ? t("Sin cambios", "No changes") : source.changes === null ? t("Cambios sin confirmar", "Changes unknown") : String(source.changes),
      t("Cierre", "Closed through") + " " + (source.closed_through ?? "—"), source.run_status ?? "—",
    ].join(" · ")).join("\n") : undefined}>
    {label}{last && <> · <time dateTime={last.toISOString()}>{last.toLocaleString(t("es-US", "en-US"), {
      timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    })} NY</time></>}
  </span>;
}
