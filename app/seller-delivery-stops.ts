type RouteDocument = { number:string; type:string };
type SellerDelivery = { document:string; related_documents?:RouteDocument[] | null };

export function groupSellerStops<Row extends SellerDelivery>(rows:readonly Row[]):Row[][] {
  const stops = new Map<string,Row[]>();
  for (const row of rows) {
    const invoices = row.related_documents?.filter((doc) => doc.type==="INVOICE").map((doc) => doc.number) ?? [];
    const key = JSON.stringify([...new Set([...invoices,row.document])].sort());
    const siblings = stops.get(key);
    if (siblings) siblings.push(row);
    else stops.set(key,[row]);
  }
  return [...stops.values()];
}
