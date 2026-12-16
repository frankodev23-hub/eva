export function documentaryRejectionSummary(record, error, phase) {
 const message = String(record.message ?? error?.message ?? "Error documental sin detalle")
  .replace(/Bearer\s+\S+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/gi, "[redactado]")
  .slice(0, 300);
 const sqlstate = /^[0-9A-Z]{5}$/.test(error?.code ?? "") ? error.code : null;
 return {
  message: message || "Error documental sin detalle",
  phase: String(phase ?? "").slice(0, 100),
  sqlstate,
  differenceCount: record.differenceCount ?? record.documents?.length ?? 0,
  captures: (record.captures ?? []).slice(0,4).map(({report,hash,total,startedAt,capturedAt}) => ({
   report: Number.isInteger(report) ? report : null,
   hash: /^[a-f0-9]{64}$/i.test(hash ?? "") ? hash : null,
   total: Number.isInteger(total) ? total : null,
   startedAt: typeof startedAt === "string" ? startedAt.slice(0, 30) : null,
   capturedAt: typeof capturedAt === "string" ? capturedAt.slice(0, 30) : null,
  })),
  documentIds: (record.documents ?? []).slice(0,50)
   .map(doc => String(doc.id ?? ""))
   .filter(id => /^\d{1,24}$/.test(id)),
 };
}
