import {supabase} from "./client";
import {decodeItems} from "./credit-purchase";
export {purchaseLabel} from "./credit-purchase";

export async function findCreditItems(companyId:string, customerIds:string[], term:string, codes:string[]=[],signal?:AbortSignal) {
  const query = supabase!.rpc("eva_credit_items",{target_company:companyId,customer_ids:customerIds,term,codes});
  const {data,error} = await (signal ? query.abortSignal(signal) : query);
  if(error || !Array.isArray(data)) throw new Error("Historial no verificado. Intenta de nuevo.");
  return decodeItems(data);
}
