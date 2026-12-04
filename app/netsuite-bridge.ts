import { NETSUITE_EXTENSION_ID } from "./netsuite-extension-id";

type Runtime = {
  sendMessage: (id: string, payload: object, callback: (reply?: unknown) => void) => void;
  lastError?: { message?: string };
};

export function requestNetSuite<T>(payload: object): Promise<T> {
  return new Promise((resolve, reject) => {
    const runtime = (globalThis as { chrome?: { runtime?: Runtime } }).chrome?.runtime;
    const origin = globalThis.location?.origin;
    if (!runtime?.sendMessage) {
      reject(new Error(`EVA no puede contactar la extensión CAD 1.9.18 desde ${origin ?? "esta página"}. Comprueba que esté activa y configurada para este origen.`));
      return;
    }
    runtime.sendMessage(NETSUITE_EXTENSION_ID, payload, (reply) => {
      if (runtime.lastError || !reply || typeof reply !== "object") {
        const detail = runtime.lastError?.message;
        reject(new Error(`Sin respuesta de CAD 1.9.18 en ${origin ?? "esta página"}.${detail ? ` Chrome: ${detail}` : ""}`));
      } else if ("error" in reply && typeof reply.error === "string") {
        reject(new Error(reply.error));
      } else {
        resolve(reply as T);
      }
    });
  });
}
