// Only disposable Chromium profiles. Never open the operator's profile or connect to NetSuite.
import {pathToFileURL} from 'node:url';
import {mkdtemp,readFile,writeFile,copyFile,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const {chromium}=await import(pathToFileURL(process.env.EVA_PLAYWRIGHT_TEST_MODULE).href);
const current=resolve('integrations/netsuite-browser');
for(const entry of process.argv.slice(2)){
 const profile=await mkdtemp(join(tmpdir(),'eva204-extension-sandbox-'));
 const manifest=async dir=>JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));
 const next=await manifest(current),base=await manifest(entry);
 for(const key of ['key','permissions','host_permissions','externally_connectable'])assert.deepEqual(next[key],base[key]);
 const dir=await mkdtemp(join(tmpdir(),'eva204-unpacked-'));
 const stage=async src=>{
   for(const file of await readdir(src,{withFileTypes:true}))
    if(file.isFile()&&/\.(?:js|mjs|json)$/.test(file.name))await copyFile(join(src,file.name),join(dir,file.name));
 };
 await stage(entry);
 await writeFile(join(dir,'probe.html'),'<title>Offline probe</title>');
  const ctx=await chromium.launchPersistentContext(profile,{executablePath:process.env.EVA_TEST_CHROMIUM,headless:true,
    offline:true,args:['--disable-extensions-except='+dir,'--load-extension='+dir]});
  try{
   let sw=ctx.serviceWorkers()[0]??await ctx.waitForEvent('serviceworker',{timeout:12000});
   for(const step of [0,1]){
   if(step){
     await stage(current);
     const probe=await ctx.newPage();
     const endpoint='chrome-extension://lpedhhlohcnjfpofillphffdikpkdpaa/probe.html';
     await probe.goto('chrome://extensions');
     const dev=probe.locator('extensions-toolbar #devMode');
     if(!await dev.evaluate(el=>el.checked))await dev.click({timeout:4000});
     const item=probe.locator('extensions-item').filter({hasText:'EVA | CAD'});
     await item.locator('#dev-reload-button').click({timeout:4000});
     await new Promise(resolve=>setTimeout(resolve,1500));
     sw=await ctx.newPage();
     await sw.goto(endpoint);
   }else{
    await sw.evaluate(async()=>{
      await chrome.storage.local.set({evBackground:{mode:'financial',enabled:false,due:{payments:123},historyEnabled:true},
       evBackgroundAuth:{company:'offline-fixture',key:'fixture'}});
    });
    await ctx.addCookies([{name:'offline_check',value:'test',domain:'example.test',path:'/',expires:Math.round(Date.now()/1000)+600}]);
   }
   const status=await sw.evaluate(async()=>{
    const {evBackground:s,evBackgroundAuth:a}=await chrome.storage.local.get(['evBackground','evBackgroundAuth']);
    return {version:chrome.runtime.getManifest().version,id:chrome.runtime.id,company:a?.company,mode:s?.mode,due:s?.due?.payments,
      history:s?.historyEnabled,enabled:s?.enabled,alarm:(await chrome.alarms.get('ev-sync-pilot'))?.periodInMinutes};
   });
   assert.equal(status.id,'lpedhhlohcnjfpofillphffdikpkdpaa');
   assert.equal(status.version,step?next.version:base.version);
   assert.equal(status.company,'offline-fixture');
   assert.equal(status.mode,'financial');
   assert.equal(status.due,123);
   assert.equal(status.history,true);
   assert.equal(status.enabled,false);
   assert.equal(status.alarm,0.5);
   assert.ok((await ctx.cookies('https://example.test')).some(c=>c.name==='offline_check'));
   console.log('Offline upgrade verified',status.version);
   }
  }finally{await ctx.close();}
}
