type RouteDocument = { key: string; kind: "INVOICE" | "CREDIT" | "COBRO"; invoiceId?: string; document: string; customer: string };
type RouteSheet = { id: string; date: string; name: string; rows: RouteDocument[] };

function sameDocument(a: RouteDocument, b: RouteDocument) {
  if (a.key === b.key) return true;
  if ((a.kind === "CREDIT") !== (b.kind === "CREDIT")) return false;
  if (a.invoiceId && b.invoiceId) return a.invoiceId === b.invoiceId;
  if (a.document !== b.document) return false;
  const customerKey = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return a.kind !== "CREDIT" || customerKey(a.customer) === customerKey(b.customer);
}

export function appendRouteDocument<T extends RouteDocument>(rows: T[], document: T): T[] {
  return rows.some((row) => sameDocument(row, document)) ? rows : [...rows, document];
}

export function routeDocumentPlacement(sheets: RouteSheet[], active: Pick<RouteSheet, "id" | "date">, document: RouteDocument) {
  const containing = sheets.filter((sheet) => sheet.rows.some((row) => sameDocument(row, document)));
  const current = containing.some((sheet) => sheet.id === active.id && sheet.date === active.date);
  return { status: current ? "current" : containing.length ? "elsewhere" : "available", sheets: containing } as const;
}
