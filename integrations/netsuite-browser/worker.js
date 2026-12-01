import { readCustomerWorkbook } from "./read-customer-workbook.mjs";
import { EVA_ORIGIN } from "./eva-origin.mjs";
import { readApplicable } from "./read-applicable.mjs";
import { readInvoices } from "./read-invoices.mjs";

import { buildInvoiceSearch, isInvoiceSearch, NETSUITE_ORIGIN } from "./invoice-search.mjs";

const allowedOrigins = new Set(["http://localhost:3000", "http://127.0.0.1:3000", EVA_ORIGIN].filter(Boolean));

async function readFrom(tabId, searchUrl, renderOnly = false, reader = readInvoices, trace) {
  const start = Date.now();
  const args = [searchUrl.href, renderOnly];
  if (trace && reader === readInvoices) args.push(true);
  const [execution] = await chrome.scripting.executeScript({
    target: { tabId }, func: reader, args,
  });
  const result = execution?.result;
  if (trace && trace.length < 55) trace.push({
    phase: "extension-read", mode: renderOnly ? "rendered" : "fetch", elapsedMs: Date.now() - start,
    reader: reader === readInvoices ? "report-2866" : "applicable",
    documentFilter: searchUrl.searchParams.get("Transaction_TRANID"),
    rows: result?.invoices?.length ?? result?.rows?.length ?? null,
    needsPage: Boolean(result?.needsSearchPage), failed: !result || Boolean(result.error),
    parser: result?.diagnostics,
  });
  return result;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function isPaymentPage(raw, expected) {
  try {
    const url = new URL(raw);
    return url.origin === NETSUITE_ORIGIN && url.pathname === expected.pathname &&
      url.searchParams.get("entity") === expected.searchParams.get("entity");
  } catch {
    return false;
  }
}

async function openSearchTemporarily(windowId, searchUrl, reader = readInvoices, matches = isInvoiceSearch, trace) {
  const { id } = await chrome.tabs.create({ url: searchUrl.href, active: false, windowId });
  if (id == null) return { error: "No se pudo abrir la búsqueda de facturas en NetSuite." };

  try {
    // Read only our own temporary tab. Never activate, reload, or navigate the employee's original tab.
    const expires = Date.now() + 12000;
    do {
      const current = await chrome.tabs.get(id);
      if (current.status === "complete" && matches(current.url, searchUrl)) {
        const result = await readFrom(id, searchUrl, true, reader, trace);
        if (result && !result.needsSearchPage) return result.error ? result : { ...result, source: "background" };
      } else if (current.status === "complete" && !current.pendingUrl) {
        trace?.push({ phase: "unexpected-navigation" });
        return { error: "NetSuite no abrió la consulta. Comprueba tu sesión y los permisos de tu rol." };
      }
      await delay(250);
    } while (Date.now() < expires);
    trace?.push({ phase: "render-timeout" });
    return { error: "No se pudo leer la tabla de NetSuite. Verifica que tu rol pueda ver los documentos aplicables y que la tabla muestre sus saldos." };
  } finally {
    const current = await chrome.tabs.get(id).catch(() => null);
    if (current && !current.active && matches(current.url || current.pendingUrl, searchUrl)) {
      await chrome.tabs.remove(id).catch(() => {});
    }
  }
}

async function consultNetSuite(from, to, customerId, documentNumber, trace, credit, locationId) {
  const searchUrl = buildInvoiceSearch(from, to, customerId, documentNumber, credit, locationId);
  if (!searchUrl) return { error: "Selecciona un rango válido de fechas." };
  const tabs = await chrome.tabs.query({ url: `${NETSUITE_ORIGIN}/*` });
  const [selected] = tabs.filter((tab) => tab.id != null && tab.url && new URL(tab.url).origin === NETSUITE_ORIGIN)
    .sort((a, b) => Number(isInvoiceSearch(b.url, searchUrl)) - Number(isInvoiceSearch(a.url, searchUrl))
      || (b.lastAccessed || 0) - (a.lastAccessed || 0));
  if (!selected) {
    return { error: "Abre cualquier página de NetSuite CAD e inicia sesión en el mismo perfil de Chrome o Edge que EVA." };
  }
  const result = await readFrom(selected.id, searchUrl, false, readInvoices, trace);
  if (result && !result.needsSearchPage) return result;
  return openSearchTemporarily(selected.windowId, searchUrl, readInvoices, isInvoiceSearch, trace);
}

async function consultApplicable(customerId, trace) {
  if (typeof customerId !== "string" || !/^\d{1,18}$/.test(customerId)) {
    return { error: "El cliente no tiene un Internal ID válido." };
  }
  const url = new URL("/app/accounting/transactions/custpymt.nl", NETSUITE_ORIGIN);
  url.searchParams.set("entity", customerId);
  const tabs = await chrome.tabs.query({ url: `${NETSUITE_ORIGIN}/*` });
  const tab = tabs.find(({ id, url }) => id != null && url && new URL(url).origin === NETSUITE_ORIGIN);
  if (!tab) return { error: "Inicia sesión en NetSuite CAD en este mismo perfil del navegador." };
  const ready = tabs.find((candidate) => candidate.id != null && candidate.status === "complete" && isPaymentPage(candidate.url, url));
  if (ready) {
    const rendered = await readFrom(ready.id, url, true, readApplicable, trace).catch(() => null);
    if (rendered && !rendered.needsSearchPage) return rendered;
  }
  const result = await readFrom(tab.id, url, false, readApplicable, trace);
  if (result && !result.needsSearchPage) return result;
  return openSearchTemporarily(tab.windowId, url, readApplicable, isPaymentPage, trace);
}

async function consultCustomers() {
  const tabs = await chrome.tabs.query({ url: `${NETSUITE_ORIGIN}/*` });
  const tab = tabs.find(({ id, url }) => id != null && url && new URL(url).origin === NETSUITE_ORIGIN);
  if (!tab) return { error: "Abre NetSuite CAD e inicia sesión en el mismo perfil del navegador que EVA." };
  const [execution] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readCustomerWorkbook });
  return execution?.result ?? { error: "No se pudo leer el reporte de clientes." };
}

