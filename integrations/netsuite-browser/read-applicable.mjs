export async function readApplicable(href, renderOnly = false) {
  const url = new URL(href);
  const id = url.searchParams.get("entity");
  if (location.origin !== "https://5616726.app.netsuite.com" || url.origin !== location.origin ||
      url.pathname !== "/app/accounting/transactions/custpymt.nl" || !/^\d{1,18}$/.test(id || "")) {
    return { error: "Consulta de NetSuite inválida." };
  }

  let page = document;
  if (!renderOnly) {
    try {
      const response = await fetch(href, { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(4500) });
      if (!response.ok) return { needsSearchPage: true };
      page = new DOMParser().parseFromString(await response.text(), "text/html");
    } catch {
      return { needsSearchPage: true };
    }
  } else if (location.pathname !== url.pathname || new URL(location.href).searchParams.get("entity") !== id) {
    return { needsSearchPage: true };
  }

  const key = (value) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  function visibleText(cell) {
    if (!cell?.cloneNode) return (cell?.textContent || "").trim();
    const copy = cell.cloneNode(true);
    for (const node of copy.querySelectorAll("[hidden], script, style, input[type=hidden], [style]")) {
      if (node.matches("[hidden], script, style, input[type=hidden]") ||
          node.style.display === "none" || node.style.visibility === "hidden") node.remove();
    }
    return (copy.textContent || "").trim();
  }
  const rows = new Map();
  let explicitlyEmpty = false;
  let pendingGrid = false;
  let incomplete = false;
  for (const table of page.querySelectorAll("table")) {
    const grid = Array.from(table.rows);
    for (const header of grid) {
      const labels = Array.from(header.cells, (cell) => key(visibleText(cell)));
      const column = (...names) => labels.findIndex((label) => names.includes(label));
      const reference = column("ref no", "reference no", "reference number", "ref number", "document number", "invoice number", "numero de documento", "referencia");
      const date = column("date", "transaction date", "fecha");
      const type = column("type", "transaction type", "tipo");
      const balance = column("amt due", "amount due", "amount remaining", "remaining amount", "remaining balance", "open balance", "balance", "saldo pendiente", "importe pendiente", "saldo");
      if ([reference, date, balance].includes(-1)) continue;
      const body = grid.slice(header.rowIndex + 1);
      const emptyGrid = body.some((row) => row.cells.length <= 1 &&
        /no (?:records|results|transactions|invoices)(?: to show| found)?|sin (?:resultados|registros)|no hay (?:registros|facturas)/i.test(visibleText(row.cells[0])));
      explicitlyEmpty ||= emptyGrid;
      pendingGrid ||= !emptyGrid && !body.length;
      const internalId = column("internal id", "transaction internal id", "id interno", "id interno de transaccion");
      const comments = column("memo", "memo main", "memo main line", "memo mainline", "transaction memo", "comments", "comment", "comentarios", "nota");
      const original = column("orig amt", "orig amount", "original amt", "original amount");
      for (const row of body) {
        const value = (index) => visibleText(row.cells[index]);
        const cell = row.cells[reference];
        const link = cell?.querySelector?.("a");
        const path = link?.getAttribute?.("href") || "";
        const kind = key(value(type));
        const credit = /\bcustcred\.nl(?:[?#]|$)/i.test(path) ||
          ["credit memo", "credit", "custcred", "nota de credito"].includes(kind);
        const invoice = /\bcustinvc\.nl(?:[?#]|$)/i.test(path) ||
          ["invoice", "custinvc", "factura"].includes(kind) ||
          (!kind && /INV\s*#?\s*\d+\s*$/i.test(value(reference)));
        if (!credit && !invoice) continue;
        const linked = visibleText(link);
        const document = /\d/.test(linked) ? linked : value(reference);
        const remaining = value(balance) || row.cells[balance]?.querySelector?.("input:not([type=hidden])")?.value?.trim();
        if (!document || !remaining) {
          incomplete = true;
          continue;
        }
        const recordUrl = URL.parse(path, url.origin);
        const ids = recordUrl?.origin === url.origin && recordUrl.pathname === "/app/accounting/transactions/custinvc.nl"
          ? recordUrl.searchParams.getAll("id") : [];
        const linkedId = ids.length === 1 && /^[1-9]\d{0,17}$/.test(ids[0]) ? ids[0] : "";
        const columnId = /^[1-9]\d{0,17}$/.test(value(internalId)) ? value(internalId) : "";
        const invoiceId = !credit && !(linkedId && columnId && linkedId !== columnId) ? linkedId || columnId : "";
        rows.set(`${kind}:${document}`, {
          document, date: value(date), credit, remaining, original: value(original), ...(value(comments) ? { comments: value(comments).slice(0, 240) } : {}), ...(invoiceId ? { invoiceId } : {}),
        });
      }
      break;
    }
  }
  if (!rows.size && (!explicitlyEmpty || incomplete || pendingGrid)) return { needsSearchPage: true };
  return { rows: Array.from(rows.values()), incomplete, readAt: new Date().toISOString() };
}
