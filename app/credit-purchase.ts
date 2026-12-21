import type {CreditProduct} from "./credit-product-csv";

type Purchase = {invoice:string; customer_id:string; unit_price:number|null; sale_date:string|null; description:string|null};
export type CreditItem = CreditProduct & {verified?:boolean;purchase?:Purchase|null;sales?:Purchase[]|null};

export function decodeItems(data:(CreditItem | {item:CreditItem})[]) {
  // Demo dispatch serializes single-column JSON results directly.
  return data.map((row:CreditItem | {item:CreditItem})=>{
    const item = "item" in row ? row.item : row;
    if (!item?.code) throw new Error("Respuesta de catálogo incompleta.");
    return {...item,base_price:item.base_price==null?null:String(item.base_price)};
  });
}

export function purchaseLabel(product:CreditItem) {
  const sale = product.purchase;
  if(sale) return ["COMPRADO",sale.invoice,sale.sale_date,sale.unit_price==null?null:"$"+sale.unit_price.toFixed(2)].filter(Boolean).join(" · ");
  if(!product.verified) return "Historial no verificado";
  return "Producto no encontrado en el historial del cliente · "+(product.base_price==null?"Precio base pendiente":"Precio base $"+product.base_price);
}
