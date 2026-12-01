const months = ["ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO", "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"];

export function sheetDateSerial(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date) return null;
  return (parsed.valueOf() - Date.UTC(1899, 11, 30)) / 86400000;
}

export function defaultSheetTitle(date: string, routes: string[]) {
  if (sheetDateSerial(date) === null) return "";
  const month = months[Number(date.slice(5, 7)) - 1];
  return `${month} ${date.slice(8)} ${routes.length > 1 ? "MIX" : routes[0] || "RUTA"}`
    .toUpperCase().replace(/[\\/?*\[\]:]/g, "-").slice(0, 100);
}

export function exportDocumentNumber(document: string) {
  return document.trim().replace(/^(?:INV|CM)\s*#?\s*(?=\d)/i, "");
}

export function trailingInvoiceWeek(now = new Date()) {
  const end = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
  const start = new Date(`${end}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 7);
  return { from: start.toISOString().slice(0, 10), to: end };
}

export function missingRouteFields(header: Record<string, unknown>) {
  const fields = { date: "fecha", territory: "territorio", route: "rutas", driver: "chofer",
    vehicle: "vehículo", sellers: "vendedor" };
  return Object.entries(fields).filter(([key]) => {
    const value = header[key];
    return typeof value !== "string" || !value.trim() || (key === "date" && sheetDateSerial(value) === null);
  }).map(([, label]) => label);
}

export function displayRouteDate(date: string) {
  return sheetDateSerial(date) !== null ? `${date.slice(5, 7)}/${date.slice(8, 10)}/${date.slice(0, 4)}` : "—";
}

export function nextRouteDate(now = new Date()) {
  const today = trailingInvoiceWeek(now).to;
  const next = new Date(`${today}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  while (next.getUTCDay() === 0 || next.getUTCDay() === 6) next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

export function routeAssignments(assignments: ({ location: string; route: string; seller: string } | undefined)[]) {
  const locations = new Map<string, string>();
  const routes = new Map<string, string>();
  const sellers = new Map<string, string>();
  for (const assignment of assignments) {
    if (!assignment) continue;
    for (const [value, values] of [
      [assignment.location, locations], [assignment.route, routes], [assignment.seller, sellers],
    ] as const) {
      const label = value.trim().replace(/\s+/g, " ");
      const key = label.toLowerCase();
      if (label && !values.has(key)) values.set(key, label);
    }
  }
  return {
    locations: [...locations.values()],
    routes: [...routes.values()],
    sellers: [...sellers.values()].map((seller) => seller.split(" ")[0]),
  };
}
