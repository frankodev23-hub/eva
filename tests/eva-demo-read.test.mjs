import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {webcrypto} from 'node:crypto';

test("Demo browser transports only allowlisted reads, never a JWT or mutating requests",async t=>{
 const url="https://example.invalid";
 const code=stripTypeScriptTypes(readFileSync('app/demo-read.ts','utf8').replace('process.env.NEXT_PUBLIC_SUPABASE_URL',JSON.stringify(url)).replace('process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY','"public"'));
 const ticket=webcrypto.randomUUID();
 globalThis.window=new EventTarget();
 globalThis.sessionStorage={getItem:()=>ticket};
 t.after(()=>{delete globalThis.window;delete globalThis.sessionStorage});
 const demo=await import('data:text/javascript;base64,'+Buffer.from(code).toString("base64"));
 const requests=[];
 t.mock.method(globalThis,'fetch',async (path,options)=>{requests.push([path,options]);return Response.json([])});
 let warnings=0;window.addEventListener('eva-demo-denied',()=>warnings++);
 for(const path of ['/rest/v1/rpc/eva_demo_manage','/rest/v1/rpc/eva_append_customer_comment','/rest/v1/rpc/eva_report_driver_extra_receipt','/storage/v1/object','/rest/v1/company_members','/auth/v1/user','/rest/v1/rpc/eva_import']){
  for(const method of ['POST','PATCH','DELETE'])assert.equal((await demo.demoFetch(url+path,{method})).status,403);
 }
 assert.ok(warnings>0);assert.equal(requests.length,0);
 await demo.demoFetch(url+'/rest/v1/rpc/eva_client_list',{method:"POST",body:'{}'});
 assert.equal(requests.length,1);assert.equal(requests[0][0],url+'/rest/v1/rpc/eva_demo_read');
 assert.equal(requests[0][1].headers.Authorization,undefined);
 assert.equal(JSON.parse(requests[0][1].body).ticket,ticket);
 for(const [op,args,expected] of [
   ["eva_history_page",{},"eva_history_page"],["eva_score_read",{},"eva_score_read"],
   ["eva_customer_comment_history",{},"eva_customer_comment_history"],
   ["eva_demo_manage",{op:"list"},"guest_directory"],
   ["eva_open_cert_status",{request_now:false},"certification_status"],
   ["ev_monitor",{},"ev_monitor"]
 ]){
   const response=await demo.demoFetch(url+"/rest/v1/rpc/"+op,{method:"POST",body:JSON.stringify(args)});
   assert.equal(response.status,200);
   assert.equal(JSON.parse(requests.at(-1)[1].body).op,expected);
 }
 const before=requests.length;
 for(const [op,args] of [["eva_demo_manage",{op:"enable"}],["eva_open_cert_status",{request_now:true}],["ev_stage_begin_history",{}]]){
   assert.equal((await demo.demoFetch(url+"/rest/v1/rpc/"+op,{method:"POST",body:JSON.stringify(args)})).status,403);
 }
 assert.equal(requests.length,before);
 globalThis.fetch.mock.mockImplementation(async()=>Response.json({code:"57014"},{status:500}));
 const timed=await demo.demoFetch(url+"/rest/v1/rpc/eva_history_page",{method:"POST",body:"{}"});
 assert.equal((await timed.json()).code,"57014");
 globalThis.fetch.mock.mockImplementation(async()=>{throw new TypeError("offline")});
 const offline=await demo.demoFetch(url+"/rest/v1/rpc/eva_score_read",{method:"POST",body:"{}"});
 assert.equal((await offline.json()).code,"NETWORK");
});
