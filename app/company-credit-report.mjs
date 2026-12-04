// Keep date ranges disjoint so each credit is verified in exactly one batch.
const DAY = 86_400_000;
const iso = (time) => new Date(time).toISOString().slice(0, 10);

export async function readCompanyCreditRows(readBatch, onProgress = () => {}, from = "1900-01-01", to = "2099-12-31") {
  const pending = [[from, to]];
  const documents = new Map();
  let batches = 0;
  while (pending.length) {
    const [start, end] = pending.shift();
    if (++batches > 256) throw new Error("El historial de créditos supera el límite de lotes. Se conservaron los saldos guardados.");
    onProgress(start, end);
    let report;
    try {
      report = await readBatch(start, end);
    } catch (reason) {
      const detail = reason instanceof Error ? reason.message : String(reason);
      const low = Date.parse(start), high = Date.parse(end);
      if (low >= high || !/100 páginas|página siguiente|contador TOTAL|cambió el total|repitió una página|página anterior|total de la búsqueda/i.test(detail)) throw reason;
      const middle = low + Math.floor((high - low) / DAY / 2) * DAY;
      pending.unshift([start, iso(middle)], [iso(middle + DAY), end]);
      continue;
    }
    if (!report.complete || !Array.isArray(report.invoices) || report.verifiedTotal !== report.invoices.length ||
      (report.invoices.length > 0 && !report.hasRemaining)) {
      throw new Error(`NetSuite no verificó todos los saldos de créditos entre ${start} y ${end}.`);
    }
    for (const row of report.invoices) {
      const reference = /^\s*(?:CM\s*#?\s*)?(\d{1,18})\s*$/i.exec(row.document);
      const raw = row.remaining?.trim() || "";
      const settled = /^(?:credit memo\s*[:–-]\s*)?(?:fully applied|aplicado en su totalidad)$/i.test(row.status?.trim() || "");
      const valid = /^\(?\s*[-−]?\s*\$?\s*(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?\s*\)?$/.test(raw)
        && raw.startsWith("(") === raw.endsWith(")");
      const cents = valid ? -Math.round(Math.abs(Number(raw.replace(/[$,()\s−-]/g, ""))) * 100) : settled && !raw ? 0 : NaN;
      if (!reference || !row.customer || !row.credit || !Number.isSafeInteger(cents)) {
        throw new Error(`Crédito sin saldo verificable entre ${start} y ${end}.`);
      }
      if (!cents) continue;
      const item = { number: "CM" + reference[1], customer: row.customer, cents, id: row.invoiceId };
      const key = JSON.stringify([item.number, item.customer]);
      const previous = documents.get(key);
      if (previous && (previous.cents !== item.cents || previous.id !== item.id)) throw new Error(`Saldo ambiguo en ${item.number}.`);
      documents.set(key, item);
    }
  }
  return [...documents.values()];
}
