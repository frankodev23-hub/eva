// Executed inside an authenticated NetSuite tab.
export async function readCustomers() {
  const origin = "https://5616726.app.netsuite.com";
  if (location.origin !== origin) return { error: "La pestaña no pertenece a NetSuite CAD." };
  const report = new URL("/app/common/search/searchresults.nl?searchid=2865&whence=", origin);
  const options = { credentials: "same-origin", redirect: "error", cache: "no-store" };
  const get = async (url) => {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error(`NetSuite rechazó el reporte 2865 (HTTP ${response.status}).`);
    const source = (await response.text()).replace(/^\uFEFF/, "");
    if (source.length > 20000000) throw new Error("El reporte 2865 supera el tamaño permitido.");
    return source;
  };
  const csv = new URL(report);
  csv.searchParams.set("csv", "CSV");
  try {
    const source = await get(csv);
    if (!source.trimStart().startsWith("<")) return parseCsv(source);
    const first = new DOMParser().parseFromString(source, "text/html");
    return await readHtml(first);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo leer el reporte 2865." };
  }

  async function readHtml(first) {
    const page = await get(report);
    if (!page.trimStart().startsWith("<")) return parseCsv(page);
    const doc = new DOMParser().parseFromString(page, "text/html");
    if ([first, doc].some((item) => item.querySelector('input[type="password"]'))) {
      return { error: "NetSuite pidió iniciar sesión. Abre el reporte 2865 en el mismo perfil y vuelve a intentar." };
    }
    for (const link of doc.querySelectorAll("a[href]")) {
      const url = URL.parse(link.getAttribute("href"), report);
      if (url?.origin !== origin || url.pathname !== report.pathname ||
          url.searchParams.get("searchid") !== "2865" || url.searchParams.get("csv")?.toUpperCase() !== "CSV" ||
          url.searchParams.has("action")) continue;
      const source = await get(url);
      if (!source.trimStart().startsWith("<")) return parseCsv(source);
      break;
    }

    const records = [];
    const visited = new Set([report.href]);
    let current = doc;
    let address = report;
    let expected;
    for (let pageNumber = 0; pageNumber < 200; pageNumber++) {
      const total = (current.body?.textContent || "").match(/\b(?:total(?:\s+(?:results|records|registros|resultados))?\s*:\s*|\d[\d,]*\s*[-–]\s*\d[\d,]*\s+(?:of|de)\s+)([\d,]+)/i);
      const count = total && Number(total[1].replaceAll(",", ""));
      const rows = readTable(current);
      if (!rows) break;
      if (!count || count > 10000 || (expected !== undefined && count !== expected)) break;
      expected = count;
      if (records.length && JSON.stringify(records[0]) !== JSON.stringify(rows[0])) break;
      records.push(...(records.length ? rows.slice(1) : rows));
      if (records.length - 1 === expected) return validate(records);
      if (records.length - 1 > expected) break;
      const next = Array.from(current.querySelectorAll("a[href]")).find((link) =>
        link.getAttribute("rel")?.split(/\s+/).includes("next") ||
        /^(next|next page|siguiente|página siguiente)$/i.test(
          (link.getAttribute("aria-label") || link.getAttribute("title") || link.textContent || "").trim()));
      const href = next && URL.parse(next.getAttribute("href"), address);
      if (!href || href.origin !== origin || href.pathname !== report.pathname ||
          href.searchParams.get("searchid") !== "2865" || href.searchParams.has("action") ||
          visited.has(href.href)) break;
      visited.add(href.href);
      address = href;
      current = new DOMParser().parseFromString(await get(address), "text/html");
    }
    return { error: "No se pudo verificar el listado completo del reporte 2865. Comprueba si Exportar CSV descarga todos los clientes o envía una captura del total y los controles de paginación." };
  }

  function readTable(doc) {
    for (const table of doc.querySelectorAll("table")) {
      const rows = Array.from(table.rows);
      for (const [index, row] of rows.slice(0, 12).entries()) {
        const cells = Array.from(row.cells);
        if (cells.some((cell) => cell.querySelector("table"))) continue;
        const headers = cells.map((cell) => cell.textContent.trim());
        if (!headers.some((name) => /^(internal id|id interno)$/i.test(name))) continue;
        const columns = headers.flatMap((name, column) => !name || /^(edit|view|editar|ver|edit \| view)$/i.test(name) ? [] : [column]);
        const details = rows.slice(index + 1).filter((item) => item.cells.length === cells.length);
        if (!details.length) continue;
        return [
          columns.map((column) => headers[column]),
          ...details.map((item) => columns.map((column) => item.cells[column].textContent.trim())),
        ];
      }
    }
    return null;
  }

  function parseCsv(source) {
    const records = [];
    let row = [];
    let value = "";
    let quoted = false;
    let closed = false;
    for (let index = 0; index <= source.length; index++) {
      const char = source[index] ?? "\n";
      if (quoted) {
        if (char === '"' && source[index + 1] === '"') { value += '"'; index++; }
        else if (char === '"') { quoted = false; closed = true; }
        else value += char;
      } else if (char === "," || char === "\n" || char === "\r") {
        row.push(value.trim());
        value = "";
        closed = false;
        if (char !== ",") {
          if (row.some(Boolean)) records.push(row);
          row = [];
          if (char === "\r" && source[index + 1] === "\n") index++;
        }
      } else if (char === '"' && !value && !closed) {
        quoted = true;
      } else if (char === '"' || closed) {
        return { error: "El CSV de NetSuite tiene un formato inválido." };
      } else {
        value += char;
      }
    }
    if (quoted) return { error: "El CSV de NetSuite tiene comillas sin cerrar." };
    return validate(records);
  }

  function validate(records) {
    if (records.length < 2 || records.length > 10001) {
      return { error: "El reporte 2865 está vacío, es inválido o supera los 10 000 clientes." };
    }
    const aliases = new Map([
      ["internal id", "Internal ID"], ["id interno", "Internal ID"], ["name", "Name"],
      ["company name", "Company Name"], ["phone", "Phone"], ["terms", "Terms"],
      ["cat territory", "CAD Territory"], ["cad territory", "CAD Territory"],
      ["customer location", "Customer Location"], ["sales rep", "Sales Rep"], ["billing city", "Billing City"],
    ]);
    const headers = records.shift().map((name) => aliases.get(name.toLowerCase()) || name);
    const idColumn = headers.indexOf("Internal ID");
    if (idColumn < 0 || !headers.includes("Name") && !headers.includes("Company Name") ||
        headers.length > 100 || headers.some((name) => !name) || new Set(headers.map((name) => name.toLowerCase())).size !== headers.length) {
      return { error: "El reporte debe incluir un Internal ID, un nombre y encabezados únicos." };
    }
    const ids = new Set();
    const customers = [];
    for (const values of records) {
      const internal_id = values[idColumn];
      if (headers.length !== values.length || !/^[1-9]\d{0,17}$/.test(internal_id || "") || ids.has(internal_id)) {
        return { error: "El reporte contiene filas incompletas o Internal ID inválidos o duplicados." };
      }
      ids.add(internal_id);
      customers.push({ internal_id, fields: Object.fromEntries(headers.flatMap((name, index) =>
        index === idColumn ? [] : [[name, values[index]]])) });
    }
    return { customers };
  }
}
