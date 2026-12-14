"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "./client";
import { Icon } from "./eva-icon";

type Status = "checking" | "install" | "unsupported" | "unconfigured" | "pending" | "denied" | "active" | "error";
type Translate = (spanish: string, english: string) => string;

export async function disableDevicePush() {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration("/");
  const subscription = await registration?.pushManager?.getSubscription();
  if (!subscription) return;
  const [browser, server] = await Promise.allSettled([
    subscription.unsubscribe(),
    supabase!.rpc("eva_push_unregister", { target: subscription.endpoint }).abortSignal(AbortSignal.timeout(3000)),
  ]);
  const browserDisabled = browser.status === "fulfilled" && browser.value;
  const serverDisabled = server.status === "fulfilled" && !server.value.error;
  if (!browserDisabled && !serverDisabled) throw new Error("Notification subscription could not be disabled");
}

function subscriptionKey(value: string) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

export function PushSettings({ t, onClose }: { t: Translate; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const registration = useRef<ServiceWorkerRegistration>(null);
  const key = useRef("");
  const [status, setStatus] = useState<Status>("checking");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const active = useRef<PushSubscription>(null);
  useEffect(() => {
    const controller = new AbortController();
    if (!dialog.current?.open) dialog.current?.showModal();
    async function inspect() {
      const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      const standalone = matchMedia("(display-mode: standalone)").matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone;
      if (appleMobile && !standalone) { setStatus("install"); return; }
      if (!window.isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        setStatus("unsupported"); return;
      }
      if (Notification.permission === "denied") { setStatus("denied"); return; }
      try {
        const response = await fetch("/api/push/config", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Push configuration unavailable");
        const { publicKey } = await response.json();
        if (controller.signal.aborted) return;
        if (!publicKey) { setStatus("unconfigured"); return; }
        key.current = publicKey;
        await navigator.serviceWorker.register("/eva-sw.js");
        registration.current = await navigator.serviceWorker.ready;
        const subscription = await registration.current.pushManager.getSubscription();
        if (!subscription) { if (!controller.signal.aborted) setStatus("pending"); return; }
        const { data, error } = await supabase!.rpc("eva_push_status", { target: subscription.endpoint }).abortSignal(controller.signal);
        if (!controller.signal.aborted) {
          active.current = data ? subscription : null;
          setStatus(error ? "error" : data ? "active" : "pending");
        }
      } catch { if (!controller.signal.aborted) setStatus("error"); }
    }
    void inspect();
    return () => controller.abort();
  }, []);

  async function enable() {
    if (!registration.current || !key.current || busy) return;
    setBusy(true); setNotice("");
    try {
      const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
      if (permission !== "granted") { setStatus(permission === "denied" ? "denied" : "pending"); return; }
      // An existing subscription not owned by this account is replaced at the browser.
      const previous = await registration.current.pushManager.getSubscription();
      if (previous && !active.current && !await previous.unsubscribe()) throw new Error("Could not reset subscription");
      const subscription = active.current ?? await registration.current.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: subscriptionKey(key.current),
      });
      const { keys } = subscription.toJSON();
      const { error } = await supabase!.rpc("eva_push_register", {
        target: subscription.endpoint, public_key: keys?.p256dh?.replace(/=+$/, ""), auth_key: keys?.auth?.replace(/=+$/, ""),
      });
      if (error) throw error;
      active.current = subscription;
      setStatus("active");
    } catch { setStatus("error"); } finally { setBusy(false); }
  }

  async function test() {
    if (!active.current || busy) return;
    setBusy(true);
    try {
      const { data, error } = await supabase!.rpc("eva_push_test", { target: active.current.endpoint });
      setNotice(error ? t("No se pudo encolar la prueba.", "The test could not be queued.")
        : data ? t("Prueba en cola. Comprueba el centro de notificaciones del dispositivo.", "Test queued. Check your device notification center.")
        : t("Ya hay una prueba reciente.", "A test was already queued recently."));
    } finally { setBusy(false); }
  }
  const labels: Record<Status,string> = {
    checking: t("Comprobando este dispositivo…", "Checking this device…"),
    install: t("Instalación requerida", "Installation required"),
    unsupported: t("Dispositivo no compatible", "Unsupported device"),
    unconfigured: t("Envío push sin configurar en el servidor", "Push sender is not configured"),
    pending: t("Activación pendiente", "Activation pending"),
    denied: t("Permiso denegado. Puedes cambiarlo en Ajustes del dispositivo.", "Permission denied. You can change it in device settings."),
    active: t("Notificaciones activadas en este dispositivo", "Notifications enabled on this device"),
    error: t("Error de suscripción", "Subscription error"),
  };
  return <dialog ref={dialog} className="eva-profile-dialog" aria-label={t("Notificaciones push", "Push notifications")}
    onClose={onClose} onCancel={(event) => { if (busy) event.preventDefault(); }}>
    <header><h2><Icon name="bell" /> {t("Notificaciones push", "Push notifications")}</h2>
      <button type="button" className="secondary eva-dialog-close" disabled={busy} aria-label={t("Cerrar", "Close")}
        onClick={() => dialog.current?.close()}><Icon name="close" /></button>
    </header>
    <p role="status">{labels[status]}</p>
    {status === "install" && <ol>
      <li>{t("Abre EVA en Safari y toca Compartir.", "Open EVA in Safari and tap Share.")}</li>
      <li>{t("Elige Añadir a pantalla de inicio y activa Abrir como app web si aparece.", "Choose Add to Home Screen and enable Open as Web App if shown.")}</li>
      <li>{t("Abre EVA desde su icono y vuelve a Notificaciones push.", "Open EVA from its icon and return to Push notifications.")}</li>
    </ol>}
    {(status === "pending" || (status === "error" && registration.current)) && <button type="button" disabled={busy} onClick={() => void enable()}>
      {t("Activar notificaciones", "Enable notifications")}
    </button>}
    {status === "active" && <footer>
      <button className="secondary" type="button" disabled={busy} onClick={async () => {
        setBusy(true);
        try { await disableDevicePush(); active.current=null; setStatus("pending"); setNotice(""); }
        catch { setStatus("error"); } finally { setBusy(false); }
      }}>{t("Desactivar", "Disable")}</button>
      <button type="button" disabled={busy} onClick={() => void test()}>{t("Enviar prueba", "Send test")}</button>
    </footer>}
    {notice && <p role="status">{notice}</p>}
  </dialog>;
}
