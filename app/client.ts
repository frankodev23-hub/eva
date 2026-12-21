import {demoMode,demoFetch,denyDemo} from "./demo-read";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const supabase = url && key ? createClient(url, key, {
  ...(demoMode?{global:{fetch:demoFetch},auth:{persistSession:false,detectSessionInUrl:false,autoRefreshToken:false,storageKey:"eva-demo-anon"}}:{auth: { detectSessionInUrl: typeof window === "undefined" || !["/employee/setup","/password"].includes(window.location.pathname.replace(/\/$/, "")) }}),
}) : null;
export const api = process.env.NEXT_PUBLIC_EVA_API_URL || "http://localhost:8000";


export async function action<T>(token: string, command: string, payload: object = {}, signal?: AbortSignal): Promise<T> {
  if(demoMode)throw denyDemo();
  const response = await fetch(`${api}/v1/companies/actions/${command}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Revisa los datos ingresados.");
  return data;
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : "No se pudo completar la operación.";
}
