// Runs in the authenticated NetSuite tab. No credentials are returned.
export async function readEvCsv(url, requestId, readTotal=false) {
  const origin = 'https://5616726.app.netsuite.com';
  const downloads = globalThis.evaEvDownloads ??= new Map();
  const controller = new AbortController();
  downloads.set(requestId, controller);
  const started = performance.now();
  const timings = { phase:"validation", headers_ms:null, first_chunk_ms:null, body_ms:null, source_total_ms:null, source_total_headers_ms:null, source_total_status:null, bytes:0, status:null };
  const elapsed = () => Math.round(performance.now()-started);
  let headerTimer, progressTimer;
  try {
    const target = new URL(url);
    if (location.origin !== origin || target.origin !== origin || target.pathname !== '/app/common/search/searchresults.csv') throw new Error('Origen o endpoint NetSuite inválido.');
    const searchId = target.searchParams.get("searchid");
    const isControl = searchId === "2894";
    const timeout = isControl ? 150000 : ["2871","2879"].includes(searchId) ? 180000 : 90000;
    const stopTiming = () => controller.abort(new DOMException('Descarga agotada', 'TimeoutError'));
    timings.phase = "headers";
    if (isControl) headerTimer = setTimeout(stopTiming, 120000);
    const response = await fetch(url, {credentials:'same-origin', redirect:'error', cache:'no-store', signal:AbortSignal.any([controller.signal,AbortSignal.timeout(timeout)])});
    clearTimeout(headerTimer);
    timings.headers_ms = elapsed();
    timings.status = response.status;
    if (!response.ok) throw new Error(`NetSuite HTTP ${response.status}`);
    const contentType = response.headers.get('content-type') || '';
    if (/text\/html|application\/xhtml/i.test(contentType)) throw new Error('NetSuite devolvió HTML en lugar de CSV; verifica sesión y permisos.');
    const charset = contentType.match(/charset\s*=\s*["']?([^;\s"']+)/i)?.[1] || 'utf-8';
    const decoder = new TextDecoder(charset,{fatal:true});
    const reader = response.body.getReader();
    let bytes=0,text='';
    const chunks=readTotal?[]:null;
    timings.phase = "body";
    const bodyStart = performance.now();
    try {
      for (;;) {
        if (isControl) progressTimer = setTimeout(stopTiming, 20000);
        const {done,value}=await reader.read();
        clearTimeout(progressTimer);
        if(done) break;
        if(timings.first_chunk_ms===null) timings.first_chunk_ms=elapsed();
        bytes+=value.length;
        timings.bytes=bytes;
        if(bytes>8*1024*1024) throw new Error('CSV supera 8 MiB; reduce el rango.');
        if(chunks)chunks.push(value);
        text+=decoder.decode(value,{stream:true});
      }
      text+=decoder.decode();
    } finally { await reader.cancel().catch(()=>{}); }
    timings.body_ms = Math.round(performance.now()-bodyStart);
    if (/^\s*</.test(text)||!text.trim()) throw new Error('NetSuite no devolvió CSV válido.');
    let total=null;
    if(readTotal&&["2877","2883","2895"].includes(searchId)){
      timings.phase = "source_total";
      const totalStart = performance.now();
      try{
        const page=new URL(target);
        page.pathname="/app/common/search/searchresults.nl";
        page.searchParams.delete("csv");
        page.searchParams.delete("OfficeXML");
        const control=await fetch(page,{credentials:"same-origin",redirect:"error",cache:"no-store",
          signal:AbortSignal.any([controller.signal,AbortSignal.timeout(75000)])});
        timings.source_total_headers_ms = Math.round(performance.now()-totalStart);
        timings.source_total_status = control.status;
        if(control.ok){
          const html=new DOMParser().parseFromString(await control.text(),"text/html");
          const content=html.body?.textContent??"";
          const counts=new Set(Array.from(content.matchAll(/\bTOTAL\s*:\s*(\d[\d,]*)(?![\d,.])/gi),entry=>Number(entry[1].replaceAll(",",""))));
          const titlePattern=searchId==="2877"?/EV\s*-\s*(?:Inventory|Inventario)\b/i:searchId==="2895"?/EV\s*-\s*Open Invoices IDs\b/i:/EV\s*-\s*Open Invoices\b(?!\s+IDs\b)/i;
          if(!html.querySelector('input[type="password"]')&&titlePattern.test(html.title+" "+content)&&counts.size===1){
            const [value]=counts;if(Number.isSafeInteger(value))total=value;
          }
        }
      }catch{/* A missing source counter leaves the capture provisional. */}
      timings.source_total_ms = Math.round(performance.now()-totalStart);
    }
    let rawSha256=null;
    if(chunks){
      const original=new Uint8Array(bytes);
      let offset=0;
      for(const chunk of chunks){original.set(chunk,offset);offset+=chunk.byteLength;}
      const digest=await crypto.subtle.digest("SHA-256",original);
      rawSha256=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
    }
    timings.phase = "complete";
    return {text,bytes,charset:decoder.encoding,total,rawSha256,timings:{...timings,elapsed_ms:elapsed()}};
  } catch(error) {
    return {error: error.name === 'TimeoutError' ? 'NetSuite excedió el tiempo de descarga.' : error.name === 'AbortError' ? 'Descarga cancelada.' : String(error.message || error),
      timings:{...timings,elapsed_ms:elapsed()}};
  } finally {
    clearTimeout(headerTimer);
    clearTimeout(progressTimer);
    downloads.delete(requestId);
  }
}
