import type { SupabaseClient } from "@supabase/supabase-js";

export async function submitEvent(client: SupabaseClient, rpc: string, payload: object) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([rpc, payload])));
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const key = `eva:pending-event:${hash}`;
  const id = sessionStorage.getItem(key) ?? crypto.randomUUID();
  sessionStorage.setItem(key, id);
  const result = await client.rpc(rpc, { ...payload, request_id: id });
  if (!result.error) sessionStorage.removeItem(key);
  return result;
}
