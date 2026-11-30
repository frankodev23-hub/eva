export const NETSUITE_ORIGIN = "https://5616726.app.netsuite.com";
export const SEARCH_PATH = "/app/common/search/searchresults.nl";

function formatDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  const [year, month, day] = value.split("-");
  return `${month}/${day}/${year}`;
}

export function buildInvoiceSearch(from, to, customerId, documentNumber) {
  const start = formatDate(from);
  const finish = formatDate(to);
  if (!start || !finish || from > to) return null;
  if (customerId != null && (typeof customerId !== "string" || !/^[1-9]\d{0,17}$/.test(customerId))) return null;
  if (documentNumber != null && (typeof documentNumber !== "string" || !/^(?:INV)?\d{1,18}$/.test(documentNumber))) return null;
  const url = new URL(SEARCH_PATH, NETSUITE_ORIGIN);
  url.search = new URLSearchParams({
    searchtype: "Transaction",
    searchid: "2866",
    Transaction_TYPE: "CustInvc",
    Transaction_EMPLOYEE: "@ALL@",
    Transaction_LOCATION: "@ALL@",
    Transaction_TRANDATErange: "CUSTOM",
    Transaction_TRANDATEfrom: start,
    Transaction_TRANDATEto: finish,
    Transaction_TRANDATEmodi: "WITHIN",
    Transaction_TRANDATE: "CUSTOM",
    style: "NORMAL",
    sortcol: "Transaction_TRANDATE_raw",
    sortdir: "DESC",
    csv: "HTML",
    dle: "F",
    size: "50",
  }).toString();
  if (customerId) url.searchParams.set("Transaction_NAME", customerId);
  if (documentNumber) {
    url.searchParams.set("Transaction_TRANIDmodi", "IS");
    url.searchParams.set("Transaction_TRANID", documentNumber);
  }
  return url;
}

export function isInvoiceSearch(address, expected) {
  if (!address) return false;
  const url = new URL(address);
  return url.origin === NETSUITE_ORIGIN && url.pathname === SEARCH_PATH
    && ["searchid", "Transaction_TRANDATEfrom", "Transaction_TRANDATEto", "Transaction_TRANDATEmodi", "Transaction_NAME", "Transaction_TRANID", "Transaction_TRANIDmodi"]
      .every((key) => url.searchParams.get(key) === expected.searchParams.get(key));
}
