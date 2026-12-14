"use client";

import { ActionTooltip } from "./ui/action-tooltip";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { supabase } from "./client";
import { productBarcodePattern, type CreditProduct } from "./credit-product-csv";
import { Icon } from "./eva-icon";
import styles from "./credit-workspace.module.css";

const fields = "code,upc_code,display_name,sale_unit,base_price,product_type,last_modified";

export function MobileCreditProduct({ companyId, classificationReady, initial, onSelect, onClose, onSave, children }: {
  companyId: string; classificationReady: boolean; initial?: CreditProduct; onSelect: (product: CreditProduct | undefined) => void;
  onClose: () => void; onSave: (advance: boolean) => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const lookupId = useRef(0);
  const scanAudio = useRef<AudioContext | null>(null);
  const [camera, setCamera] = useState<MediaStream>();
  const [lenses, setLenses] = useState<MediaDeviceInfo[]>([]);
  const [requestingCamera, setRequestingCamera] = useState(false);
  const cameraAttempt = useRef(0);
  const [mode, setMode] = useState<"code" | "upc" | "name">("code");
  const [term, setTerm] = useState(initial?.code ?? "");
  const [product, setProduct] = useState(initial);
  const [results, setResults] = useState<CreditProduct[]>([]);
  const [status, setStatus] = useState("");
  const [notFound, setNotFound] = useState(false);

  useLayoutEffect(() => {
    dialog.current?.showModal();
    return () => {
      lookupId.current++;
      cameraAttempt.current++;
      void scanAudio.current?.close().catch(() => {});
      scanAudio.current = null;
    };
  }, []);

  function signalScanResult(found: boolean) {
    navigator.vibrate?.(found ? 35 : 140);
    void playScanTone(found);
  }

  async function playScanTone(found: boolean) {
    const context = scanAudio.current;
    if (!context || context.state === "closed") return;
    if (context.state !== "running") {
      try {
        await context.resume();
      } catch {
        return;
      }
    }
    if (scanAudio.current !== context || context.state !== "running") return;
    const start = context.currentTime;
    const end = start + (found ? 0.12 : 0.19);
    const oscillator = context.createOscillator();
    const volume = context.createGain();
    oscillator.frequency.setValueAtTime(found ? 740 : 330, start);
    oscillator.frequency.exponentialRampToValueAtTime(found ? 990 : 190, end);
    volume.gain.setValueAtTime(0.001, start);
    volume.gain.exponentialRampToValueAtTime(0.28, start + 0.015);
    volume.gain.exponentialRampToValueAtTime(0.001, end);
    oscillator.connect(volume).connect(context.destination);
    oscillator.onended = () => { oscillator.disconnect(); volume.disconnect(); };
    oscillator.start(start);
    oscillator.stop(end);
  }

  async function search(kind: typeof mode, input: string, scanned = false) {
    const value = kind === "upc" ? input.trim().toUpperCase() : input.trim();
    const id = ++lookupId.current;
    setNotFound(false);
    setResults([]); setProduct(undefined); onSelect(undefined);
    if (!value || (kind === "name" && value.length < 2) || (kind === "upc" && !productBarcodePattern.test(value))) {
      setStatus(kind === "upc" ? "Ingresa un UPC válido." : "Ingresa el código o al menos dos letras del nombre.");
      return;
    }
    setStatus("Buscando producto…");
    const query = supabase!.from("credit_products").select(fields).eq("company_id", companyId).not("code", "is", null);
    const matches = kind === "code" ? query.eq("code", value.toUpperCase())
      : kind === "upc" ? query.in("upc_code", /^\d{12}$/.test(value) ? [value, "0" + value]
        : /^0\d{12}$/.test(value) ? [value, value.slice(1)] : [value])
      : query.ilike("display_name", `%${value.replace(/[%_\\]/g, "\\$&")}%`);
    const response = await matches.order("code").limit(30);
    let data: CreditProduct[] = response.data ?? [];
    if (id !== lookupId.current) return;
    if (response.error) {
      if (scanned) void playScanTone(false);
      setStatus("No se pudo consultar el catálogo. Intenta de nuevo.");
      return;
    }
    if (!data.length) {
      const options = /^0?\d{12}$/.test(value) ? [value, value.length === 12 ? "0" + value : value.slice(1)] : [value];
      const lookup = supabase!.from("credit_midway_products").select("upc,code,description,price").eq("company_id",companyId);
      const fallback = await (kind === "upc" ? lookup.in("upc",options)
        : kind === "code" ? lookup.eq("code",value.toUpperCase())
        : lookup.ilike("description", `%${value.replace(/[%_\\]/g,"\\$&")}%`)).limit(30);
      if (id !== lookupId.current) return;
      if (fallback.error) {
        if (scanned) void playScanTone(false);
        setStatus(fallback.error.message);
        return;
      }
      data = fallback.data.filter((row) => row.code).map((row) => ({
        code: row.code, upc_code: row.upc, display_name: row.description, base_price: row.price == null ? null : String(row.price),
        sale_unit: "PCS", product_type: null, last_modified: null,
      }));
    }
    if (scanned) signalScanResult(data.length > 0);
    if (!data.length) {
      setNotFound(true);
      setStatus(kind === "upc" ? "No se encontró ese UPC. Puedes buscar por nombre." : "No se encontró el producto.");
      if (kind === "upc") { setMode("name"); setTerm(""); }
      return;
    }
    setStatus("");
    if (data.length === 1 && kind !== "name") select(data[0]);
    else setResults(data);
  }

  useLayoutEffect(() => {
    if (!product) return;
    const quantity = dialog.current?.querySelector<HTMLInputElement>("[data-credit-quantity]");
    quantity?.focus();
    quantity?.select();
  }, [product]);

  function select(item: CreditProduct) {
    setNotFound(false);
    flushSync(() => {
      setProduct(item); onSelect(item); setResults([]); setTerm(item.code ?? ""); setMode("code");
    });
    dialog.current?.querySelector<HTMLInputElement>("[data-credit-quantity]")?.focus();
    try { (navigator as Navigator & { virtualKeyboard?: { show(): void } }).virtualKeyboard?.show(); } catch { /* Focus remains on quantity. */ }
  }


  function stopCamera() {
    cameraAttempt.current++;
    camera?.getTracks().forEach((track) => track.stop());
    setCamera(undefined);
    setRequestingCamera(false);
  }

  const showCameraError = (error: unknown) => {
    const reason = (error as Error)?.name;
    setStatus(reason === "NotAllowedError" || reason === "SecurityError"
      ? "Permite la cámara en los ajustes de este sitio. Si abriste EVA dentro de otra app, ábrela en Safari o Chrome."
      : reason === "NotReadableError" || reason === "AbortError"
        ? "La cámara está ocupada o no responde. Cierra otras apps que la usen y vuelve a intentar."
        : "No se pudo iniciar la cámara en vivo. Puedes escanear desde una foto.");
  };

  async function openCamera(deviceId?: string) {
    if (!window.isSecureContext) {
      setStatus("Abre EVA por HTTPS para usar la cámara en vivo. También puedes escanear desde una foto.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("Abre EVA directamente en Safari o Chrome, o escanea desde una foto.");
      return;
    }
    try {
      const Audio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Audio) {
        const context = scanAudio.current ??= new Audio();
        if (context.state !== "running") {
          // Unlock audio in the camera button's gesture, before asking for permission.
          void context.resume().catch(() => {});
          const unlock = context.createBufferSource();
          unlock.buffer = context.createBuffer(1, 1, context.sampleRate);
          unlock.connect(context.destination);
          unlock.onended = () => unlock.disconnect();
          unlock.start();
        }
      }
    } catch {
      // Camera scanning remains available when audio is unavailable.
    }
    stopCamera();
    const attempt = ++cameraAttempt.current;
    setStatus("Solicitando acceso a la cámara trasera…");
    setRequestingCamera(true);
    const request = (video: MediaTrackConstraints = {}) =>
      navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 1920 }, height: { ideal: 1080 }, ...video },
      });
    const unavailable = (error: unknown) =>
      ["OverconstrainedError", "NotFoundError"].includes((error as Error)?.name);
    try {
      // Call getUserMedia from the tap, before loading the barcode reader.
      let stream: MediaStream;
      try {
        stream = await request(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { exact: "environment" } });
      } catch (error) {
        if (attempt !== cameraAttempt.current || deviceId || !unavailable(error)) throw error;
        try {
          stream = await request({ facingMode: { ideal: "environment" } });
        } catch (fallbackError) {
          if (attempt !== cameraAttempt.current || !unavailable(fallbackError)) throw fallbackError;
          stream = await request();
        }
      }
      if (attempt !== cameraAttempt.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      setCamera(stream);
      void navigator.mediaDevices.enumerateDevices?.().then((devices) => {
        if (attempt === cameraAttempt.current) setLenses(devices.filter((device) => device.kind === "videoinput" && device.deviceId));
      }).catch(() => {});

    } catch (error) {
      if (attempt === cameraAttempt.current) showCameraError(error);
    } finally {
      if (attempt === cameraAttempt.current) setRequestingCamera(false);
    }
  }

  useEffect(() => {
    if (!camera) return;
    let current = true;
    let stop: (() => void) | undefined;
    async function start(stream: MediaStream) {
      try {
        const track = stream.getVideoTracks()[0];
        const capabilities = track?.getCapabilities?.() as (MediaTrackCapabilities & { focusMode?: string[] }) | undefined;
        if (capabilities?.focusMode?.includes("continuous")) {
          const focus = { focusMode: "continuous" } as MediaTrackConstraintSet;
          await track.applyConstraints({ advanced: [focus] }).catch(() => {});
        }
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        if (!current || !video.current) return;
        const controls = await new BrowserMultiFormatReader().decodeFromStream(stream, video.current,
          (result, _error, controls) => {
            const value = result?.getText().trim();
            if (!current || !value || !productBarcodePattern.test(value)) return;
            current = false;
            controls.stop();
            stopCamera();
            setMode("upc"); setTerm(value);
            void search("upc", value, true);
          });
        stop = () => controls.stop();
        if (!current) stop();
        else setStatus("Coloca el código completo dentro de la guía horizontal.");
      } catch (error) {
        if (current) {
          stopCamera();
          showCameraError(error);
        }
      }
    }
    void start(camera);
    return () => {
      current = false;
      stop?.();
      camera.getTracks().forEach((track) => track.stop());
    };
  }, [camera]);

  return <dialog className={styles.productDialog} ref={dialog} onCancel={onClose} aria-label="Producto del crédito">
    <header><h3>Producto del crédito</h3><button type="button" className="secondary" aria-label="Cerrar" onClick={onClose}><Icon name="close" /></button></header>
    {camera ? <>
      <div className={styles.scannerFrame}>
        <video ref={video} autoPlay playsInline muted aria-label="Cámara para escanear UPC" />
        <span className={styles.scannerGuide} aria-hidden="true" />
      </div>
      <div className={styles.scannerControls}>
        <button type="button" className="secondary" onClick={() => { stopCamera(); setStatus(""); }}>Cerrar cámara</button>
        {lenses.length > 1 && <label>Cámara<select aria-label="Cambiar lente" value={camera.getVideoTracks()[0]?.getSettings().deviceId ?? ""}
          onChange={(event) => { if (event.target.value) void openCamera(event.target.value); }}>
          <option value="">Seleccionar lente</option>
          {lenses.map(({ deviceId, label }, index) => <option value={deviceId} key={deviceId}>{label || `Cámara ${index + 1}`}</option>)}
        </select></label>}
      </div>
    </> : <button type="button" className="secondary" disabled={requestingCamera} onClick={() => void openCamera()}><Icon name="scan" /> Escanear código de barras</button>}
    <form className={styles.productSearch} onSubmit={(event) => { event.preventDefault(); stopCamera(); void search(mode, term); }}>
      <label>Buscar por<select value={mode} onChange={(event) => {
        lookupId.current++; setMode(event.target.value as typeof mode); setTerm(""); setResults([]); setStatus(""); setNotFound(false);
      }}><option value="code">Código de item</option><option value="upc">UPC</option><option value="name">Nombre</option></select></label>
      <label>{mode === "name" ? "Nombre" : mode === "upc" ? "UPC Code" : "Código de item"}
        <input value={term} maxLength={mode === "code" ? 7 : 100} inputMode={mode === "name" ? "text" : "numeric"} onChange={(event) => {
          lookupId.current++;
          const raw = event.target.value;
          const digits = raw.replace(/\D/g, "").slice(0, 6);
          const deletingDash = term === `${digits}-` && raw === digits;
          setTerm(mode !== "code" ? raw : deletingDash ? digits.slice(0, 1) :
            digits.length < 2 ? digits : `${digits.slice(0, 2)}-${digits.slice(2)}`);
          setNotFound(false); setResults([]); setStatus(""); setProduct(undefined); onSelect(undefined);
        }} /></label>
      <ActionTooltip label="Buscar producto"><button type="submit" aria-label="Buscar producto"><Icon name="search" /><span className={styles.fullTab}>Buscar</span></button></ActionTooltip>
    </form>
    {status && <p role="status" className={notFound ? styles.productMissing : undefined}>{status}</p>}
    {!!results.length && <ul className={styles.productResults}>{results.map((item) => <li key={item.code}>
      <button type="button" className="secondary" onClick={() => select(item)}>{item.display_name || item.code} · {item.code}</button>
    </li>)}</ul>}
    {product && <div className={`${styles.productSummary} ${styles.productFound}`} role="status"><strong>{product.display_name || product.code}</strong>
      <small>{[product.code, product.upc_code, product.sale_unit, product.base_price == null ? "" : `$${product.base_price}`].filter(Boolean).join(" · ")}</small>
    </div>}
    <form onSubmit={(event) => { event.preventDefault(); if (product && classificationReady) onSave(false); }}>
      {product && !classificationReady && <p role="status">La clasificación del catálogo aún no está disponible.</p>}
      <fieldset disabled={!product} onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing || event.repeat || !classificationReady ||
            !(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) return;
        event.preventDefault();
        const form = event.currentTarget.form;
        if (form?.reportValidity()) onSave(true);
      }}>{children}<button type="submit" disabled={!classificationReady}><Icon name="done" /> Guardar producto</button></fieldset>
    </form>
  </dialog>;
}
