// Runs in the rendered NetSuite report. It reads sales without submitting the form.
export function readCreditSales(requestedCustomer = "", reportDocument = document) {
  if (reportDocument.documentElement?.dataset?.evaCreditSubmitting) return { foundHeader: false, incomplete: false, sales: [] };
  const text = (node) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
  const label = (node) => text(node).replace(/\s*:\s*/g, ": ").toUpperCase();
  const required = ["CUSTOMER", "TRANSACTION TYPE", "DATE", "DOCUMENT NUMBER",
    "ITEM: NAME", "ITEM: DESCRIPTION (SALES)", "ITEM: SALES PRICE"];
  const sales = [];
  let foundHeader = false;
  let incomplete = false;
  let pendingGroups = false;
  let expandedGroups = 0;
  const matchesCustomer = (name) => !requestedCustomer ||
    name.localeCompare(requestedCustomer.trim().replace(/\s+/g, " "), undefined, { sensitivity: "base" }) === 0;

  for (const table of reportDocument.querySelectorAll("table")) {
    let columns;
    let customer = "";
    for (const row of table.rows) {
      const cells = Array.from(row.cells);
      const labels = cells.map(label);
      if (required.every((name) => labels.includes(name))) {
        columns = required.map((name) => labels.indexOf(name));
        foundHeader = true;
        customer = "";
        continue;
      }
      if (!columns) continue;
      const [group, type, date, reference, item, description, price] = columns.map((index) => cells[index]);
      const groupName = text(group);
      if (groupName && group?.getAttribute("data-with-collapser") === "true") {
        customer = groupName;
        const toggle = group.querySelector?.("img.rptcollapser");
        if (matchesCustomer(customer) && /(?:^|\/)plus\.svg(?:[?#]|$)/i.test(toggle?.getAttribute("src") ?? "")) {
          pendingGroups = true;
          if (expandedGroups < 8 && !toggle.dataset.evaCreditExpanded) {
            toggle.dataset.evaCreditExpanded = "true";
            expandedGroups++;
            toggle.click();
          }
        }
        continue;
      }
      if (/^total(?:\s|$)/i.test(groupName)) customer = "";
      if (customer && !matchesCustomer(customer)) continue;
      if (text(type).toLowerCase() !== "invoice") continue;

      const code = text(item);
      const invoice = text(reference);
      const salesPrice = price?.getAttribute("rawvalue")?.trim();
      if (!customer || !code || !invoice || !salesPrice || !/^\d+(?:\.\d{1,2})?$/.test(salesPrice)) {
        incomplete = true;
        continue;
      }
      sales.push({ customer, code, invoice, date: text(date), description: text(description), salesPrice });
    }
  }
  const reportArea = reportDocument.querySelector?.("#rptdataarea");
  const reportText = text(reportArea);
  const emptyReport = !sales.length && (
    /^(?:no results found|no data available)[.!]?$/i.test(reportText) ||
    /\bno data available[.!]?\s+there is no data available for the date\s*\/\s*period range selected\b/i.test(reportText)
  );
  return { foundHeader, pendingGroups, emptyReport, incomplete, sales };
}
