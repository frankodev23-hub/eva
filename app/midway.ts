export type MidwayProduct = {
  upc:string; code:string; description:string; price:number|null; category:"Mix"|"GNA"; fixed_report_price:boolean;
};
export type MidwayStatus = {
  upc:string; price:number|null; candidates:number; item_id:string|null; ns_code:string|null; inactive:string|null;
  records?:number; qty?:number|null; pending?:number; missing?:number; differences?:number; pieces?:number|null;
};
export const barcode = (value?:string|null) => value?.trim().replace(/^0+(?=\d)/,"") ?? "";

export function midwayProduct(products:MidwayProduct[],code:string,upc?:string|null) {
  const key = barcode(upc);
  const found = products.filter(p => (key && barcode(p.upc)===key) || (code && p.code===code));
  if (found.length>1) return null;
  return found[0];
}

export function fixedPrice(item?:MidwayProduct|null) {
  return item?.fixed_report_price && item.price != null && Number.isFinite(item.price) && item.price>0 ? item.price : null;
}

export function productState(item:MidwayProduct, status?:MidwayStatus) {
  if (fixedPrice(item)==null) return "Sin precio fijo";
  if (!status) return "Sin verificar";
  if (!status.item_id) return status.candidates ? "Revisar identificadores" : "Sin coincidencia";
  return status.inactive==="Yes" ? "Inactivo en NetSuite" : status.inactive==="No" ? "Activo" : "Estado pendiente";
}

export function reconcile(item:MidwayProduct,status?:MidwayStatus) {
  if (!status) return "Sin verificar";
  const flags = [];
  if (!status.item_id) flags.push("Coincidencia pendiente");
  if (fixedPrice(item)==null) flags.push("Sin precio fijo");
  if (status.missing) flags.push("Información incompleta");
  if (status.differences) flags.push("Diferencia de cantidades");
  if (status.pending) flags.push("Cantidad sin verificar");
  if (!status.records) flags.push("Sin registros EVA");
  return flags.join(" · ") || "Coincide";
}

export const catalogHeaders = ["UPC","Código interno","Producto","Precio fijo","Clasificación","Estado"];
export function catalogCells(item:MidwayProduct,status?:MidwayStatus) {
  return [item.upc,item.code,item.description,fixedPrice(item),item.category,productState(item,status)];
}
