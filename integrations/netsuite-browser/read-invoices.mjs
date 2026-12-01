// All helpers are inside this function so chrome.scripting can serialize it as-is.
export async function readInvoices(searchUrl, renderOnly = false, diagnostic = false) {
  const origin = "https://5616726.app.netsuite.com";
  const searchPath = "/app/common/search/searchresults.nl";
  const current = new URL(location.href);
  const request = new URL(searchUrl);
  const validSearch = request.origin === origin && request.pathname === searchPath
    && request.searchParams.get("searchid") === "2866";
  const onSearch = current.pathname === searchPath
    && ["searchid", "Transaction_TRANDATEfrom", "Transaction_TRANDATEto", "Transaction_TRANDATEmodi", "Transaction_NAME", "Transaction_TRANID", "Transaction_TRANIDmodi"]
      .every((key) => current.searchParams.get(key) === request.searchParams.get(key));
  if (!validSearch || current.origin !== origin || (renderOnly && !onSearch)) {
    return { error: "La sesión de NetSuite CAD no está disponible. Inicia sesión y vuelve a consultar." };
  }

  const events = [];
  const report = (event) => { if (diagnostic && events.length < 24) events.push(event); };
  const withDiagnostics = (result) => diagnostic ? { ...result, diagnostics: events } : result;
  const labels = {
    date: ["date", "fecha", "transaction date"],
    document: ["document number", "invoice number", "numero de documento", "numero de factura"],
    customer: ["name", "customer", "entity", "nombre", "cliente"],
    status: ["status", "invoice status", "estado"],
    amount: ["amount", "importe", "monto"],
    remaining: ["amount remaining", "amount due", "balance remaining", "importe pendiente", "saldo pendiente"],
    type: ["type", "tipo"],
    internalId: ["internal id", "transaction internal id", "id interno", "id interno de transaccion"],
  };
  function normalized(value) {
    return value.normalize("NFD").replace(/\p{Diacritic}/gu, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
  }
  function text(cell) {
    return (cell?.textContent || "").replace(/\s+/g, " ").trim();
  }
  function parse(doc) {
    const requestedNumber = request.searchParams.get("Transaction_TRANID")?.replace(/^INV/i, "");
    const tables = doc.querySelectorAll("table");
    const filter = doc.querySelector?.('[name="Transaction_TRANID"], [id="Transaction_TRANID"]');
    report({ phase: "html", tables: tables.length, documentFilterPresent: Boolean(filter),
      documentFilterMatchesRequest: filter ? filter.value === request.searchParams.get("Transaction_TRANID") : null });
    let emptyResult = null;
    for (const table of tables) {
      const rows = Array.from(table.rows);
      // Ignore layout tables whose rows contain other tables, and repeated content outside the results grid.
      for (let index = 0; index < Math.min(rows.length, 12); index++) {
        const headers = Array.from(rows[index].cells);
        if (headers.length < 3 || headers.some((cell) => cell.querySelector("table"))) continue;
        const names = headers.map((cell) => normalized(text(cell)));
        const columns = Object.fromEntries(Object.entries(labels).map(([field, aliases]) =>
          [field, names.findIndex((name) => aliases.includes(name))]));
        if (columns.document >= 0 && columns.date >= 0) report({
          phase: "columns", found: Object.keys(columns).filter((field) => columns[field] >= 0),
          documentHeader: names[columns.document], rowsAfterHeader: rows.length - index - 1,
        });
        if (columns.date < 0 || columns.document < 0 || columns.customer < 0) continue;
        const invoices = [];
        let recognizedRows = 0;
        let missingFields = 0;
        let otherTypes = 0;
        let otherNumbers = 0;
        for (const row of rows.slice(index + 1)) {
          const cells = Array.from(row.cells);
          const references = names.flatMap((name, column) => {
            if (!labels.document.includes(name)) return [];
            const documentCell = cells[column];
            const linked = text(documentCell?.querySelector("a"));
            return [linked, text(documentCell)].filter(Boolean);
          });
          const numberOf = (reference) => reference.match(/INV\s*#?\s*(\d+)\s*$/i)?.[1] || reference.trim();
          const key = requestedNumber
            ? references.find((reference) => numberOf(reference) === requestedNumber)
            : references.find((reference) => /INV\s*#?\s*\d+\s*$/i.test(reference)) || references.find((reference) => /\d/.test(reference));
          const customer = text(cells[columns.customer]);
          const date = text(cells[columns.date]);
          const type = normalized(text(cells[columns.type]));
          if (!references.length || !customer || !/\d{1,4}[/-]\d{1,2}[/-]\d{1,4}/.test(date)) { missingFields++; continue; }
          if (type && !["invoice", "factura", "custinvc"].includes(type)) { otherTypes++; continue; }
          recognizedRows++;
          if (!key) { otherNumbers++; continue; }
          const linkedIds = new Set(cells.flatMap((cell) =>
            Array.from(cell.querySelectorAll?.("a[href]") || [], (link) => {
              const url = URL.parse(link.getAttribute("href"), origin);
              if (url?.origin !== origin || url.pathname !== "/app/accounting/transactions/custinvc.nl") return "";
              const ids = url.searchParams.getAll("id");
              return ids.length === 1 && /^[1-9]\d{0,17}$/.test(ids[0]) ? ids[0] : "";
            }).filter(Boolean)));
          const internalId = text(cells[columns.internalId]);
          if (/^[1-9]\d{0,17}$/.test(internalId)) linkedIds.add(internalId);
          const invoiceId = linkedIds.size === 1 ? [...linkedIds][0] : undefined;
          invoices.push({ ...Object.fromEntries(Object.entries(columns)
            .filter(([field]) => field !== "type" && field !== "internalId")
            .map(([field, column]) => [field, text(cells[column]).slice(0, 250)])), document: key.slice(-250), ...(invoiceId ? { invoiceId } : {}) });
          if (invoices.length >= 1000) break;
        }
        report({ phase: "rows", recognizedRows, missingFields, otherTypes, otherNumbers, matched: invoices.length,
          matchedWithoutBalance: invoices.filter((invoice) => !invoice.remaining).length });
        const result = { invoices, hasStatus: columns.status >= 0, hasRemaining: columns.remaining >= 0 };
        if (invoices.length) return result;
        if (requestedNumber && recognizedRows) emptyResult = result;
        if (/no records|no results|no se encontraron|sin resultados/i.test(text(table))) {
          emptyResult = result;
        }
      }
    }
    return emptyResult;
  }

  function renderedResults() {
    const rendered = onSearch ? parse(document) : null;
    return withDiagnostics(rendered ? { ...rendered, source: "visible", readAt: new Date().toISOString() }
      : { needsSearchPage: true });
  }

  if (renderOnly) return renderedResults();

  try {
    const response = await fetch(request, {
      credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
    });
    report({ phase: "http", status: response.status, html: Boolean(response.headers.get("Content-Type")?.includes("text/html")) });
    if (response.status === 401 || response.status === 403) {
      return withDiagnostics({ error: "NetSuite rechazó la consulta. Verifica tu sesión y el acceso a la búsqueda 2866." });
    }
    if (response.ok && response.headers.get("Content-Type")?.includes("text/html")) {
      const parsed = parse(new DOMParser().parseFromString(await response.text(), "text/html"));
      if (parsed) return withDiagnostics({ ...parsed, source: "response", readAt: new Date().toISOString() });
    }
  } catch (error) {
    report({ phase: "fetch-failed", timedOut: error?.name === "TimeoutError" });
  }
  return renderedResults();
}
