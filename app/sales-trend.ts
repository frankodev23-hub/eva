export function salesTrend(
  months: Record<string, number>,
  pending: readonly string[],
  mode: "monthly" | "cumulative",
) {
  let cumulative = 0;
  return Object.entries(months).sort(([a], [b]) => a.localeCompare(b)).map(([date, amount]) => {
    cumulative += amount;
    return {
      date,
      amount,
      value: mode === "monthly" ? amount : cumulative,
      partial: mode === "monthly" ? pending.includes(date) : pending.some((month) => month <= date),
    };
  });
}

type SalesCsvRow = {
  date: string; number: string; customer: string; seller?: string;
  location?: string; route?: string; amount: number;
};

export function salesCsv(rows: SalesCsvRow[]) {
  const cell = (value?: string | null) => {
    const text = value ?? "";
    const safe = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return ["Fecha,Factura,Cliente,Vendedor,Locación,Ruta,USD", ...rows.map((row) => [
    ...[row.date, row.number, row.customer, row.seller, row.location, row.route].map(cell),
    (row.amount / 100).toFixed(2),
  ].join(","))].join("\r\n");
}
