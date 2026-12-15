export async function readInvoiceEvidence(invoiceId,requestId) {
  const allowedOrigin="https://5616726.app.netsuite.com";
  if(location.origin!==allowedOrigin||!/^[1-9]\d{0,17}$/.test(invoiceId))return {state:"invalid_target"};
  const target=new URL("/app/accounting/transactions/custinvc.nl",allowedOrigin);
  target.searchParams.set("id",invoiceId);
  const controller=new AbortController();
  const downloads=globalThis.evaEvDownloads??=new Map();
  downloads.set(requestId,controller);
  try{
    const response=await fetch(target,{credentials:"same-origin",redirect:"error",cache:"no-store",
      signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])});
    if(!response.ok)return {state:"unavailable",http:response.status};
    const html=new DOMParser().parseFromString(await response.text(),"text/html");
    const identity=html.querySelector('input[name="id"]')?.value;
    if(identity!==invoiceId||html.querySelector('input[type="password"]'))return {state:"identity_unverified"};
    const field=name=>{
      const element=html.getElementById(name+"_fs_lbl")?.parentElement?.querySelector(".uir-field-input")
        ??html.getElementById(name+"_fs_val")??html.querySelector('input[name="'+name+'"]');
      return (element?.value??element?.textContent??"").trim().slice(0,96)||null;
    };
    return {state:"observed",id:identity,created:field("createddate"),modified:field("lastmodifieddate"),
      status:field("status"),remaining:field("amountremaining")};
  }catch{return {state:"unavailable"};}
  finally{downloads.delete(requestId);}
}
