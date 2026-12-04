// Runs in the dedicated NetSuite results tab.
export function readReceivablesPage(previous, count, doc = document, general = false) {
  doc ??= document;
  const text = (node) => (node?.innerText || node?.textContent || "").replace(/\s+/g, " ").trim();
  const normalize = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const body = text(doc.body);
  // NetSuite can join the page-range label directly to TOTAL in textContent.
  const totalCounts = (value) => new Set(Array.from(value.matchAll(/(?<![a-z])TOTAL\s*:\s*(\d[\d,]*)(?![\d,.])/gi),
    (match) => Number(match[1].replaceAll(",", ""))));
  if (general && !/FR INV CRED GENERAL/i.test(body)) {
    return { pending: "NetSuite todavía no muestra FR INV CRED GENERAL (2474)." };
  }
  const totals = totalCounts(body);
  if (!totals.size) return { pending: "No se encontró el contador TOTAL del reporte." };
  if (totals.size !== 1) return { pending: "El reporte muestra más de un contador TOTAL." };
  const [total] = totals;
  if (!count && total === 0 && (general ? /FR INV CRED GENERAL/i : /FR Customer Open Inv AR Employees/i).test(body)) {
    return { total, rows: [], done: true };
  }

  const labelsOf = (row) => Array.from(row.cells, (cell) => normalize(text(cell))
    .replace(/ (?:sort ascending|sort descending|ascending|descending|asc|desc)$/, ""));
  const required = ["name", "document number", "amount remaining", ...(general ? ["type", "document id", "amount"] : [])];
  const isHeader = (labels) => required.every((name) => labels.includes(name));
  const tables = Array.from(doc.querySelectorAll("table"), (table) => Array.from(table.rows));
  const header = tables.flatMap((rows) => rows.map(labelsOf)).find(isHeader);
  if (!header) return { pending: "No se encontraron las columnas Name, Document Number y Amount Remaining." };
  for (const rows of tables) {
    const head = rows.findIndex((row) => isHeader(labelsOf(row)));
    const labels = head >= 0 ? labelsOf(rows[head]) : header;
    const openRows = [];
    for (const row of rows.slice(head + 1)) {
      if (row.cells.length !== labels.length) continue;
      const value = (name) => text(row.cells[labels.indexOf(name)]);
      const document = value("document number");
      const customer = value("name");
      if (general) {
        if (value("document id") || (value("type") && document)) {
          const fields = Object.create(null);
          labels.forEach((key, position) => { if (!fields[key]) fields[key] = text(row.cells[position]); });
          openRows.push(fields);
        }
        continue;
      }
      if (!/^INV\s*#?\s*\d+$/i.test(document) || !customer) continue;
      const link = Array.from(row.cells).flatMap((cell) => Array.from(cell.querySelectorAll?.("a[href]") ?? []))
        .map((anchor) => anchor.getAttribute("href"))
        .find((href) => /\/custinvc\.nl\?/.test(href ?? ""));
      const invoiceId = /[?&]id=(\d+)(?:&|$)/.exec(link ?? "")?.[1];
      openRows.push({
        document, customer, invoiceId: invoiceId || (/^\d+$/.test(value("internal id")) ? value("internal id") : undefined),
        createdDate: value("date created") || value("created date") || value("created"),
        remaining: value("amount remaining"), dueDate: value("due date receive by") || value("due date"),
        daysOpen: value("days open"), seller: value("sales rep"), territory: value("cad territory transaction"),
        original: value("amount"), status: value("status"),
      });
    }
    if (!openRows.length) continue;
    const signature = JSON.stringify(openRows);
    if (signature === previous) return { pending: "La página siguiente todavía muestra las mismas facturas." };
    const consumed = count + openRows.length;
    if (consumed > total) return { error: "El total del reporte 2474 cambió durante la consulta." };
    const done = consumed === total;
    if (!done) {
      const next = Array.from(doc.querySelectorAll("a, button, input[type=button], input[type=image], [role=button], [id*=next i]")).find((control) => {
        if (control.disabled || control.getAttribute?.("aria-disabled") === "true") return false;
        const labels = [text(control), control.title, control.getAttribute?.("aria-label"), control.getAttribute?.("rel"),
          control.querySelector?.("img")?.alt, control.querySelector?.("img")?.title, control.alt, control.value];
        return labels.some((label) => /^(?:next(?: (?:page|segment))?|siguiente|página siguiente|[>›→])$/i.test(label?.trim() ?? "")) ||
          /(?:^|[-_])(?:next|nextpage)(?:$|[-_])|^lstinext$|^nextsegment$/i.test(control.id ?? "");
      });
      if (!next) return { error: "El reporte 2474 tiene más páginas. EVA no pudo identificar el botón Siguiente." };
      next.click();
    }
    return { total, rows: openRows, done, signature };
  }
  return { pending: "Se encontraron los encabezados, pero no se pudieron identificar las filas de facturas." };
}
