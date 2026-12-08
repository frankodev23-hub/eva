// Executed in the existing authenticated tab; never returns credentials.
export async function readEvCsv(url, requestId) {
  const origin='https://5616726.app.netsuite.com';
  if(location.origin!==origin || new URL(url).origin!==origin) throw new Error('Sesión NetSuite no disponible.');
  const downloads=globalThis.evaEvDownloads ??= new Map();
  const controller=new AbortController();
  downloads.set(requestId,controller);
  try {
    const response=await fetch(url,{credentials:'same-origin',redirect:'error',cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(90000)])});
    if(!response.ok)throw new Error(`NetSuite HTTP ${response.status}`);
    const reader=response.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
    let bytes=0,text='';
    try {for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>8*1024*1024)throw new Error('CSV supera 8 MiB; reduce el rango.');text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}finally{await reader.cancel().catch(()=>{});}
    if(/^\s*</.test(text)||!text.trim())throw new Error('NetSuite no devolvió CSV; verifica sesión y permisos.');
    return {text,bytes};
  } finally {downloads.delete(requestId);}
}
