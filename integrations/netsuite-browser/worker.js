import { readInvoiceEvidence } from "./read-invoice-evidence.mjs";
import {canControl} from "./ev-control-origin.mjs";
import { installBackground } from "./ev-background.mjs";
import { withAbort } from "./ev-session.mjs";
import { parseDeletedRecords } from "./ev-deleted-records.mjs";
import { buildEvUrl, validateEvCsv } from "./ev-csv.mjs";
import { readEvCsv } from "./read-ev-csv.mjs";
import { readReceivablesPage } from "./read-receivables.mjs";
import { buildCreditPriceSearch, readCreditPricePage } from "./credit-price-search.mjs";
import { prefillCreditMemo, readCreditItem } from "./credit-memo.mjs";
import { readCustomerWorkbook } from "./read-customer-workbook.mjs";
import { EVA_ORIGIN } from "./eva-origin.mjs";

import { buildGeneralTransactionSearch, NETSUITE_ORIGIN } from "./invoice-search.mjs";

const allowedOrigins = new Set(["http://localhost:3000", "http://127.0.0.1:3000", EVA_ORIGIN].filter(Boolean));

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function consultCustomers(signal, requestId) {
  const tabs = await chrome.tabs.query({ url: `${NETSUITE_ORIGIN}/*` });
  const tab = tabs.find(({ id, url }) => id != null && url && new URL(url).origin === NETSUITE_ORIGIN);
  if (!tab) return { error: "Abre NetSuite CAD e inicia sesión en el mismo perfil del navegador que EVA." };
  signal?.throwIfAborted();
  const cancel = () => {
    void chrome.scripting.executeScript({
      target: { tabId: tab.id }, args: [requestId],
      func: (id) => globalThis.evaCustomerDownloads?.get(id)?.abort(),
    }).catch(() => {});
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const [execution] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, func: readCustomerWorkbook, args: [requestId ?? null],
    });
    signal?.throwIfAborted();
    return execution?.result ?? { error: "No se pudo leer el reporte de clientes." };
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

async function creditTab(url, active) {
  const [session] = await chrome.tabs.query({ url: `${NETSUITE_ORIGIN}/*` });
  if (!session) throw new Error("Sesión de NetSuite no disponible. Abre NetSuite e inicia sesión.");
  return chrome.tabs.create({ url, active, windowId: session.windowId });
}

async function readSalesMonth(from, to) {
  if (typeof from !== "string" || typeof to !== "string" || from.slice(0, 7) !== to.slice(0, 7)) {
    throw new Error("Elige un mes válido.");
  }
  return readGeneralDocuments(from, to, undefined, undefined, false);
}

async function readCustomerFinances(customerId, credit) {
  if (typeof customerId !== "string" || !/^[1-9]\d{0,17}$/.test(customerId)) throw new Error("Cliente inválido.");
  return readGeneralDocuments("1900-01-01", "2099-12-31", customerId, undefined, credit);
}

