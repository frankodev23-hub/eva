export const NETSUITE_ORIGIN = "https://5616726.app.netsuite.com";
export const SEARCH_PATH = "/app/common/search/searchresults.nl";
// NetSuite CAD: location 31 is the NJ location used by the supplied saved-search URL.
// Pass another valid internal ID explicitly if this tenant adds more locations.
export const DEFAULT_LOCATION_ID = "31";

function formatDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  const [year, month, day] = value.split("-");
  return `${month}/${day}/${year}`;
}

export function buildInvoiceSearch(from, to, customerId, documentNumber, credit = false, locationId = DEFAULT_LOCATION_ID) {
  const start = formatDate(from);
  const finish = to === "" && documentNumber ? "" : formatDate(to);
  if (!start || finish === null || (to && from > to)) return null;
  if (customerId != null && (typeof customerId !== "string" || !/^[1-9]\d{0,17}$/.test(customerId))) return null;
  if (typeof locationId !== "string" || (locationId !== "@ALL@" && !/^[1-9]\d{0,17}$/.test(locationId))) return null;
  if (documentNumber != null && (typeof documentNumber !== "string" || !/^(?:INV|CM)?\d{1,18}$/.test(documentNumber))) return null;
  const url = new URL(SEARCH_PATH, NETSUITE_ORIGIN);
  url.search = new URLSearchParams({
    searchtype: "Transaction",
    searchid: "2866",
    Transaction_TYPE: credit ? "CustCred" : "CustInvc",
    Transaction_EMPLOYEE: "@ALL@",
    Transaction_LOCATION: locationId,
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
    url.searchParams.set("Transaction_NUMBERTEXTtype", "STARTSWITH");
    url.searchParams.set("Transaction_NUMBERTEXT", documentNumber);
  }
  return url;
}

export function isInvoiceSearch(address, expected) {
  if (!address) return false;
  const url = new URL(address);
  return url.origin === NETSUITE_ORIGIN && url.pathname === SEARCH_PATH
    && ["searchid", "Transaction_TYPE", "Transaction_LOCATION", "Transaction_TRANDATEfrom", "Transaction_TRANDATEto", "Transaction_TRANDATEmodi", "Transaction_NAME", "Transaction_NUMBERTEXT", "Transaction_NUMBERTEXTtype"]
      .every((key) => (url.searchParams.get(key) || "") === (expected.searchParams.get(key) || ""));
}

export const GENERAL_TRANSACTION_REPORT = new URL(`${SEARCH_PATH}?searchid=2474&whence=`, NETSUITE_ORIGIN).href;

export function buildGeneralTransactionSearch(from, to, customerId, documentNumber, credit, locationId) {
  const start = formatDate(from);
  const finish = to === "" && documentNumber ? "" : formatDate(to);
  if (!start || finish === null || (to && from > to)) return null;
  if (customerId != null && (typeof customerId !== "string" || !/^[1-9]\d{0,17}$/.test(customerId))) return null;
  if (locationId !== undefined && (typeof locationId !== "string" || (locationId !== "@ALL@" && !/^[1-9]\d{0,17}$/.test(locationId)))) return null;
  if (documentNumber != null && (typeof documentNumber !== "string" || !/^(?:INV|CM)?\d{1,18}$/.test(documentNumber))) return null;

  const url = new URL(GENERAL_TRANSACTION_REPORT);
  const filters = {
    searchtype: "Transaction",
    Transaction_TYPE: credit === undefined ? "@ALL@" : credit ? "CustCred" : "CustInvc",
    Transaction_TRANDATErange: "CUSTOM",
    Transaction_TRANDATEfrom: start,
    Transaction_TRANDATEto: finish,
    Transaction_TRANDATEmodi: "WITHIN",
    Transaction_TRANDATE: "CUSTOM",
    style: "NORMAL", csv: "HTML", dle: "F", size: "50",
  };
  for (const [key, value] of Object.entries(filters)) url.searchParams.set(key, value);
  if (locationId && locationId !== "@ALL@") url.searchParams.set("Transaction_LOCATION", locationId);
  if (documentNumber) {
    url.searchParams.set("Transaction_NUMBERTEXTtype", "STARTSWITH");
    url.searchParams.set("Transaction_NUMBERTEXT", documentNumber);
  }
  url.searchParams.set("scrollid", "2474");
  url.searchParams.set("Transaction_NAME", customerId ?? "");
  url.searchParams.set("Transaction_SALESREP", "");
  url.searchParams.set("CUSTBODY_CAD_TERRITROY_TRANSACTION", "");
  url.searchParams.set("sortcol", "Transaction_DAYSOPEN_raw");
  url.searchParams.set("sortdir", "ASC");
  return url;
}
