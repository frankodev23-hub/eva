import webPush from "web-push";

export const config = { schedule: "*/2 * * * *" };

function validEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.port && !url.username && !url.password && !url.hash &&
      /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)?web\.push\.apple\.com)$/.test(url.hostname);
  } catch { return false; }
}

export function pushPayload(job) {
  const query = new URLSearchParams();
  if (job.company_id && /^[a-f0-9-]{36}$/i.test(job.company_id)) query.set("company", job.company_id);
  if (job.kind === "route" && /^\d{4}-\d{2}-\d{2}$/.test(job.route_day ?? "")) {
    query.set("eva", "route");
    query.set("day", job.route_day);
  } else if (job.kind === "followup") query.set("eva", "notifications");
  return {
    id: job.id, title: "EVA",
    body: job.kind === "test" ? "Notificación de prueba." : "Tienes un aviso operativo.",
    href: query.size ? "/employee?" + query : "/employee",
  };
}

export default async function dispatch() {
  const { EVA_PUSH_WORKER_TOKEN: token, EVA_PUSH_VAPID_PUBLIC_KEY: publicKey,
    EVA_PUSH_VAPID_PRIVATE_KEY: privateKey, EVA_PUSH_VAPID_SUBJECT: subject } = process.env;
  const url = process.env.EVA_PUSH_SUPABASE_URL ?? process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.EVA_PUSH_SUPABASE_KEY ?? process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key || !token || !publicKey || !privateKey || !subject) return;

  async function rpc(name, fields) {
    const response = await fetch(new URL(`/rest/v1/rpc/${name}`, url), {
      method: "POST", headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify({ ...fields, worker_token: token }), signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`Push database request failed (${response.status})`);
    return name === "eva_push_claim" ? response.json() : undefined;
  }

  const jobs = await rpc("eva_push_claim", {});
  const settled = await Promise.allSettled(jobs.map(async (job) => {
    let outcome = "rejected";
    if (validEndpoint(job.endpoint)) {
      try {
        await webPush.sendNotification({
          endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.secret },
        }, JSON.stringify(pushPayload(job)), {
          vapidDetails: { subject, publicKey, privateKey }, timeout: 7000, TTL: 300,
          urgency: "normal", topic: job.id.replaceAll("-", ""),
        });
        outcome = "sent";
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) outcome = "gone";
        else if (!error.statusCode || error.statusCode === 429 || error.statusCode >= 500) outcome = "retry";
        else if (error.statusCode === 401 || error.statusCode === 403) {
          console.error("EVA push rejected sender credentials", error.statusCode);
          outcome = "retry";
        }
      }
    }
    await rpc("eva_push_finish", { job_id: job.id, job_lease: job.lease, outcome });
  }));
  if (settled.some((item) => item.status === "rejected")) throw new Error("Could not record all push outcomes");
}
