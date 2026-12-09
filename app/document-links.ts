const origin = "https://5616726.app.netsuite.com";

export function transactionLink(number: string, id?: string) {
  if (/^PYMT\d+$/i.test(number) && id && /^[1-9]\d{0,17}$/.test(id)) return `${origin}/app/accounting/transactions/custpymt.nl?id=${id}`;
  const credit = /^CM\d{1,18}$/i.test(number);
  if (!credit && !/^INV\d{1,18}$/i.test(number)) return undefined;
  const kind = credit ? "CustCred" : "CustInvc";
  if (id && /^[1-9]\d{0,17}$/.test(id)) {
    return `${origin}/app/accounting/transactions/${kind.toLowerCase()}.nl?id=${id}`;
  }
  const query = new URLSearchParams({ searchtype: "Transaction", searchid: "2474", whence: "", Transaction_TYPE: kind,
    Transaction_LOCATION: "@ALL@", Transaction_EMPLOYEE: "@ALL@", Transaction_NUMBERTEXTtype: "IS",
    Transaction_NUMBERTEXT: number, Transaction_TRANDATErange: "ALL", Transaction_TRANDATE: "ALL",
    Transaction_TRANDATEmodi: "WITHIN", csv: "HTML" });
  return `${origin}/app/common/search/searchresults.nl?${query}`;
}
