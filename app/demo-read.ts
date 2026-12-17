// Demo tickets are not Supabase access tokens. They are only valid for the read gateway.
const base=process.env.NEXT_PUBLIC_SUPABASE_URL;
const key=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const storage="eva.read.ticket";
const ticket=typeof window==="undefined"?null:sessionStorage.getItem(storage);
export const demoMode=Boolean(ticket);
export const demoWarning="Esta es una cuenta Demo. No puedes registrar ni modificar información";
export function denyDemo(){
  window.dispatchEvent(new Event("eva-demo-denied"));
  return new Error(demoWarning);
}
export function demoAddress(mail:string){
  return /^(admin|ventas|cobranzas|vendedor|conductor|facturacion)_demo@cadimportinc\.com$/i.test(mail);
}
async function rpc(name:string,body:object,signal?:AbortSignal|null){
  const response=await fetch(base+"/rest/v1/rpc/"+name,{method:"POST",cache:"no-store",credentials:"omit",
    redirect:"error",signal,headers:{apikey:key!,"Content-Type":"application/json"},body:JSON.stringify(body)});
  if(!response.ok)throw new Error("Consulta no disponible para esta cuenta Demo.");
  return response.json();
}
export async function enterDemo(mail:string,secret:string){
  const session=await rpc("eva_demo_enter",{mail,secret});
  if(!session?.ticket)throw new Error("Acceso Demo no válido o temporalmente limitado.");
  await rpc("eva_demo_read",{ticket:session.ticket,op:"profile"});
  sessionStorage.setItem(storage,session.ticket);
  location.replace("/business");
}
export async function leaveDemo(){
  sessionStorage.removeItem(storage);
  try{await rpc("eva_demo_session",{ticket,logout:true},AbortSignal.timeout(3000))}catch{}
  location.replace("/business");
}
export const demoProfile=()=>rpc("eva_demo_read",{ticket,op:"profile"},AbortSignal.timeout(12000));
const reads=new Set(["eva_dispatch_candidates","business_dashboard","company_customer_locations","company_sales_reps","customer_catalog_filter_options","customer_dashboard_counts","driver_route_dates","driver_route_day","eva_admin_activity","eva_billing_driver_options","eva_client_list","eva_customer_commercial_months","eva_customer_document_history","eva_customer_document_page","eva_customer_payments","eva_delivery_detail","eva_driver_activity","eva_driver_inbox","eva_logistics_catalog","eva_logistics_picker","eva_logistics_routes","eva_ops_search","eva_receivables_slice","eva_route_collections","eva_sales_live_status","eva_sales_page","eva_sales_summary","eva_sales_trend","eva_seller_customer_metrics","eva_seller_sales_health","filtered_customer_catalog","load_customer_financial_summary","read_eva_billing_documents","search_customers","customer_terms","eva_driver_stop_card","eva_delivery_edit_state","eva_route_driver_metadata","load_driver_stop_finances","can_read_customer_finances","ev_customer_reconciliation","eva_customer_open_credit_status","eva_customer_product_history","eva_sales_products"]);
export async function demoFetch(input:RequestInfo|URL,init?:RequestInit){
  const path=new URL(input instanceof Request?input.url:String(input));
  const op=path.pathname.split("/").pop()!;
  const denied=()=>Response.json({message:'Consulta no disponible en Demo.',code:"42501"},{status:403});
  if(path.origin!==new URL(base!).origin||!path.pathname.startsWith("/rest/v1/"))return denied();
  const signal=init?.signal;
  try{
    if(init?.method==="HEAD")return denied();
    if(path.pathname.includes("/rpc/")){
      if(op==="my_company_invitations")return Response.json([]);
      if(!reads.has(op)){
        if(/(^|_)(save|create|add|update|delete|remove|send|invite|register|report|append|start|manage|submit|record|assign|reassign|cancel|close|mark|post|set|confirm|edit|read_route_notice)(_|$)/.test(op))denyDemo();
        return denied();
      }
      const args=JSON.parse(String(init?.body??"{}"));
      return Response.json(await rpc("eva_demo_read",{ticket,op,args},signal));
    }
    if((init?.method??"GET")!=="GET"){denyDemo();return denied()}
    const p=await demoProfile();
    switch(op){
      case "billing_route_folders":return Response.json(await rpc("eva_demo_read",{ticket,op},signal));
      case "companies":return Response.json([p.company]);
      case "company_roles":return Response.json([p.role]);
      case "company_members":return Response.json([{...p.member,company_roles:p.role}]);
      case "departments":case "company_invitations":case "driver_route_assignments":return Response.json([]);
      case "customers":{
        const ids=path.searchParams.get("internal_id");
        if(ids?.startsWith("in.("))return Response.json(await rpc("eva_demo_read",{ticket,op:"customer_terms",args:{ids:ids.slice(4,-1).split(",")}},signal));
        return denied();
      }
      default:return denied();
    }
  }catch(e){if(signal?.aborted)throw e;return denied()}
}