async function readGeneralDocuments(from, to, customerId, reference, credit, locationId) {
  const url = buildGeneralTransactionSearch(from, to, customerId, reference, credit, locationId);
  if (!url) throw new Error("Selecciona un rango válido de fechas.");
  const report = await readReceivables(url);
  const invoices = new Map();
  for (const row of report.rows) {
    const kind = row.type?.trim();
    if (credit ? !/^(credit memo|nota de cr[eé]dito)$/i.test(kind) : !/^(invoice|factura)$/i.test(kind)) continue;
    if (customerId && row["customer id"] && row["customer id"] !== customerId) continue;
    const document = row["document number"];
    if (reference && !document.replace(/^(INV|CM)\s*/i, "").startsWith(reference.replace(/^(INV|CM)/i, ""))) continue;
    const customer = row.name;
    const invoiceId = /^[1-9]\d{0,17}$/.test(row["document id"]) ? row["document id"] : undefined;
    const status = row.status?.trim().replace(/\s+/g, " ") || "";
    const open = /(?:^|:\s*)(?:open|abiert[oa])$/i.test(status);
    const settled = /(?:^|:\s*)(?:paid in full|fully applied|voided|pagad[oa] en su totalidad|aplicado en su totalidad)$/i.test(status);
    const remaining = settled || (credit && !open) ? "0" : row["amount remaining"];
    const key = invoiceId || JSON.stringify([customer, document]);
    if (invoices.has(key)) continue;
    invoices.set(key, { document, customer, invoiceId, credit: credit === true,
      date: row.date || row["transaction date"] || row["date created"], createdDate: row["date created"],
      amount: row.amount, original: row.amount, remaining,
      dueDate: row["due date receive by"] || row["due date"], daysOpen: row["days open"],
      status, seller: row["sales rep"], territory: row["cad territory transaction"],
      location: row["customer location"] || row.location, comments: row.comments || row.memo });
  }
  return { invoices: [...invoices.values()], complete: true, verifiedTotal: invoices.size,
    hasRemaining: true, hasStatus: true, pages: report.pages, readAt: new Date().toISOString() };
}

async function readReceivables(searchUrl, signal) {
  for (let attempt = 0; ; attempt++) {
    try { return await readReceivablesOnce(searchUrl, false, false, signal); }
    catch (error) {
      if (attempt >= 2 || !/cambió el total|total del reporte 2474 cambió/i.test(error.message)) throw error;
      await delay(500 * (attempt + 1));
    }
  }
}

