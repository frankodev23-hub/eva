// Runs in the dedicated NetSuite results tab.
export function readReceivablesPage(previous, count, doc = document, general = false, products = false, creditDetails = false) {
  doc ??= document;
  const text = (node) => (node?.innerText || node?.textContent || "").replace(/\s+/g, " ").trim();
  const normalize = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const report = products ? "2868" : creditDetails ? "2870" : "2474";
  const records = products ? "los mismos productos" : creditDetails ? "las mismas líneas de créditos" : "las mismas facturas";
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
  const detailColumns = ["date", "document number", "transaction type", "customer",
    "location name", "item name", "quantity", "unit price", "total"];
  const isHeader = (labels) => creditDetails
    ? detailColumns.every((name) => labels.includes(name))
    : products
    ? labels.includes("upc code") && labels.includes("base price")
      && labels.some((name) => ["name", "item", "item name", "item name number", "item number"].includes(name))
      && labels.some((name) => ["description", "display name", "display name code"].includes(name))
    : required.every((name) => labels.includes(name));
  const tables = Array.from(doc.querySelectorAll("table"), (table) => Array.from(table.rows));
  const header = tables.flatMap((rows) => rows.map(labelsOf)).find(isHeader);
  if (!header) return { pending: creditDetails
    ? "No se encontraron los encabezados de detalle del 2870. Revisa las etiquetas de Date, Document Number, Transaction Type, Customer, Location: Name, Item: Name, Quantity, Unit Price y Total."
    : products ? "No se encontraron las columnas de productos del 2868." : "No se encontraron las columnas Name, Document Number y Amount Remaining." };
  if ((products || creditDetails) && !count && total === 0) return { total, rows: [], done: true };
  for (const rows of tables) {
    const head = rows.findIndex((row) => isHeader(labelsOf(row)));
    if ((products || creditDetails) && head < 0) continue;
    const labels = head >= 0 ? labelsOf(rows[head]) : header;
    const openRows = [];
    for (const row of rows.slice(head + 1)) {
      if (row.cells.length !== labels.length) continue;
      const value = (name) => text(row.cells[labels.indexOf(name)]);
      const document = value("document number");
      const customer = value("name");
      if (creditDetails) {
        if (document && value("date") && /^(credit memo|nota de cr[eé]dito)$/i.test(value("transaction type"))) {
          openRows.push(Object.fromEntries(labels.filter(Boolean).map((key) => [key, value(key)])));
        }
        continue;
      }
      if (products) {
        if (["name", "item", "item name", "item name number", "item number"].some((name) => value(name))) {
          openRows.push(Object.fromEntries(labels.filter(Boolean).map((key) => [key, value(key)])));
        }
        continue;
      }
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
    if (signature === previous) return { pending: `La página siguiente todavía muestra ${records}.` };
    const consumed = count + openRows.length;
    if (consumed > total) return { error: `El total del reporte ${report} cambió durante la consulta.` };
    const done = consumed === total;
    if (!done) {
      const next = Array.from(doc.querySelectorAll("a, button, input[type=button], input[type=image], [role=button], [id*=next i]")).find((control) => {
        if (control.disabled || control.getAttribute?.("aria-disabled") === "true" || control.closest?.("[hidden], [aria-hidden=true]") || control.getClientRects?.().length === 0) return false;
        const labels = [text(control), control.title, control.getAttribute?.("aria-label"), control.getAttribute?.("rel"),
          control.querySelector?.("img")?.alt, control.querySelector?.("img")?.title, control.alt, control.value];
        return labels.some((label) => /^(?:next(?: (?:page|segment))?|siguiente|página siguiente|[>›→])$/i.test(label?.trim() ?? "")) ||
          /(?:^|[-_])(?:next|nextpage)(?:$|[-_])|^lstinext$|^nextsegment$/i.test(control.id ?? "");
      });
      if (!next) return { error: `El reporte ${report} tiene más páginas. EVA no pudo identificar el botón Siguiente.` };
      (next.closest?.("a, button, input, [role=button]") ?? next).click();
    }
    return { total, rows: openRows, done, signature };
  }
  return { pending: `Se encontraron los encabezados, pero no se pudieron identificar las filas del reporte ${report}.` };
}
