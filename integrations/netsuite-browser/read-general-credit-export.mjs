// Runs in the dedicated authenticated report tab. Never return request credentials to EVA.
export async function readGeneralCreditExport(format = "csv") {
  const current = new URL(location.href);
  if (current.origin !== "https://5616726.app.netsuite.com" ||
      current.pathname !== "/app/reporting/reportrunner.nl" ||
      current.searchParams.get("cr") !== "934") return { error: "NetSuite no abrió el reporte 934." };
  if (!document.querySelector(format === "csv" ? "#csvbutton" : "#xlsbutton") || typeof window.NLReportWidgets_doExport !== "function") return { pending: true };

  const submit = HTMLFormElement.prototype.submit;
  const open = window.open;
  let request;
  const capture = (url, method, fields, encoding) => {
    const destination = new URL(url, current);
    if (destination.origin !== current.origin || !destination.pathname.startsWith("/app/reporting/") ||
        !["GET", "POST"].includes(method)) throw new Error("La exportación 934 devolvió una ruta inesperada.");
    request = { destination, method, fields, encoding };
  };
  try {
    HTMLFormElement.prototype.submit = function () {
      capture(this.action, this.method.toUpperCase(), new FormData(this), this.enctype);
    };
    window.open = function (url) {
      if (url && url !== "about:blank") capture(url, "GET");
      // Some NetSuite versions open a target window before submitting a form.
      return { focus() {}, close() {}, closed: false };
    };
    window.NLReportWidgets_doExport(format);
  } catch (error) {
    return { error: error.message || "No se pudo iniciar la exportación del reporte 934." };
  } finally {
    HTMLFormElement.prototype.submit = submit;
    window.open = open;
  }
  if (!request) return { error: "NetSuite no presentó una solicitud de exportación CSV compatible para el reporte 934." };
  const { destination, method, fields, encoding } = request;
  const parameters = fields ? new URLSearchParams(fields) : undefined;
  if (method === "GET" && parameters) destination.search = parameters.toString();
  const headers = {};
  let body;
  if (method === "POST" && fields) {
    if (encoding === "multipart/form-data") body = fields;
    else if (encoding === "text/plain") {
      headers["Content-Type"] = "text/plain;charset=UTF-8";
      body = [...fields].map(([name, value]) => `${name}=${value}`).join("\r\n");
    } else body = parameters;
  }
  try {
    const response = await fetch(destination, {
      method, body, headers,
      credentials: "same-origin", redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) return { error: `NetSuite rechazó ${format.toUpperCase()} del 934 (HTTP ${response.status}).`, status: response.status };
    const limit = (format === "xls" ? 10 : 20) * 1024 * 1024;
    if (Number(response.headers.get("content-length")) > limit) return { error: "El CSV del 934 supera los 20 MB." };
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > limit) return { error: "La exportación del 934 supera el tamaño permitido." };
    if (format === "xls" && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
      let binary = "";
      for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
      return { workbook: btoa(binary) };
    }
    const csv = new TextDecoder().decode(bytes);
    if (!/document number/i.test(csv.slice(0, 16000)) || !/unit price/i.test(csv.slice(0, 16000)) ||
        /^\s*<(?:!doctype|html|table)/i.test(csv)) {
      return { error: "El reporte 934 no devolvió un CSV de detalle ni un Excel XLSX compatible." };
    }
    return { csv };
  } catch {
    return { error: "No se pudo descargar el reporte 934. Revisa la sesión y el permiso de exportación." };
  }
}
