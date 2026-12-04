// All helpers are inside this function so chrome.scripting can serialize it as-is.
export async function readInvoices(searchUrl, renderOnly = false, diagnostic = false, renderedPage) {
  const origin = "https://5616726.app.netsuite.com";
  const searchPath = "/app/common/search/searchresults.nl";
  const current = new URL(location.href);
  const request = new URL(searchUrl);
  const filterKeys = [
    "searchid", "Transaction_TYPE", "Transaction_LOCATION",
    "Transaction_TRANDATEfrom", "Transaction_TRANDATEto", "Transaction_TRANDATEmodi",
    "Transaction_NAME", "Transaction_NUMBERTEXT", "Transaction_NUMBERTEXTtype",
  ];
  const validSearch = request.origin === origin && request.pathname === searchPath
    && request.searchParams.get("searchid") === "2866";
  const onSearch = current.pathname === searchPath
    && filterKeys.every((key) => (current.searchParams.get(key) || "") === (request.searchParams.get(key) || ""));
  if (!validSearch || current.origin !== origin || (renderOnly && !onSearch)) {
    return { error: "La sesión de NetSuite CAD no está disponible. Inicia sesión y vuelve a consultar." };
  }

  const events = [];
  const report = (event) => { if (diagnostic && events.length < 80) events.push(event); };
  const withDiagnostics = (result) => diagnostic ? { ...result, diagnostics: events } : result;
  const labels = {
    date: ["date", "fecha", "transaction date"],
    createdDate: ["date created", "created date", "fecha de creacion"],
    dueDate: ["due date", "fecha de vencimiento", "vencimiento"],
    document: ["document number", "invoice number", "numero de documento", "numero de factura"],
    customer: ["name", "customer", "entity", "nombre", "cliente"],
    status: ["status", "invoice status", "estado"],
    amount: ["amount", "total amount", "importe", "monto"],
    seller: ["sales rep", "sales representative", "vendedor"],
    location: ["location", "customer location", "locacion"],
    remaining: ["amount remaining", "amount due", "balance remaining", "importe pendiente", "saldo pendiente"],
    type: ["type", "tipo"],
    comments: ["memo", "memo main", "memo main line", "memo mainline", "transaction memo", "comments", "comment", "comentarios", "nota"],
    internalId: ["internal id", "transaction internal id", "id interno", "id interno de transaccion"],
  };
  function normalized(value) {
    return value.normalize("NFD").replace(/\p{Diacritic}/gu, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
  }
  function text(cell) {
    return (cell?.textContent || "").replace(/\s+/g, " ").trim();
  }
  function nextPageUrl(doc, pageUrl) {
    let anchors = [];
    try { anchors = Array.from(doc.querySelectorAll("a[href]") || []); } catch { /* no pager in this document */ }
    const candidates = anchors.map((anchor) => {
      const rawLabel = [
        text(anchor), anchor.getAttribute?.("aria-label") || "",
        anchor.getAttribute?.("title") || "", anchor.getAttribute?.("rel") || "",
      ].join(" ").trim();
      const label = normalized(rawLabel);
      const href = anchor.getAttribute?.("href");
      return { label, rawLabel, href };
    }).filter(({ label, rawLabel, href }) => href && (
      /\b(next|next page|siguiente|pagina siguiente)\b/.test(label) ||
      [">", ">>", "›", "»", "→"].includes(rawLabel)
    ));
    for (const candidate of candidates) {
      try {
        const next = new URL(candidate.href, pageUrl);
        if (next.origin !== origin || next.pathname !== searchPath ||
            next.searchParams.get("searchid") !== "2866") continue;
        if (!filterKeys.every((key) => (next.searchParams.get(key) || "") === (request.searchParams.get(key) || ""))) continue;
        next.searchParams.delete("_csrf");
        if (next.href !== pageUrl.href) return next;
      } catch { /* ignore malformed or unsafe pager links */ }
    }
    return null;
  }
  function parse(doc, pageUrl) {
    const columnHasText = (cell) => Boolean(text(cell));
    const creditSearch = request.searchParams.get("Transaction_TYPE") === "CustCred";
    const requestedNumber = request.searchParams.get("Transaction_NUMBERTEXT")?.replace(/^(INV|CM)/i, "");
    const totals = new Set(Array.from((doc.body?.textContent || "").matchAll(/(?<![a-z])TOTAL\s*:\s*(\d[\d,]*)(?![\d,.])/gi),
      (match) => Number(match[1].replaceAll(",", ""))));
    const expectedTotal = totals.size === 1 ? [...totals][0] : undefined;
    const tables = doc.querySelectorAll("table");
    const filter = doc.querySelector?.('[name="Transaction_NUMBERTEXT"], [id="Transaction_NUMBERTEXT"]');
    report({ phase: "html", tables: tables.length, documentFilterPresent: Boolean(filter),
      documentFilterMatchesRequest: filter ? filter.value === request.searchParams.get("Transaction_NUMBERTEXT") : null });
    let emptyResult = null;
    for (const table of tables) {
      const rows = Array.from(table.rows || []);
      // Ignore layout tables whose rows contain other tables, and repeated content outside the results grid.
      for (let index = 0; index < Math.min(rows.length, 12); index++) {
        const headers = Array.from(rows[index].cells || []);
        if (headers.length < 3 || headers.some((cell) => cell.querySelector?.("table"))) continue;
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
          const cells = Array.from(row.cells || []);
          const references = names.flatMap((name, column) => {
            if (!labels.document.includes(name)) return [];
            const documentCell = cells[column];
            const linked = text(documentCell?.querySelector?.("a"));
            return [linked, text(documentCell)].filter(Boolean);
          });
          const numberOf = (reference) => reference.match(/(?:INV|CM)\s*#?\s*(\d+)\s*$/i)?.[1] || reference.trim();
          const key = requestedNumber
            ? references.find((reference) => numberOf(reference) === requestedNumber)
            : references.find((reference) => /(?:INV|CM)\s*#?\s*\d+\s*$/i.test(reference)) || references.find((reference) => /\d/.test(reference));
          const customer = text(cells[columns.customer]);
          const date = text(cells[columns.date]);
          const type = normalized(text(cells[columns.type]));
          if (!references.length || !customer || !/\d{1,4}[/-]\d{1,2}[/-]\d{1,4}/.test(date)) { missingFields++; continue; }
          const credit = type ? ["credit memo", "credit", "nota de credito", "credito", "custcred"].includes(type)
            : references.some((reference) => /CM\s*#?\s*\d+\s*$/i.test(reference))
              || creditSearch && !references.some((reference) => /INV\s*#?\s*\d+\s*$/i.test(reference));
          if (type && !credit && !["invoice", "factura", "custinvc"].includes(type) || credit !== creditSearch) {
            otherTypes++; continue;
          }
          recognizedRows++;
          if (!key) { otherNumbers++; continue; }
          const linkedIds = new Set(cells.flatMap((cell) =>
            Array.from(cell.querySelectorAll?.("a[href]") || [], (link) => {
              const url = new URL(link.getAttribute("href"), origin);
              if (url.origin !== origin || url.pathname !== (credit ? "/app/accounting/transactions/custcred.nl" : "/app/accounting/transactions/custinvc.nl")) return "";
              const ids = url.searchParams.getAll("id");
              return ids.length === 1 && /^[1-9]\d{0,17}$/.test(ids[0]) ? ids[0] : "";
            }).filter(Boolean)));
          const internalId = text(cells[columns.internalId]);
          if (/^[1-9]\d{0,17}$/.test(internalId)) linkedIds.add(internalId);
          const entityIds = new Set(Array.from(cells[columns.customer]?.querySelectorAll?.("a[href]") || [], (link) => {
            const entity = URL.parse(link.getAttribute("href"), origin);
            const ids = entity?.searchParams.getAll("id") || [];
            return entity?.origin === origin && entity.pathname === "/app/common/entity/custjob.nl"
              && ids.length === 1 && /^[1-9]\d{0,17}$/.test(ids[0]) ? ids[0] : "";
          }).filter(Boolean));
          const customerId = entityIds.size === 1 ? [...entityIds][0] : undefined;
          const invoiceId = linkedIds.size === 1 ? [...linkedIds][0] : undefined;
          invoices.push({ ...Object.fromEntries(Object.entries(columns)
            .filter(([field, column]) => field !== "type" && field !== "internalId" && (!["comments", "createdDate", "dueDate", "seller", "location"].includes(field) || columnHasText(cells[column])))
            .map(([field, column]) => [field, text(cells[column]).slice(0, 250)])), document: key.slice(-250), ...(credit ? { credit: true } : {}), ...(invoiceId ? { invoiceId } : {}), ...(customerId ? { customerId } : {}) });
        }
        report({ phase: "rows", recognizedRows, missingFields, otherTypes, otherNumbers, matched: invoices.length,
          matchedWithoutBalance: invoices.filter((invoice) => !invoice.remaining).length });
        const result = { invoices, expectedTotal, hasStatus: columns.status >= 0, hasRemaining: columns.remaining >= 0,
          nextPage: nextPageUrl(doc, pageUrl) };
        if (invoices.length) return result;
        if (expectedTotal === 0) return result;
        if (requestedNumber && recognizedRows) emptyResult = result;
        const emptyRow = rows.slice(index + 1).some((row) => row.cells?.length === 1 &&
          /^(?:no (?:records|results)(?: to (?:show|display)| found)?|no se encontraron(?: resultados| registros)?|sin resultados)[.!]?$/i.test(text(row.cells[0])));
        if (emptyRow) emptyResult = { ...result, expectedTotal: expectedTotal ?? 0 };

      }
    }
    return emptyResult;
  }

  async function fetchPage(url) {
    const response = await fetch(url, {
      credentials: "same-origin", cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    report({ phase: "http", status: response.status, html: Boolean(response.headers.get("Content-Type")?.includes("text/html")) });
    if (response.status === 401 || response.status === 403) {
      throw new Error("NetSuite rechazó la consulta. Verifica tu sesión y el acceso a la búsqueda 2866.");
    }
    if (!response.ok || !response.headers.get("Content-Type")?.includes("text/html")) {
      throw new Error(`NetSuite no devolvió una página HTML válida (HTTP ${response.status}).`);
    }
    return new DOMParser().parseFromString(await response.text(), "text/html");
  }

  async function collectAll(firstDocument, firstUrl, source) {
    const all = new Map();
    let pageUrl = firstUrl;
    let doc = firstDocument;
    let pages = 0;
    let hasStatus = false;
    let hasRemaining = false;
    const visited = new Set();
    let expectedTotal;
    while (doc) {
      if (visited.has(pageUrl.href)) throw new Error("NetSuite repitió una página de resultados; se detuvo la consulta para evitar duplicados.");
      visited.add(pageUrl.href);
      pages++;
      const parsed = parse(doc, pageUrl);
      if (!parsed) {
        if (pages === 1) return null;
        throw new Error(`No se pudo interpretar la página ${pages} del reporte de NetSuite.`);
      }
      if (pages === 1 && parsed.nextPage && parsed.expectedTotal > 100 * parsed.invoices.length && parsed.invoices.length === 50) {
        throw new Error("La búsqueda supera 100 páginas. Acota el rango de fechas antes de continuar.");
      }
      if (parsed.expectedTotal !== undefined) {
        if (expectedTotal !== undefined && expectedTotal !== parsed.expectedTotal) throw new Error("El total de la búsqueda cambió durante la consulta.");
        expectedTotal = parsed.expectedTotal;
      }
      hasStatus ||= parsed.hasStatus;
      hasRemaining ||= parsed.hasRemaining;
      for (const invoice of parsed.invoices) {
        const identity = invoice.invoiceId
          ? `id:${invoice.invoiceId}`
          : `${normalized(invoice.customer || "")}:${invoice.credit === true}:${normalized(invoice.document || "")}:${invoice.date || ""}`;
        if (!all.has(identity)) all.set(identity, invoice);
      }
      report({ phase: "pagination", page: pages, pageRows: parsed.invoices.length, totalRows: all.size,
        hasNext: Boolean(parsed.nextPage) });
      if (!parsed.nextPage) break;
      if (pages >= 100) throw new Error("La búsqueda supera 100 páginas. Acota el rango de fechas antes de continuar.");
      pageUrl = parsed.nextPage;
      try {
        doc = await fetchPage(pageUrl);
      } catch (error) {
        report({ phase: "pagination-failed", page: pages + 1 });
        throw new Error(`Se recuperaron ${all.size} registros, pero falló la página ${pages + 1}. No se mostrarán resultados parciales. ${error?.message || ""}`.trim());
      }
    }
    if (!request.searchParams.has("Transaction_NUMBERTEXT") && expectedTotal !== undefined && all.size !== expectedTotal) {
      throw new Error(`NetSuite anunció ${expectedTotal} resultados y EVA verificó ${all.size}. Revisa la paginación y las filas del reporte.`);
    }
    return withDiagnostics({ invoices: [...all.values()], hasStatus, hasRemaining,
      source, pages, verifiedTotal: expectedTotal, complete: true, readAt: new Date().toISOString() });
  }

  if (renderedPage) {
    const parsed = parse(document, current);
    if (!parsed || parsed.expectedTotal === undefined) return { pending: "Falta el contador TOTAL de la búsqueda 2866." };
    if (!renderedPage.count && parsed.invoices.length === 50 && parsed.expectedTotal > 5000) {
      return { error: "La búsqueda supera 100 páginas. Acota el rango de fechas antes de continuar." };
    }
    const signature = JSON.stringify(parsed.invoices);
    if (signature === renderedPage.previous) return { pending: "NetSuite todavía muestra la página anterior." };
    const consumed = renderedPage.count + parsed.invoices.length;
    if (consumed > parsed.expectedTotal) return { error: "Cambió el total de la búsqueda 2866." };
    const done = consumed === parsed.expectedTotal;
    if (!done) {
      if (!parsed.invoices.length) return { error: "NetSuite mostró una página vacía antes de completar la consulta." };
      const next = Array.from(document.querySelectorAll("a, button, input[type=button], [role=button], [id*=next i]")).find((control) => {
        if (control.disabled || control.getAttribute("aria-disabled") === "true") return false;
        const labels = [text(control), control.title, control.getAttribute("aria-label"), control.getAttribute("rel"),
          control.querySelector("img")?.alt, control.querySelector("img")?.title, control.value];
        return labels.some((label) => /^(?:next(?: page)?|siguiente|página siguiente|[>›→])$/i.test(label?.trim() || "")) ||
          /(?:^|[-_])(?:next|nextpage)(?:$|[-_])|^lstinext$|^nextsegment$/i.test(control.id || "");
      });
      if (!next) return { error: "Faltan facturas y no se encontró la página siguiente de NetSuite." };
      next.click();
    }
    return { invoices: parsed.invoices, total: parsed.expectedTotal, hasRemaining: parsed.hasRemaining, signature, done };
  }

  if (renderOnly) {
    const rendered = onSearch ? await collectAll(document, current, "visible") : null;
    return rendered ? rendered : withDiagnostics({ needsSearchPage: true });
  }

  try {
    const firstDocument = await fetchPage(request);
    const result = await collectAll(firstDocument, request, "response");
    if (result) return result;
  } catch (error) {
    report({ phase: "fetch-failed", timedOut: error?.name === "TimeoutError" });
    if (/NetSuite rechazó|falló la página|supera 100 páginas|repitió una página/.test(error?.message || "")) {
      return withDiagnostics({ error: error.message });
    }
  }
  if (onSearch) {
    try {
      const rendered = await collectAll(document, current, "visible");
      if (rendered) return rendered;
    } catch (error) {
      return withDiagnostics({ error: error?.message || "No se pudo completar la lectura de NetSuite." });
    }
  }
  return withDiagnostics({ error: "No se pudo leer el reporte de facturas de NetSuite. Verifica tu sesión, los permisos y la paginación del reporte." });
}
