function localDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function currentInvoiceWeek(now = new Date()) {
  const first = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7);
  const last = new Date(first.getFullYear(), first.getMonth(), first.getDate() + 6);
  return { from: localDate(first), to: localDate(last) };
}
