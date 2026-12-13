import { createSign, randomInt } from "node:crypto";
import { exportDocumentNumber, missingRouteFields, sheetDateSerial } from "../../../route-export";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

const tokenUrl = "https://oauth2.googleapis.com/token";
const template = "Nuevo";
const documentId = process.env.EVA_GOOGLE_SPREADSHEET_ID || "1OcGLK-jWRGUmacd2dJgIKbjTRBCB4Zn21WO15vz54PI";
const fields = ["date", "route", "driver", "vehicle", "sellers", "mileage", "fuel", "extras"] as const;
const defaultCells = {
  date: "F4", route: "F5", driver: "F6", vehicle: "H2", sellers: "M3",
  mileage: "F2", fuel: "D1", extras: "D2", firstRow: "A11", lastRow: "A34",
};
const informational = (message: string, status: number) => Response.json({ message }, { status });
type Cell = string | number | null;

function isCentAmount(amount: unknown): amount is number {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return false;
  const cents = Math.round(amount * 100);
  return Math.abs(amount) <= 999999999.99 && Number.isSafeInteger(cents) && cents / 100 === amount;
}

function cell(value: Cell) {
  if (value === null) return {};
  return { userEnteredValue: typeof value === "number" ? { numberValue: value } : { stringValue: value } };
}

function location(address: string) {
  const match = /^([A-Z]+)([1-9]\d*)$/.exec(address);
  if (!match) throw new Error("Dirección inválida");
  const column = [...match[1]].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0);
  return { rowIndex: Number(match[2]) - 1, columnIndex: column - 1 };
}

async function googleAccess(email: string, key: string) {
  const b64 = (data: object) => Buffer.from(JSON.stringify(data)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const assertion = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: email, aud: tokenUrl,
    scope: "https://www.googleapis.com/auth/spreadsheets", iat: now, exp: now + 3300 })}`;
  const signature = createSign("RSA-SHA256").update(assertion).sign(key.replace(/\\n/g, "\n"), "base64url");
  const result = await fetch(tokenUrl, {
    method: "POST", body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${assertion}.${signature}`,
    }), signal: AbortSignal.timeout(9000),
  });
  if (!result.ok) throw new Error("Google no aceptó la cuenta de servicio.");
  return (await result.json()).access_token as string;
}

