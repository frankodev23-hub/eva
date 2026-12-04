export function invoiceNumber(reference: string) {
  const labeled = reference.match(/INV\s*#?\s*(\d+)\s*$/i);
  if (labeled) return `INV${labeled[1]}`;
  const bare = reference.trim().match(/^\d{1,18}$/);
  return bare ? `INV${bare[0]}` : reference.trim();
}

export function invoiceQuery(value: string) {
  const credit = value.trim().match(/^CM\s*#?\s*(\d{1,18})$/i);
  if (credit) return `CM${credit[1]}`;
  return /^(?:INV\s*#?\s*)?\d{1,18}$/i.test(value.trim()) ? invoiceNumber(value.trim()) : null;
}

export function billingQuery(value: string) {
  const term = value.trim();
  const invoice = invoiceQuery(term);
  if (invoice) return { invoice, customer: "" };

  const combined = term.match(/^((?:(?:INV|CM)\s*#?\s*)?\d{1,18})\s*\/\s*(.+)$/i)
    || term.match(/^((?:INV|CM)\s*#?\s*\d{1,18})\s+([^\d].*)$/i);
  if (combined) return { invoice: invoiceQuery(combined[1]), customer: combined[2].trim() };
  return { invoice: null, customer: term };
}

export function invoiceDate(value: string) {
  const iso = value.match(/(\d{4}-\d{2}-\d{2})\s*$/);
  const us = value.match(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)?\s*$/i);
  const year = us && (us[3].length === 2 ? `20${us[3]}` : us[3]);
  const result = iso?.[1] || (us ? `${year}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : "");
  const parsed = new Date(`${result}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === result ? result : "";
}

export function creditNumber(reference: string) {
  const number = reference.match(/(?:CM\s*#?\s*|^)\s*(\d{1,18})\s*$/i);
  return number ? `CM${number[1]}` : reference.trim();
}
