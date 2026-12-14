import { invoiceDate } from "./invoice-number";

export function businessDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function documentDay(raw?: string | null) {
  return raw ? invoiceDate(raw.trim()) : "";
}

type CreditState = "excluded" | "applied" | "expired" | "unknown" | "available";

export function creditAvailability(document: {
  date?: string | null; balance?: number | null; status?: string | null; excluded?: boolean;
}, today = businessDay()) {
  const date = documentDay(document.date);
  const days = date ? (Date.parse(today) - Date.parse(date)) / 86_400_000 : NaN;
  const age = Number.isFinite(days) && days >= 0 ? days : null;
  const status = document.status?.trim().toLowerCase() ?? "";
  const balance = document.balance == null ? null : Math.abs(document.balance);
  const state: CreditState = document.excluded || /void|cancel|anulad/.test(status) ? "excluded"
    : balance === 0 || /fully applied|applied in full|totalmente aplicado|aplicado en su totalidad/.test(status) ? "applied"
    : age != null && age > 90 ? "expired"
    : age == null || balance == null || !status ? "unknown" : "available";
  return { age, balance, state };
}

export type CreditSnapshotDocument = { cents: number; date?: string | null; status?: string | null; excluded?: boolean };

export function operationalCreditTotal(documents: CreditSnapshotDocument[] | null | undefined, today = businessDay()) {
  if (!documents) return null;
  let total = 0;
  for (const document of documents) {
    const result = creditAvailability({ ...document, balance: document.cents }, today);
    if (result.state === "unknown") return null;
    if (result.state === "available") total += result.balance!;
  }
  return total;
}
