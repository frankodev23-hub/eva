"use client";

import { usePortalText } from "./account-menu";
import { businessDay, creditAvailability, documentDay } from "./credit-availability";
import { Badge } from "./ui/shadcn/badge";

type FinancialDocument = {
  kind: "invoice" | "credit"; status?: string | null; amount?: number | null; balance?: number | null;
  date?: string | null; due?: string | null; excluded?: boolean;
};

type Tone = "warning" | "success" | "info" | "danger" | "neutral";

export function FinancialStatusBadge({ document, className }: { document: FinancialDocument; className?: string }) {
  const t = usePortalText();
  const raw = document.status?.trim() ?? "";
  const state = raw.toLowerCase().replace(/^.*:\s*/,"");
  const balance = document.balance == null ? null : Math.abs(document.balance);
  const partial = balance != null && balance > 0 && document.amount != null && balance < Math.abs(document.amount);
  const due = documentDay(document.due);
  let badge: [Tone,string];
  if (/void|cancel|anulad/.test(state)) badge = ["neutral",t("Anulado","Voided")];
  else if (document.kind === "credit") {
    const availability = creditAvailability(document).state;
    badge = availability === "available" ? (partial || /partially applied|aplicad[oa].*parcial/.test(state)
      ? ["warning",t("Parcialmente aplicado","Partially applied")] : ["success",t("Disponible","Available")])
      : availability === "expired" ? ["danger",t("No disponible — Vencido","Unavailable — Expired")]
      : availability === "applied" ? ["neutral",t("Totalmente aplicado","Fully applied")]
      : availability === "excluded" ? ["neutral",t("Excluido","Excluded")]
      : ["neutral",t("Disponibilidad sin confirmar","Availability unconfirmed")];
  } else if (/closed|cerrad/.test(state)) badge = ["neutral",t("Cerrada","Closed")];
  else if (/paid in full|^paid$|pagad.*totalidad/.test(state)) badge = ["success",t("Pagada","Paid")];
  else if (/overdue|vencid/.test(state) || (balance && due && due < businessDay())) badge = ["danger",t("Vencida","Overdue")];
  else if (partial || /partially paid|pagad[oa].*parcial/.test(state)) badge = ["info",t("Parcialmente pagada","Partially paid")];
  else if (/open|abiert/.test(state) || balance) badge = ["warning",t("Abierta","Open")];
  else badge = ["neutral",raw || t("Estado sin confirmar","Status unconfirmed")];
  return <Badge variant="outline" data-tone={badge[0]} data-original-status={raw || undefined} className={className}>{badge[1]}</Badge>;
}