chrome.runtime.onMessageExternal.addListener((request, sender, respond) => {
  let callingUrl;
  try {
    callingUrl = new URL(sender.url);
  } catch {
    return false;
  }
  if (!allowedOrigins.has(callingUrl.origin) || (sender.frameId ?? 0) !== 0) return false;
  const path = callingUrl.pathname.replace(/\/$/, "");
  if (request?.type === "eva-read-cad-customers") {
    if (path !== "/business") return false;
    void consultCustomers().then(respond).catch(() =>
      respond({ error: "No se pudo descargar el reporte 2865. Verifica la sesión y el permiso de exportación en NetSuite." }));
    return true;
  }
  if (path !== "/employee" || !["eva-read-cad-invoices-range", "eva-read-applicable"].includes(request?.type)) return false;

  const trace = request.diagnostic === true ? [] : undefined;
  const consultation = request.type === "eva-read-applicable"
    ? consultApplicable(request.customerId, trace)
    : consultNetSuite(request.from, request.to, request.customerId, request.documentNumber, trace, request.credit === true, request.locationId).then((first) => {
      if (first.invoices?.length === 0 && typeof request.documentNumber === "string" &&
          /^(INV|CM)\d{1,18}$/.test(request.documentNumber)) {
        return consultNetSuite(request.from, request.to, request.customerId, request.documentNumber.replace(/^(INV|CM)/, ""), trace, request.credit === true, request.locationId);
      }
      return first;
    });
  void consultation.then((result) => respond(trace ? { ...result, trace } : result)).catch(() => {
    respond({ error: "La extensión no pudo consultar NetSuite. Revisa su permiso para la cuenta CAD y la sesión del navegador.", trace });
  });
  return true;
});
