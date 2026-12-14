import test from "node:test";
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import webPush from "web-push";
import dispatch, { pushPayload } from "../netlify/functions/eva-web-push.mjs";

test("Web Push encrypts generic notices and only links to EVA", () => {
  const vapid = webPush.generateVAPIDKeys();
  const receiver = createECDH("prime256v1");
  receiver.generateKeys();
  const job = {
    id: "00000000-0000-4000-8000-000000000001", kind: "route", route_day: "2026-12-15",
    company_id: "00000000-0000-4000-8000-000000000002", amount: 1000, customer: "Private fixture",
  };
  const payload = pushPayload(job);
  assert.equal(payload.href, "/employee?company=00000000-0000-4000-8000-000000000002&eva=route&day=2026-12-15");
  assert.doesNotMatch(JSON.stringify(payload), /1000|Private fixture/);
  const result = webPush.generateRequestDetails({
    endpoint: "https://web.push.apple.com/synthetic",
    keys: { p256dh:receiver.getPublicKey().toString("base64url"),auth:randomBytes(16).toString("base64url") },
  }, JSON.stringify(payload), { vapidDetails:{ ...vapid,subject:"https://cadimportinc.netlify.app" } });
  assert.match(result.headers.Authorization, /^vapid /i);
  assert.equal(result.headers["Content-Encoding"],"aes128gcm");
  assert.equal(result.body.includes("operativo"),false);
});

test("sender retries transient errors, expires subscriptions and rejects untrusted endpoints", async (t) => {
  const savedEnvironment = { ...process.env };
  const fetchOriginal = globalThis.fetch;
  const sendOriginal = webPush.sendNotification;
  t.after(() => { process.env=savedEnvironment; globalThis.fetch=fetchOriginal; webPush.sendNotification=sendOriginal; });
  Object.assign(process.env,{
    SUPABASE_URL:"https://supabase.example.test", SUPABASE_PUBLISHABLE_KEY:"fixture",
    EVA_PUSH_WORKER_TOKEN:"fixture", EVA_PUSH_VAPID_PUBLIC_KEY:"fixture",
    EVA_PUSH_VAPID_PRIVATE_KEY:"fixture", EVA_PUSH_VAPID_SUBJECT:"https://cadimportinc.netlify.app",
  });
  const endpoints = [
    "https://fcm.googleapis.com/ok", "https://web.push.apple.com/gone", "https://updates.push.services.mozilla.com/retry",
    "https://fcm.googleapis.com.invalid/untrusted",
  ];
  const outcomes = new Map();
  globalThis.fetch = async (url,options) => {
    assert.equal(url.origin,"https://supabase.example.test");
    const data=JSON.parse(options.body);
    assert.equal(data.worker_token,"fixture");
    if (url.pathname.endsWith("/eva_push_claim")) return Response.json(endpoints.map((endpoint,index)=>({
      endpoint,id:String(index),lease:"fixture",kind:"test",p256dh:"fixture",secret:"fixture",
    })));
    outcomes.set(data.job_id,data.outcome);
    return new Response(null,{status:204});
  };
  webPush.sendNotification = async ({endpoint}) => {
    assert.ok(endpoints.slice(0,3).includes(endpoint));
    if(endpoint.endsWith("/gone")) throw Object.assign(new Error("Gone"),{statusCode:410});
    if(endpoint.endsWith("/retry")) throw Object.assign(new Error("Limit"),{statusCode:429});
  };
  await dispatch();
  assert.deepEqual(outcomes,new Map([["0","sent"],["1","gone"],["2","retry"],["3","rejected"]]));
});
