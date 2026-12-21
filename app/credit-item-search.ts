import {supabase} from "./client";
import type {CreditProduct} from "./credit-product-csv";

type Purchase = {invoice:string; customer_id:string; unit_price:number|null; sale_date:string|null; description:string|null};
export type CreditItem = CreditProduct & {verified?:boolean;purchase?:Purchase|null;sales?:Purchase[]|null};

export async function findCreditItems(companyId:string, customerIds:string[], term:string, codes:string[]=[],signal?:AbortSignal) {
  const query = supabase!.rpc("eva_credit_items",{target_company:companyId,customer_ids:customerIds,term,codes});
  const {data,error} = await (signal ? query.abortSignal(signal) : query);
  if(error || !Array.isArray(data)) throw new Error("Historial no verificado. Intenta de nuevo.");
  return data.map((row:{item:CreditItem})=>({...row.item,base_price:row.item.base_price==null?null:String(row.item.base_price)}));
}

export function purchaseLabel(product:CreditItem) {
  const sale = product.purchase;
  if(sale) return ["COMPRADO",sale.invoice,sale.sale_date,sale.unit_price==null?null:"$"+sale.unit_price.toFixed(2)].filter(Boolean).join(" · ");
  if(!product.verified) return "Historial no verificado";
  return "Producto no encontrado en el historial del cliente · "+(product.base_price==null?"Precio base pendiente":"Precio base $"+product.base_price);
}
