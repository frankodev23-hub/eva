// Runs inside the authenticated NetSuite tab. The CSRF value stays in that tab.
export async function readCustomerWorkbook(requestId) {
  const origin = "https://5616726.app.netsuite.com";
  const path = "/app/common/search/searchresults";
  if (location.origin !== origin) return { error: "Abre una pestaña de NetSuite CAD." };
  const report = new URL(`${path}.nl?searchid=2865&whence=`, origin);
  const controller = new AbortController();
  const downloads = globalThis.evaCustomerDownloads ??= new Map();
  if (requestId) downloads.set(requestId, controller);
  const read = (url) => fetch(url, {
    credentials: "same-origin", redirect: "error", cache: "no-store",
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]),
  });
  const validToken = (value) => typeof value === "string" && /^[A-Za-z0-9_+/=-]{16,2048}$/.test(value);
  function tokenFrom(doc) {
    for (const input of doc.querySelectorAll('input[name="_csrf"]')) {
      if (validToken(input.value)) return input.value;
    }
    for (const link of doc.querySelectorAll("a[href]")) {
      const url = URL.parse(link.getAttribute("href"), report);
      if (url?.origin !== origin || ![`${path}.nl`, `${path}.xls`].includes(url.pathname)
          || url.searchParams.get("searchid") !== "2865") continue;
      const token = url.searchParams.get("_csrf");
      if (validToken(token)) return token;
    }
    for (const script of doc.querySelectorAll("script:not([src])")) {
      const match = script.textContent?.match(/(?:[?&]|&amp;)_csrf=([A-Za-z0-9_+/%=-]{16,2048})/);
      if (match) {
        try {
          const token = decodeURIComponent(match[1]);
          if (validToken(token)) return token;
        } catch { /* Ignore malformed URL encoding. */ }
      }
    }
  }
  try {
    const page = await read(report);
    if (!page.ok) return { error: `NetSuite rechazó el reporte 2865 (HTTP ${page.status}).` };
    const doc = new DOMParser().parseFromString(await page.text(), "text/html");
    const current = new URL(location.href);
    const token = tokenFrom(doc) || (current.pathname === report.pathname &&
      current.searchParams.get("searchid") === "2865" ? tokenFrom(document) : undefined);
    if (!token) return { error: "NetSuite no mostró un token de exportación. Abre el reporte 2865 en este mismo perfil y vuelve a intentar." };

    const exportUrl = new URL(`${path}.xls`, origin);
    exportUrl.search = new URLSearchParams({
      searchtype: "Customer", Customer_SALESREP: "@ALL@", Customer_STAGE: "@ALL@",
      CUSTENTITY_CAD_TERRITORY: "@ALL@", style: "NORMAL", report: "", grid: "",
      searchid: "2865", dle: "F", sortcol: "Entity_ENTITYID_raw", sortdir: "ASC",
      csv: "Export", OfficeXML: "T", pdf: "", size: "50", _csrf: token,
      twbx: "F", segment: "", nextDownloadLink: "",
    }).toString();
    const response = await read(exportUrl);
    if (!response.ok) return { error: `NetSuite rechazó la exportación Excel (HTTP ${response.status}).` };
    const limit = 10 * 1024 * 1024;
    if (Number(response.headers.get("content-length")) > limit) return { error: "El Excel supera los 10 MB permitidos." };
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > limit) return { error: "El Excel supera los 10 MB permitidos." };
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
      return { error: "NetSuite no devolvió un archivo XLSX. Comprueba que el botón verde siga descargando el Excel con tu rol." };
    }
    let binary = "";
    for (let index = 0; index < bytes.length; index += 16384) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 16384));
    }
    return { workbook: btoa(binary) };
  } catch {
    return { error: "No se pudo descargar el Excel del reporte 2865. Verifica la sesión de NetSuite y vuelve a intentar." };
  } finally {
    if (requestId) downloads.delete(requestId);
  }
}
