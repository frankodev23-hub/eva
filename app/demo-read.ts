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
  if(!response.ok){
    const detail=await response.json().catch(()=>null);
    const code=typeof detail?.code==="string"&&/^[A-Z0-9]{5,9}$/.test(detail.code)?detail.code:"DEMO_QUERY";
    throw Object.assign(new Error("Consulta no disponible para esta cuenta Demo."),{code});
  }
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
const reads=new Set([
  "admin_driver_route_history",
  "billing_route_customer_details",
  "business_dashboard",
  "can_read_customer_finances",
  "company_customer_locations",
  "company_sales_reps",
  "credit_customer_choices",
  "credit_month_metadata_audit",
  "credit_month_midway_reference",
  "credit_month_report",
  "customer_catalog_filter_options",
  "customer_dashboard_counts",
  "customer_notifications_inbox",
  "customer_terms",
  "driver_route_dates",
  "driver_route_day",
  "ev_compact_monthly_volume",
  "ev_customer_reconciliation",
  "ev_financial_check_history",
  "ev_monitor",
  "eva_admin_activity",
  "eva_admin_can_view_sync",
  "eva_admin_capture_status",
  "eva_admin_last_manual_sync",
  "eva_admin_rep_catalog",
  "eva_admin_rep_details",
  "eva_billing_driver_options",
  "eva_card_observation",
  "eva_client_list",
  "eva_commercial_factors",
  "eva_commercial_history",
  "eva_commercial_matrix_filtered",
  "eva_commercial_read",
  "eva_company_document_profile",
  "eva_credit_monthly_product_metadata",
  "eva_customer_comment_history",
  "eva_customer_commercial_months",
  "eva_customer_document_history",
  "eva_customer_document_page",
  "eva_customer_open_credit_status",
  "eva_customer_payments",
  "eva_customer_product_history",
  "eva_delivery_comment_keys",
  "eva_delivery_detail",
  "eva_delivery_edit_state",
  "eva_delivery_receipt",
  "eva_dispatch_candidates",
  "eva_document_print_detail",
  "eva_document_print_with_profile",
  "eva_documentary_status",
  "eva_driver_activity",
  "eva_driver_extra_invoices",
  "eva_driver_inbox",
  "eva_driver_link_directory",
  "eva_driver_stop_card",
  "eva_extra_receipt_file",
  "eva_extra_receipts_review_page",
  "eva_financial_observations",
  "eva_financial_revision",
  "eva_find_documents",
  "eva_history_page",
  "eva_import_activity",
  "eva_logistics_catalog",
  "eva_logistics_picker",
  "eva_logistics_receipt",
  "eva_logistics_routes",
  "eva_logistics_stop_activity",
  "eva_logistics_stops",
  "eva_midway_status",
  "eva_netsuite_manual_reports",
  "eva_netsuite_manual_settings",
  "eva_notification_metadata",
  "eva_older_credits_to_verify",
  "eva_ops_search",
  "eva_presence_directory",
  "eva_receivables_delivery_plan",
  "eva_receivables_notices",
  "eva_receivables_slice",
  "eva_route_collections",
  "eva_route_comment_file",
  "eva_route_comment_list",
  "eva_route_driver_metadata",
  "eva_route_review_customer",
  "eva_route_review_history",
  "eva_route_review_page",
  "eva_sales_csv_rows",
  "eva_sales_live_status",
  "eva_sales_page",
  "eva_sales_products",
  "eva_sales_summary",
  "eva_sales_trend",
  "eva_score_read",
  "eva_score_v2_inbox",
  "eva_seller_customer_metrics",
  "eva_seller_delivery_comment_index",
  "eva_seller_delivery_progress",
  "eva_seller_sales_health",
  "eva_sync_operations_status",
  "eva_unassigned_route_sheet_page",
  "filtered_customer_catalog",
  "find_followup_customers",
  "followup_customer_contacts",
  "followup_month_counts",
  "followup_team",
  "invoice_customer_assignments",
  "load_customer_financial_summary",
  "load_driver_stop_finances",
  "read_eva_billing_documents",
  "eva_credit_items",
  "read_eva_credit_product_sales",
  "read_eva_transaction_archive",
  "receivables_customer_assignments",
  "resolve_sales_customer",
  "search_customers"
]);
export async function demoFetch(input:RequestInfo|URL,init?:RequestInit){
  const path=new URL(input instanceof Request?input.url:String(input));
  const op=path.pathname.split("/").pop()!;
  const denied=(write=false)=>Response.json({message:write?demoWarning:"No se pudo abrir esta consulta con el perfil actual.",code:write?"42501":"DEMO_UNSUPPORTED"},{status:403});
  if(path.origin!==new URL(base!).origin||!path.pathname.startsWith("/rest/v1/"))return denied();
  const signal=init?.signal;
  try{
    const read=(op:string,args:object={})=>rpc("eva_demo_read",{ticket,op,args},signal);
    if(path.pathname.includes("/rpc/")){
      const args=JSON.parse(String(init?.body??"{}"));
      if(op==="my_company_invitations")return Response.json([]);
      if(op==="eva_demo_manage"&&args.op==="list")return Response.json(await read("guest_directory"));
      if(op==="eva_open_cert_status"&&args.request_now===false)return Response.json(await read("certification_status"));
      if(!reads.has(op)){denyDemo();return denied(true)}
      return Response.json(await read(op,args));
    }
    const q=path.searchParams;
    const value=(key:string,prefix="eq.")=>q.getAll(key).find(x=>x.startsWith(prefix))?.slice(prefix.length);
    const list=(key:string)=>value(key,"in.(")?.slice(0,-1).split(",").map(x=>x.replace(/^"|"$/g,""));
    const offset=Number(q.get("offset")??0);
    const limit=Number(q.get("limit")??1000);
    const counted=(rows:unknown[],count:number)=>Response.json(rows,{headers:{"Content-Range":(rows.length?offset+"-"+(offset+rows.length-1):"*")+"/"+count}});
    if(init?.method==="HEAD"&&op==="customer_notifications"){
      const p=await demoProfile();
      const count=["admin","ventas"].includes(p.profile)?0:await read("unread");
      return new Response(null,{headers:{"Content-Range":"*/"+count}});
    }
    if((init?.method??"GET")!=="GET"){denyDemo();return denied(true)}
    switch(op){
      case "company_location_settings":case "customer_imports":case "billing_route_folders":
        return Response.json(await read(op));
      case "customers":{
        const id=value("internal_id");
        const ids=id?[id]:list("internal_id");
        if(!ids)return denied();
        return Response.json(await read(q.get("select")?.includes("terms:")?"customer_terms":op,{ids}));
      }
      case "customer_eva_details":return Response.json(await read(op,{id:value("customer_id")}));
      case "customer_followups":{
        const rows=await read(op,{id:value("internal_id"),offset,limit,mine:q.has("assignee_id"),pending:q.get("completed_at")==="is.null",
          after:value("due_at","gte."),before:value("due_at","lt.")??value("due_at","lte.")});
        return counted(rows.slice(0,limit),offset+rows.length);
      }
      case "sales_route_visits":return Response.json(await read(op,{start:value("visit_date","gte."),end:value("visit_date","lte."),offset,limit}));
      case "credit_products":case "credit_midway_products":case "eva_linked_credits":{
        const data=await read(op,{id:value("id"),offset,limit,code:value("code"),codes:list("code"),upcs:list("upc_code")??list("upc"),
          q:q.get("or")?.split(".ilike.%")[1]?.split("%,")[0]?.replace(/%\)$/,"")});
        return op==="credit_products"?counted(data.rows,data.count):Response.json(data);
      }
    }
    const p=await demoProfile();
    if(op==="companies")return Response.json([p.company]);
    if(op==="company_members"&&q.has("user_id"))return Response.json([{...p.member,company_roles:p.role}]);
    if(p.profile==="admin"&&["departments","company_roles","company_members","company_invitations","driver_route_assignments"].includes(op)){
      return Response.json((await read("team"))[op]);
    }
    if(op==="driver_route_assignments"&&p.profile==="conductor")return Response.json(await read(op));
    if(op==="company_roles")return Response.json([p.role]);
    if(["departments","company_invitations","driver_route_assignments"].includes(op))return Response.json([]);
    return denied();
  }catch(e){
    if(signal?.aborted)throw e;
    const code=e instanceof Error&&"code" in e?e.code:"NETWORK";
    return Response.json({message:"No se pudo completar la consulta.",code},{status:code==="42501"?403:503});
  }
}
