// Runs in the authenticated NetSuite tab. No credentials are returned.
export async function readEvCsv(url, requestId) {
  const origin = 'https://5616726.app.netsuite.com';
  const downloads = globalThis.evaEvDownloads ??= new Map();
  const controller = new AbortController();
  downloads.set(requestId, controller);
  try {
    const target = new URL(url);
    if (location.origin !== origin || target.origin !== origin || target.pathname !== '/app/common/search/searchresults.csv') throw new Error('Origen o endpoint NetSuite inválido.');
    const timeout = ["2871","2879"].includes(target.searchParams.get("searchid")) ? 180000 : 90000;
    const response = await fetch(url, {credentials:'same-origin', redirect:'error', cache:'no-store', signal:AbortSignal.any([controller.signal,AbortSignal.timeout(timeout)])});
    if (!response.ok) throw new Error(`NetSuite HTTP ${response.status}`);
    const contentType = response.headers.get('content-type') || '';
    if (/text\/html|application\/xhtml/i.test(contentType)) throw new Error('NetSuite devolvió HTML en lugar de CSV; verifica sesión y permisos.');
    const charset = contentType.match(/charset\s*=\s*["']?([^;\s"']+)/i)?.[1] || 'utf-8';
    const decoder = new TextDecoder(charset,{fatal:true});
    const reader = response.body.getReader();
    let bytes=0,text='';
    try {
      for (;;) {
        const {done,value}=await reader.read(); if(done) break;
        bytes+=value.length;
        if(bytes>8*1024*1024) throw new Error('CSV supera 8 MiB; reduce el rango.');
        text+=decoder.decode(value,{stream:true});
      }
      text+=decoder.decode();
    } finally { await reader.cancel().catch(()=>{}); }
    if (/^\s*</.test(text)||!text.trim()) throw new Error('NetSuite no devolvió CSV válido.');
    return {text,bytes,charset:decoder.encoding};
  } catch(error) {
    return {error: error.name === 'TimeoutError' ? 'NetSuite excedió el tiempo de descarga.' : error.name === 'AbortError' ? 'Descarga cancelada.' : String(error.message || error)};
  } finally {downloads.delete(requestId);}
}
