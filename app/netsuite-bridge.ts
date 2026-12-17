import {demoMode,denyDemo} from "./demo-read";
import { NETSUITE_EXTENSION_ID } from "./netsuite-extension-id";

type Runtime = {
  sendMessage: (id: string, payload: object, callback: (reply?: unknown) => void) => void;
  lastError?: { message?: string };
};

export function requestNetSuite<T>(payload: object, signal?: AbortSignal): Promise<T> {
  if(demoMode)return Promise.reject(denyDemo());
  return new Promise((resolve, reject) => {
    const runtime = (globalThis as { chrome?: { runtime?: Runtime } }).chrome?.runtime;
    const origin = globalThis.location?.origin;
    if (!runtime?.sendMessage) {
      reject(new Error(`EVA no puede contactar la extensión EVA CAD desde ${origin ?? "esta página"}. Comprueba que esté activa y configurada para este origen.`));
      return;
    }
    if (signal?.aborted) { reject(signal.reason); return; }
    const requestId = signal ? crypto.randomUUID() : undefined;
    const cancel = () => {
      runtime.sendMessage(NETSUITE_EXTENSION_ID, { type: "eva-cancel-download", requestId }, () => { void runtime.lastError; });
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", cancel, { once: true });
    runtime.sendMessage(NETSUITE_EXTENSION_ID, { ...payload, requestId }, (reply) => {
      signal?.removeEventListener("abort", cancel);
      if (runtime.lastError || !reply || typeof reply !== "object") {
        const detail = runtime.lastError?.message;
        reject(new Error(`Sin respuesta de EVA CAD en ${origin ?? "esta página"}.${detail ? ` Chrome: ${detail}` : ""}`));
      } else if ("error" in reply && typeof reply.error === "string") {
        reject(new Error(reply.error));
      } else {
        resolve(reply as T);
      }
    });
  });
}