async function readReceivablesOnce(searchUrl, products = false, creditDetails = false, signal) {
  const url = searchUrl;
  const reportId = creditDetails ? "2870" : products ? "2868" : "2474";
  signal?.throwIfAborted();
  const tab = await creditTab(url.href, false);
  const invoices = [];
  const visited = new Set();
  let previous = "";
  let total;
  let pending = "NetSuite no terminó de cargar la pestaña.";
  try {
    let expires = Date.now() + 45_000;
    do {
      signal?.throwIfAborted();
      const state = await chrome.tabs.get(tab.id);
      if (state.status === "complete" && state.url) {
        const current = new URL(state.url);
        if (current.origin !== url.origin || current.pathname !== url.pathname ||
            !["searchid", "scrollid"].some((key) => current.searchParams.get(key) === reportId)) {
          if (current.origin !== url.origin || /login|saml|signin/i.test(current.pathname)) {
            throw new Error("Sesión de NetSuite no disponible. Vuelve a iniciar sesión.");
          }
          throw new Error(`NetSuite no abrió el reporte ${reportId}. Revisa la sesión y el permiso del reporte.`);
        }
        if (!products && !creditDetails && total === undefined && ["Transaction_TRANDATEfrom", "Transaction_TRANDATEto"].some((key) =>
            (current.searchParams.get(key) || "").replace(/\b0(?=\d)/g, "") !==
            searchUrl.searchParams.get(key).replace(/\b0(?=\d)/g, ""))) {
          throw new Error("NetSuite no conservó el período solicitado para el reporte 2474.");
        }
        if (total === undefined && ["Transaction_NAME", "Transaction_LOCATION"].some((key) =>
            url.searchParams.get(key) && current.searchParams.get(key) !== url.searchParams.get(key))) {
          throw new Error("NetSuite no conservó el filtro de cliente o ubicación del reporte 2474.");
        }
        if (total === undefined && url.searchParams.get("Transaction_NUMBERTEXTtype") === "IS" &&
            ["Transaction_NUMBERTEXT", "Transaction_NUMBERTEXTtype"].some((key) =>
              current.searchParams.get(key) !== url.searchParams.get(key))) {
          throw new Error("NetSuite no conservó el filtro por número de documento.");
        }
        const [execution] = await chrome.scripting.executeScript({
          target: { tabId: tab.id }, func: readReceivablesPage, args: creditDetails ? [previous, invoices.length, null, false, false, true]
            : products ? [previous, invoices.length, null, false, true] : [previous, invoices.length, null, true],
        });
        const page = execution?.result;
        if (page?.error) throw new Error(page.error);
        if (page?.pending) pending = page.pending;
        if (page && !page.pending) {
          if ((total !== undefined && total !== page.total) || visited.has(page.signature)) {
            throw new Error(`NetSuite repitió una página o cambió el total del reporte ${reportId}.`);
          }
          total = page.total;
          invoices.push(...page.rows);
          if (page.done) return { rows: invoices, complete: true, pages: visited.size + 1 };
          previous = page.signature;
          visited.add(previous);
          expires = Date.now() + 15_000;
          if (visited.size >= 100) throw new Error(`El reporte ${reportId} supera las 100 páginas.`);
        }
      }
      await delay(250);
    } while (Date.now() < expires);
    throw new Error(`Reporte ${reportId}: ${pending} Filas leídas: ${invoices.length}${total === undefined ? "" : ` de ${total}`}.`);
  } finally {
    const state = await chrome.tabs.get(tab.id).catch(() => null);
    if (state && (signal?.aborted || !state.active)) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

async function readCreditHistory(customer, code, range, signal) {
  if (range && (!/^\d{4}-\d{2}-\d{2}$/.test(range.from) || !/^\d{4}-\d{2}-\d{2}$/.test(range.to) ||
    !(Date.parse(range.to) - Date.parse(range.from) >= 0 && Date.parse(range.to) - Date.parse(range.from) <= 10 * 86400000))) {
    throw new Error("Período inválido para el reporte 2869.");
  }
  if (typeof customer !== "string" || customer.length > 250 ||
      typeof code !== "string" || (!range && !/^[\w. /-]{1,80}$/.test(code))) throw new Error("Cliente o código inválido.");
  const url = buildCreditPriceSearch(customer, range);
  signal?.throwIfAborted();
  const tab = await creditTab(url.href, false);
  const sales = [];
  let signature = "";
  let total;
  const visited = new Set();
  let rows = 0;
  try {
    const singleDay = range && range.from === range.to;
    const started = Date.now();
    const limit = started + (singleDay ? 240_000 : 120_000);
    let expires = started + (singleDay ? 180_000 : range ? 45_000 : 25_000);
    do {
      signal?.throwIfAborted();
      const state = await chrome.tabs.get(tab.id);
      if (state.status === "complete" && state.url) {
        const current = new URL(state.url);
        if (current.origin !== NETSUITE_ORIGIN || current.pathname !== url.pathname ||
          !["searchid", "scrollid"].some((key) => current.searchParams.get(key) === "2869")) {
          throw new Error("NetSuite no abrió la búsqueda 2869. Revisa tu sesión y los permisos.");
        }
        if (range && rows === 0 && ["Transaction_TRANDATEfrom", "Transaction_TRANDATEto"].some((key) =>
          (current.searchParams.get(key) || "").replace(/\b0(?=\d)/g, "") !== url.searchParams.get(key).replace(/\b0(?=\d)/g, ""))) {
          throw new Error("NetSuite no conservó el período solicitado para el historial 2869.");
        }
        const [execution] = await chrome.scripting.executeScript({
          target: { tabId: tab.id }, func: readCreditPricePage, args: [customer, code, signature, rows, null, !!range],
        });
        const page = execution?.result;
        if (page?.error) throw new Error(page.error);
        if (page) {
          if (visited.has(page.signature) || (total !== undefined && page.total !== total)) {
            throw new Error("NetSuite repitió o cambió los resultados de la búsqueda 2869.");
          }
          visited.add(page.signature);
          total = page.total;
          if (range && total > (singleDay ? 20000 : 5000)) {
            throw new Error(singleDay
              ? `Demasiadas filas del historial 2869 para ${range.from} (${total}; máximo 20,000 por día).`
              : "Demasiadas filas del historial 2869.");
          }
          sales.push(...page.sales);
          if (page.done) return { incomplete: false, sales };
          signature = page.signature;
          rows += page.rows;
          expires = Math.min(limit, Date.now() + 30_000);
        }
      }
      await delay(250);
    } while (Date.now() < expires);
    const period = range ? ` (${range.from} a ${range.to})` : "";
    throw new Error(`No se pudo completar el historial de la búsqueda 2869${period}. ${rows} filas leídas${total === undefined ? "" : ` de ${total}`}. ${rows ? "NetSuite no avanzó a la página siguiente." : "No se pudo verificar la primera página de resultados."}`);

  } finally {
    const state = await chrome.tabs.get(tab.id).catch(() => null);
    if (state && (signal?.aborted || !state.active)) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

async function lookupCreditItem(itemId) {
  if (typeof itemId !== "string" || !/^[1-9]\d{0,15}$/.test(itemId)) throw new Error("Ingresa un ID de artículo válido.");
  const url = `${NETSUITE_ORIGIN}/app/common/item/item.nl?id=${itemId}`;
  const tab = await creditTab(url, false);
  try {
    for (let attempt = 0; attempt < 35; attempt++) {
      const state = await chrome.tabs.get(tab.id);
      if (state.status === "complete" && state.url) {
        const [execution] = await chrome.scripting.executeScript({
          target: { tabId: tab.id }, func: readCreditItem, args: [itemId],
        });
        return execution?.result ?? { error: "No se pudo leer la ficha." };
      }
      await delay(250);
    }
    throw new Error("NetSuite no cargó la ficha a tiempo.");
  } finally {
    const state = await chrome.tabs.get(tab.id).catch(() => null);
    if (state && !state.active) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

async function openCreditDraft(draft) {
  if (!draft || typeof draft.customerId !== "string" || !/^[1-9]\d{0,17}$/.test(draft.customerId) ||
      typeof draft.location !== "string" || !draft.location.trim() || draft.location.length > 250 ||
      typeof draft.po !== "string" || !draft.po.trim() || draft.po.length > 100 ||
      (draft.date !== undefined && (typeof draft.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(draft.date) ||
        !Number.isFinite(Date.parse(draft.date)) || new Date(draft.date).toISOString().slice(0, 10) !== draft.date)) ||
      !Array.isArray(draft.lines) || draft.lines.length < 1 || draft.lines.length > 50 ||
      !draft.lines.every((line) => line && ["22100","22101"].includes(line.itemId) &&
        Number.isSafeInteger(line.quantity) && line.quantity > 0 &&
        typeof line.description === "string" && line.description.length <= 1000 &&
        typeof line.rate === "string" && /^\d{1,10}\.\d{2}$/.test(line.rate) &&
        typeof line.expectedAmount === "string" && /^\d{1,15}\.\d{2}$/.test(line.expectedAmount))) {
    throw new Error("El borrador no es válido.");
  }
  let recordId;
  if (draft.documentNumber !== undefined) {
    if (typeof draft.documentNumber !== "string" || !/^CM[0-9]{1,18}$/.test(draft.documentNumber)) {
      throw new Error("El número de crédito de NetSuite no es válido.");
    }
    const search = buildGeneralTransactionSearch("1900-01-01", "2099-12-31", undefined, draft.documentNumber, true);
    search.searchParams.set("Transaction_NUMBERTEXTtype", "IS");
    const { rows } = await readReceivables(search);
    const ids = [...new Set(rows.filter((row) => row["document number"]?.trim().toUpperCase() === draft.documentNumber)
      .map((row) => row["document id"]).filter((id) => /^[1-9][0-9]{0,17}$/.test(id)))];
    if (ids.length !== 1) throw new Error("No se pudo identificar el crédito exacto en NetSuite.");
    [recordId] = ids;
  }
  const url = `${NETSUITE_ORIGIN}/app/accounting/transactions/custcred.nl?${recordId ? `id=${recordId}&e=T` : "cf=163"}`;
  const tab = await creditTab(url, true);
  for (let index = 0; index < 50; index++) {
    const state = await chrome.tabs.get(tab.id);
    if (state.status === "complete" && state.url && new URL(state.url).origin === NETSUITE_ORIGIN &&
        new URL(state.url).pathname === new URL(url).pathname) {
      const [execution] = await chrome.scripting.executeScript({
        target: { tabId: tab.id }, world: "MAIN", func: prefillCreditMemo, args: [draft, recordId ?? null],
      });
      return execution?.result ?? { error: "Revisa el formulario abierto en NetSuite." };
    }
    await delay(250);
  }
  throw new Error("NetSuite no abrió el formulario a tiempo.");
}

async function hasNetSuiteSession() {
  const tabs = await chrome.tabs.query({ url: `${NETSUITE_ORIGIN}/*` });
  const tab = tabs.find(({ id, url }) => id != null && url && /^\/app\/(?!login)/i.test(new URL(url).pathname));
  if (!tab) return false;
  const [probe] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: async () => {
      try {
        const response = await fetch("/app/center/card.nl?sc=-29", {
          credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(8000),
        });
        const url = new URL(response.url);
        if (!response.ok || url.origin !== location.origin || url.pathname !== "/app/center/card.nl") return false;
        const html = new DOMParser().parseFromString(await response.text(), "text/html");
        return !html.querySelector('input[type="password"]') &&
          Boolean(html.querySelector('a[href*="/app/"], script[src*="/assets/"]')) &&
          !/session (?:has )?expired|sesi[oó]n (?:ha )?expirad[oa]/i.test(html.title);
      } catch {
        return false;
      }
    },
  });
  return probe?.result === true;
}

// Diagnostic only: no persistence or changes to existing reports.
let evBusy = false;
async function diagnoseEv(request, signal) {
  const started = Date.now();
  const lookup=request.type==="eva-read-discrepant-invoice";
  const url=lookup?null:buildEvUrl(request.report,request.mode,request.from,request.to);
  if (evBusy) throw new Error("Ya hay una descarga EV en curso.");
  evBusy = true;
  try {
    const tabs = await withAbort(signal,()=>chrome.tabs.query({url: `${NETSUITE_ORIGIN}/*`}));
    const tab = tabs.find(t => t.id != null);
    if (!tab) throw new Error("Abre NetSuite e inicia sesión.");
    const id = crypto.randomUUID();
    const cancel = () => { void chrome.scripting.executeScript({target:{tabId:tab.id},args:[id],func:id=>globalThis.evaEvDownloads?.get(id)?.abort()}).catch(()=>{}); };
    signal.throwIfAborted();
    signal.addEventListener("abort",cancel,{once:true});
    try {
      if(lookup){
        const [execution]=await withAbort(signal,()=>chrome.scripting.executeScript({
          target:{tabId:tab.id},func:readInvoiceEvidence,args:[request.invoiceId,id]
        }));
        return execution?.result??{state:"unavailable"};
      }
      const [execution] = await withAbort(signal,()=>chrome.scripting.executeScript({target:{tabId:tab.id},func:readEvCsv,args:[url,id,request.certificationTotal===true&&["inventory","openInvoices","openInvoiceIds"].includes(request.report)]}));
      signal.throwIfAborted();
      if (execution?.result?.error) throw new Error(`NetSuite /app/common/search/searchresults.csv (${request.report}): ${execution.result.error} ${JSON.stringify(execution.result.timings??{})}`);
      if (typeof execution?.result?.text !== "string") throw new Error("No se recibió CSV.");
      let validation;
      try {
        validation = request.report === 'deletedRecords'
          ? {rows:parseDeletedRecords(execution.result.text).length,complete:false}
          : validateEvCsv(request.report, execution.result.text);
      }
      catch (error) { throw new Error(`CSV 1.9.49 (${request.report}): ${error.message}`); }
      return {report:request.report, ...validation, ...(request.type === "eva-stage-ev-csv" ? {csv:execution.result.text} : {}), total:execution.result.total??null, rawSha256:execution.result.rawSha256??null, timings:execution.result.timings??null, bytes:execution.result.bytes, charset:execution.result.charset, durationMs:Date.now()-started};
    } finally {signal.removeEventListener("abort",cancel);}
  } finally {evBusy=false;}
}

const backgroundCommand = installBackground(diagnoseEv, hasNetSuiteSession);
const activeDownloads = new Map();

chrome.runtime.onMessageExternal.addListener((request, sender, respond) => {
  let callingUrl;
  try {
    callingUrl = new URL(sender.url);
  } catch {
    return false;
  }
  if ((sender.frameId ?? 0) !== 0) return false;
  const path = callingUrl.pathname.replace(/\/$/, "");
  if (path === "/business/ev-import" && ["eva-background-status","eva-background-start","eva-background-pause","eva-background-clear","eva-background-history","eva-background-mode"].includes(request?.type)) {
    if (!canControl(callingUrl.origin,path,request.type)) {
      respond({error:"Origen o control no autorizado."}); return false;
    }
    void backgroundCommand(request).then(respond).catch(error => respond({error:error.message}));
    return true;
  }
  if (!allowedOrigins.has(callingUrl.origin)) return false;
  const scopedId = /^[0-9a-f-]{36}$/i.test(request?.requestId ?? "")
    ? `${callingUrl.origin}/${sender.tab?.id}/${request.requestId}` : null;
  if (request?.type === "eva-cancel-download") {
    if (scopedId) activeDownloads.get(scopedId)?.abort();
    respond({ ok: true });
    return false;
  }
  function download(run) {
    const controller = new AbortController();
    if (scopedId) activeDownloads.set(scopedId, controller);
    void run(controller.signal).then(respond).catch((error) => respond({ error: error.message }))
      .finally(() => { if (scopedId) activeDownloads.delete(scopedId); });
    return true;
  }
  if (path === "/business/ev-import" && request?.type === "eva-stage-ev-csv") {
    return download(signal => diagnoseEv(request, signal));
  }
  if (["", "/business"].includes(path) && request?.type === "eva-diagnose-ev-csv") {
    return download(signal => diagnoseEv(request, signal));
  }
  if (["/business", "/employee"].includes(path) &&
      ["eva-credit-history", "eva-credit-history-2869", "eva-credit-draft", "eva-credit-draft-dated", "eva-credit-item"].includes(request?.type)) {
    const operation = ["eva-credit-history", "eva-credit-history-2869"].includes(request.type)
      ? readCreditHistory(request.customer, request.code)
      : request.type === "eva-credit-item" ? lookupCreditItem(request.itemId) : openCreditDraft(request.draft);
    void operation.then(respond).catch((error) => respond({ error: error.message }));
    return true;
  }
  if (["/business", "/employee"].includes(path) && request?.type === "eva-product-sales-2869") {
    return download((signal) => readCreditHistory("", "", { from: request.from, to: request.to }, signal));
  }
  if (["/business", "/employee"].includes(path) && request?.type === "eva-read-receivables-2474") {
    void readGeneralDocuments("1900-01-01", "2099-12-31", undefined, undefined, false).then(respond).catch((error) => respond({ error: error.message }));
    return true;
  }
  if (["", "/business", "/employee"].includes(path) && request?.type === "eva-has-netsuite-tab") {
    void hasNetSuiteSession().then((available) => respond({ available, verifiedSession: true }))
      .catch((error) => respond({ error: error.message }));
    return true;
  }
  if (["/business", "/employee"].includes(path) && request?.type === "eva-read-general-transactions-2474") {
    const credit = request.kind === "credit" ? true : request.kind === "invoice" ? false : undefined;
    const reference = request.reference;
    if (reference && (credit === undefined || !/^(?:INV|CM)[0-9]{1,18}$/.test(reference))) {
      respond({ error: "Número de documento inválido." }); return false;
    }
    const url = buildGeneralTransactionSearch(reference ? "1900-01-01" : request.from,
      reference ? "2099-12-31" : request.to, undefined, reference, credit);
    if (!url) { respond({ error: "Período inválido." }); return false; }
    if (reference) url.searchParams.set("Transaction_NUMBERTEXTtype", "IS");
    return download((signal) => readReceivables(url, signal));
  }
  if (path === "/business" && request?.type === "eva-read-transaction-archive-range") {
    if (!["invoice", "credit"].includes(request.kind)) { respond({ error: "Tipo de documento inválido." }); return false; }
    void readGeneralDocuments(request.from, request.to, undefined, undefined, request.kind === "credit")
      .then(respond).catch((error) => respond({ error: error.message }));
    return true;
  }
  if (path === "/business" && ["eva-read-company-credits", "eva-read-company-credits-range"].includes(request?.type)) {
    const range = request.type === "eva-read-company-credits-range";
    void readGeneralDocuments(range ? request.from : "1900-01-01", range ? request.to : "2099-12-31", undefined, undefined, true)
      .then(respond).catch((error) => respond({ error: error.message }));
    return true;
  }
  if (["/business", "/employee"].includes(path) && request?.type === "eva-read-customer-finances") {
    void readCustomerFinances(request.customerId, request.credit === true).then(respond).catch((error) => respond({ error: error.message }));
    return true;
  }
  if (path === "/business" && request?.type === "eva-read-sales-month") {
    void readSalesMonth(request.from, request.to).then(respond).catch((error) => respond({ error: error.message }));
    return true;
  }
  if (request?.type === "eva-read-credit-details-2870") {
    if (!["/business", "/employee"].includes(path)) return false;
    const url = new URL("/app/common/search/searchresults.nl?scrollid=2870&searchid=2870&refresh=&whence=&size=1000", NETSUITE_ORIGIN);
    return download((signal) => readReceivablesOnce(url, false, true, signal));
  }
  if (request?.type === "eva-read-cad-products") {
    if (!["/business", "/employee"].includes(path)) return false;
    const url = new URL("/app/common/search/searchresults.nl?searchtype=Item&searchid=2868&size=1000", NETSUITE_ORIGIN);
    return download((signal) => readReceivablesOnce(url, true, false, signal));
  }
  if (request?.type === "eva-read-cad-customers") {
    if (!["/business", "/employee"].includes(path)) return false;
    return download((signal) => consultCustomers(signal, scopedId));
  }
  if (!["/employee", "/business"].includes(path) || !["eva-read-cad-invoices-range", "eva-read-applicable"].includes(request?.type)) return false;

  const trace = request.diagnostic === true ? [] : undefined;
  const consultation = request.type === "eva-read-applicable"
    ? readCustomerFinances(request.customerId, false).then(({ invoices }) => ({
        rows: invoices, incomplete: false,
      }))
    : readGeneralDocuments(request.from, request.to, request.customerId, request.documentNumber, request.credit === true, request.locationId).then((first) => {
      if (first.invoices?.length === 0 && typeof request.documentNumber === "string" &&
          /^(INV|CM)\d{1,18}$/.test(request.documentNumber)) {
        return readGeneralDocuments(request.from, request.to, request.customerId, request.documentNumber.replace(/^(INV|CM)/, ""), request.credit === true, request.locationId);
      }
      return first;
    });
  void consultation.then((result) => respond(trace ? { ...result, trace } : result)).catch((error) => {
    respond({ error: error.message, trace });
  });
  return true;
});