export async function POST(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return informational("Inicia sesión.", 401);
  const config = process.env.EVA_GOOGLE_TEMPLATE_CELLS;
  const email = process.env.EVA_GOOGLE_SERVICE_EMAIL;
  const key = process.env.EVA_GOOGLE_PRIVATE_KEY;
  const company = process.env.EVA_GOOGLE_COMPANY_ID;
  if (!email || !key || !company) return informational("Falta configurar la cuenta de servicio o la empresa.", 503);

  let payload;
  try { payload = await request.json(); } catch { return informational("Hoja inválida.", 400); }
  const { company_id, rows, header, title: rawTitle } = payload || {};
  if (company_id !== company) return informational("Google Sheets está habilitado para otra empresa.", 403);
  if (!header || !Array.isArray(rows) || !rows.length || rows.length > 2000 ||
      !fields.every((field) => typeof header[field] === "string" && header[field].length <= 3000) ||
      !rows.every((row) => row && ["INVOICE", "CREDIT", "COBRO"].includes(row.kind) &&
        typeof row.invoice_id === "string" && /^[1-9]\d{0,17}$/.test(row.invoice_id) &&
        isCentAmount(row.amount) &&
        (row.received === null || (isCentAmount(row.received) && row.received >= 0)) &&
        ["customer", "document", "payment", "check", "comments"].every((field) =>
          typeof row[field] === "string" && row[field].length <= 300))) {
    return informational("Revisa los datos de la hoja de ruta.", 400);
  }

  const missing = missingRouteFields(header);
  if (missing.length) return informational(`Completa los campos obligatorios: ${missing.join(", ")}.`, 400);

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
  const auth = await db.auth.getUser(authorization.slice(7));
  if (auth.error || !auth.data.user) return informational("Inicia sesión de nuevo.", 401);
  const { data: allowed } = await db.rpc("can_export_route_to_google", { target_company: company });
  if (allowed !== true) return informational("Se requiere permiso de facturación o administración.", 403);
  const validation = await db.rpc("eva_validate_route_export", {
    target_company: company,
    requested_rows: rows.map(({invoice_id,kind,customer,document,amount}) => ({
      invoice_id, kind, customer, document, amount_cents: Math.round(amount * 100),
    })),
  });
  if (validation.error) return informational("No se pudo comprobar la hoja contra los documentos vigentes.", 502);
  if (validation.data !== true) return informational("Hay documentos fuera de alcance, repetidos o con saldo distinto. Actualiza la hoja.", 409);

  try {
    const mapping: typeof defaultCells = config ? { ...defaultCells, ...JSON.parse(config) } : defaultCells;
    const first = location(mapping.firstRow);
    const last = location(mapping.lastRow);
    const slots = last.rowIndex - first.rowIndex + 1;
    if (first.columnIndex !== 0 || last.columnIndex !== 0 || slots < 1 || slots > 2000) {
      return informational("Configura firstRow y lastRow con la primera y última celda de detalle en la columna A.", 503);
    }
    if (rows.length > slots) return informational(`La plantilla admite ${slots} filas de detalle.`, 400);
    const headers = fields.map((field) => ({
      position: location(mapping[field]),
      value: field === "route" ? `${header.route} · ${header.territory}` : header[field] as string,
    }));
    if (headers.some(({ position }) => position.rowIndex >= first.rowIndex && position.rowIndex <= last.rowIndex && position.columnIndex < 13)) {
      return informational("Hay celdas de encabezado dentro del detalle de la plantilla.", 503);
    }
    const token = await googleAccess(email, key);
    const endpoint = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(documentId)}`;
    const options = { headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(10000) };
    const metadata = await fetch(`${endpoint}?fields=sheets(properties(sheetId,title,gridProperties))`, options);
    if (!metadata.ok) return informational("La cuenta de servicio no pudo leer el archivo de Google Sheets.", 502);
    const workbook = await metadata.json() as { sheets: { properties: { sheetId: number; title: string; gridProperties: { rowCount: number; columnCount: number } } }[] };
    const source = workbook.sheets.find(({ properties }) => properties.title === template)?.properties;
    if (!source) return informational("La pestaña Nuevo no está disponible.", 502);
    if (last.rowIndex >= source.gridProperties.rowCount || source.gridProperties.columnCount < 13) {
      return informational("El rango de detalle está fuera de la plantilla Nuevo.", 503);
    }
    const sheetId = randomInt(1, 2147483647);
    const title = typeof rawTitle === "string" ? rawTitle.trim() : "";
    const dateSerial = sheetDateSerial(header.date);
    if (!title || title.length > 100 || /[\\/?*\[\]:]/.test(title)) {
      return informational("Escribe un nombre válido para la pestaña.", 400);
    }
    if (dateSerial === null) return informational("Selecciona una fecha válida.", 400);
    if (workbook.sheets.some(({ properties }) => properties.title.toLowerCase() === title.toLowerCase())) {
      return informational("Ya existe una pestaña con ese nombre. Elige otro en la vista previa.", 409);
    }
    const update = (position: ReturnType<typeof location>, values: Cell[][]) => ({
      updateCells: { start: { sheetId, ...position }, fields: "userEnteredValue",
        rows: values.map((row) => ({ values: row.map(cell) })) },
    });
    const dataRows = Array.from({ length: slots }, (_, index): Cell[] => {
      const row = rows[index];
      if (!row) return Array<Cell>(8).fill(null);
      const invoice = row.kind === "INVOICE";
      return [row.customer, row.kind, exportDocumentNumber(row.document), invoice ? row.amount : null,
        invoice ? null : row.amount, row.payment || null, row.check || null, row.received];
    });
    const result = await fetch(`${endpoint}:batchUpdate`, {
      ...options, method: "POST", body: JSON.stringify({ requests: [
        { duplicateSheet: { sourceSheetId: source.sheetId, newSheetId: sheetId, newSheetName: title } },
        { updateDimensionProperties: {
          range: { sheetId, dimension: "COLUMNS", startIndex: 8, endIndex: 12 },
          properties: { hiddenByUser: true }, fields: "hiddenByUser",
        } },
        ...headers.map(({ position, value }, index) => {
          const field = fields[index];
          if (field === "date") return {
            updateCells: { start: { sheetId, ...position }, fields: "userEnteredValue,userEnteredFormat.numberFormat",
              rows: [{ values: [{ userEnteredValue: { numberValue: dateSerial },
                userEnteredFormat: { numberFormat: { type: "DATE", pattern: "mm/dd/yyyy" } } }] }] },
          };
          const labeled = field === "fuel" && mapping.fuel === "D1" ? "$$ GASOLINA:" :
            field === "extras" && mapping.extras === "D2" ? "$$ EXTRAS:" : "";
          return update(position, [[labeled ? [labeled, value].filter(Boolean).join(" ") : value || null]]);
        }),
        update(first, dataRows),
        ...rows.flatMap((row, index) => row.comments ? [{
          updateCells: { start: { sheetId, rowIndex: first.rowIndex + index, columnIndex: 12 },
            fields: "note", rows: [{ values: [{ note: row.comments }] }] },
        }] : []),
      ] }),
    });
    if (!result.ok) return informational("Google rechazó la copia. Verifica el permiso de edición, el rango y las celdas combinadas de Nuevo.", 502);
    return Response.json({ title, url: `https://docs.google.com/spreadsheets/d/${documentId}/edit#gid=${sheetId}` });
  } catch {
    return informational("No se pudo publicar la ruta. Revisa la configuración de Google Sheets en Netlify.", 502);
  }
}
