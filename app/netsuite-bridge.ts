import { NETSUITE_EXTENSION_ID } from "./netsuite-extension-id";

type Runtime = {
  sendMessage: (id: string, payload: object, callback: (reply?: unknown) => void) => void;
  lastError?: { message?: string };
};

export function requestNetSuite<T>(payload: object): Promise<T> {
  return new Promise((resolve, reject) => {
    const runtime = (globalThis as { chrome?: { runtime?: Runtime } }).chrome?.runtime;
    if (!runtime?.sendMessage) {
      reject(new Error("Instala EVA | CAD v 1.9.18 en el perfil que usa NetSuite."));
      return;
    }
    runtime.sendMessage(NETSUITE_EXTENSION_ID, payload, (reply) => {
      if (runtime.lastError || !reply || typeof reply !== "object") {
        reject(new Error("Recarga la extensión EVA | CAD v 1.9.18 y vuelve a cargar EVA."));
      } else if ("error" in reply && typeof reply.error === "string") {
        reject(new Error(reply.error));
      } else {
        resolve(reply as T);
      }
    });
  });
}
