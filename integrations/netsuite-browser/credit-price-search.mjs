import { NETSUITE_ORIGIN } from "./invoice-search.mjs";

export function buildCreditPriceSearch(customer = "", range) {
  const url = new URL(range ? "/app/common/search/searchresults.nl" : "/app/common/search/adhocsearchresults.nl", NETSUITE_ORIGIN);
  url.search = new URLSearchParams({
    searchtype: "Transaction", CN_Entity_ENTITYID: customer.trim(), CN_Entity_ENTITYIDtype: "STARTSWITH",
    Transaction_ITEM: "@ALL@", Transaction_TRANDATErange: "ALL", Transaction_TRANDATE: "ALL",
    Transaction_TRANDATEfrom: "", Transaction_TRANDATEfromrel_formattedValue: "",
    Transaction_TRANDATEfromrel: "", Transaction_TRANDATEfromreltype: "DAGO",
    Transaction_TRANDATEto: "", Transaction_TRANDATEtorel_formattedValue: "",
    Transaction_TRANDATEtorel: "", Transaction_TRANDATEtoreltype: "DAGO",
    Transaction_TRANDATEmodi: "WITHIN", IT_Item_ISINACTIVE: "ANY", style: "NORMAL",
    sortcol: "Transaction_ITEM_raw", sortdir: "ASC", size: "50", csv: "HTML",
    report: "", grid: "", dle: "F", OfficeXML: "F", pdf: "", twbx: "F", refresh: "", scrollid: "2869", searchid: "2869", whence: "",
  }).toString().replaceAll("+", "%20");
  if (range) {
    const format = (date) => `${date.slice(5,7)}/${date.slice(8,10)}/${date.slice(0,4)}`;
    for (const key of ["Transaction_TRANDATErange", "Transaction_TRANDATE"]) url.searchParams.set(key, "CUSTOM");
    url.searchParams.set("Transaction_TRANDATEfrom", format(range.from));
    url.searchParams.set("Transaction_TRANDATEto", format(range.to));
    url.searchParams.set("sortcol", "Transaction_TRANDATE_raw");
    url.searchParams.set("sortdir", "DESC");
    if (range.from === range.to) url.searchParams.set("size", "1000");
  }
  return url;
}

// Runs inside the temporary results tab and advances using its own pager.
export function readCreditPricePage(customer, code, previousPage, readCount, doc, bulk = false) {
  doc ??= document;
  const text = (cell) => (cell?.textContent ?? "").replace(/\s+/g, " ").trim();
  const header = (cell) => text(cell).toUpperCase().replace(/\s*[▲▼↑↓]\s*$/, "")
    .replace(/^PRODUCT NAME$/, "PRODUCTO NAME");
  const headings = ["SALE DATE", "INVOICE NUMBER", "CUSTOMER", "PRODUCT", "PRODUCTO NAME", "UNIT PRICE"];
  if (bulk) headings.push("QUANTITY", "TOTAL AMOUNT", "SALES REP", "CUSTOMER INTERNAL ID");
  const body = text(doc.body);
  const totalText = /\bTOTAL\s*:\s*(\d[\d,]*)(?![\d,.])/i.exec(body)?.[1];
  const total = totalText == null ? null : Number(totalText.replaceAll(",", ""));
  const normalize = (value) => String(value ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
  const sameCustomer = (left, right) => normalize(left).localeCompare(normalize(right), undefined, { sensitivity: "base" }) === 0;
  const filters = Array.from(doc.querySelectorAll("input")).filter((input) =>
    /(?:^|_)CN_Entity_ENTITYID(?:_display)?$/i.test(input.name || input.id || ""));
  const verifiedFilter = filters.some((input) => sameCustomer(input.value, customer));
  for (const table of doc.querySelectorAll("table")) {
    const rows = Array.from(table.rows);
    const head = rows.findIndex((row) => headings.every((name) => Array.from(row.cells, header).includes(name)));
    if (head < 0) continue;
    const labels = Array.from(rows[head].cells, header);
    const indices = headings.map((name) => labels.indexOf(name));
    const detail = rows.slice(head + 1).filter((row) => row.cells.length === labels.length)
      .map((row) => indices.map((index) => text(row.cells[index])));
    if (!detail.length) continue;
    if (!Number.isSafeInteger(total) || total < 1) {
      return { error: "La búsqueda 2869 muestra ventas, pero EVA no pudo verificar el total de filas." };
    }
    const signature = JSON.stringify(detail);
    if (signature === previousPage) return null;
    const sales = [];
    for (const [date, invoice, shop, product, description, unitPrice, quantity, amount, seller, customerId] of detail) {
      if (!bulk && (normalize(product).replace(/\s*[-‐‑–]\s*/g, "-").toUpperCase() !== code.toUpperCase() ||
          (customer && !sameCustomer(shop, customer)))) continue;
      const price = unitPrice.replace(/^\$\s*/, "").replace(/^(\d{1,3}(?:,\d{3})+)(?=\.|$)/, (group) => group.replaceAll(",", ""));
      if (!bulk && (!shop || !invoice || !/^\d{1,10}(?:\.\d{1,2})?$/.test(price))) {
        return { error: "Hay una venta con número de factura o Unit Price inválido en la búsqueda 2869." };
      }
      if (bulk) {
        sales.push({ date, invoice, customer: shop, customer_id: customerId, code: product,
          description, quantity, unit_price: unitPrice, total: amount, seller });
        continue;
      }
      sales.push({ customer: customer || shop, code, invoice, date, description, salesPrice: price });
    }
    if (readCount + detail.length > total) return { error: "El total de filas de la búsqueda 2869 cambió durante la consulta." };
    const done = readCount + detail.length === total;
    if (!done) {
      const next = Array.from(doc.querySelectorAll("a, button, input[type=button]")).find((control) => {
        if (control.disabled || control.getAttribute("aria-disabled") === "true") return false;
        const label = [text(control), control.getAttribute("aria-label"), control.getAttribute("title"), control.getAttribute("rel"),
          control.querySelector?.("img")?.getAttribute("alt"), control.value].filter(Boolean).join(" ");
        if (/(?:^|[-_])(?:next|nextpage)(?:$|[-_])/i.test(control.id ?? "")) return true;
        return /^(?:(?:next(?: page)?|siguiente|página siguiente)(?:\s+(?:next(?: page)?|siguiente|página siguiente|[>›→]))*|[>›→])$/i.test(label.trim());
      });
      if (!next) return { error: "La búsqueda 2869 tiene más resultados y EVA no pudo abrir la página siguiente." };
      next.click();
    }
    return { done, rows: detail.length, signature, sales, total };
  }
  const emptyMessage = /\b(?:no (?:search )?results(?: found)?|no records (?:were )?found|no data available)\b|no se encontraron resultados|sin resultados/i.test(body);
  if (!readCount && (bulk || verifiedFilter) && total === 0 && emptyMessage) {
    return { done: true, rows: 0, sales: [] };
  }
  return null;
}
