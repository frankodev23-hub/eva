export const dynamic = "force-dynamic";

export function GET() {
  const publicKey = process.env.EVA_PUSH_VAPID_PUBLIC_KEY;
  const configured = Boolean(publicKey && process.env.EVA_PUSH_VAPID_PRIVATE_KEY &&
    process.env.EVA_PUSH_VAPID_SUBJECT && process.env.EVA_PUSH_WORKER_TOKEN);
  return Response.json({ publicKey: configured ? publicKey : null }, { headers: { "Cache-Control": "no-store" } });
}
