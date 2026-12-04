"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { supabase } from "./client";
import { productBarcodePattern, type CreditProduct } from "./credit-product-csv";
import { Icon } from "./eva-icon";
import styles from "./credit-workspace.module.css";

const fields = "code,upc_code,display_name,sale_unit,base_price,product_type,last_modified";

export function MobileCreditProduct({ companyId, initial, onSelect, onClose, onSave, children }: {
  companyId: string; initial?: CreditProduct; onSelect: (product: CreditProduct | undefined) => void;
  onClose: () => void; onSave: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const lookupId = useRef(0);
  const [camera, setCamera] = useState<MediaStream>();
  const [lenses, setLenses] = useState<MediaDeviceInfo[]>([]);
  const [requestingCamera, setRequestingCamera] = useState(false);
  const cameraAttempt = useRef(0);
  const [readingPhoto, setReadingPhoto] = useState(false);
  const photoRead = useRef(0);
  const [mode, setMode] = useState<"code" | "upc" | "name">("code");
  const [term, setTerm] = useState(initial?.code ?? "");
  const [product, setProduct] = useState(initial);
  const [results, setResults] = useState<CreditProduct[]>([]);
  const [status, setStatus] = useState("");

  useEffect(() => {
    dialog.current?.showModal();
    return () => { lookupId.current++; photoRead.current++; cameraAttempt.current++; };
  }, []);

  async function search(kind: typeof mode, input: string) {
    const value = kind === "upc" ? input.trim().toUpperCase() : input.trim();
    const id = ++lookupId.current;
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
    const { data, error } = await matches.order("code").limit(30);
    if (id !== lookupId.current) return;
    if (error) { setStatus("No se pudo consultar el catálogo. Intenta de nuevo."); return; }
    if (!data.length) {
      setStatus(kind === "upc" ? "No se encontró ese UPC. Puedes buscar por nombre." : "No se encontró el producto.");
      if (kind === "upc") { setMode("name"); setTerm(""); }
      return;
    }
    setStatus("");
    if (data.length === 1 && kind !== "name") select(data[0]);
    else setResults(data);
  }

  function select(item: CreditProduct) {
    setProduct(item); onSelect(item); setResults([]); setTerm(item.code ?? ""); setMode("code");
  }

  async function scanPhoto(file: File) {
    const attempt = ++photoRead.current;
    stopCamera();
    setReadingPhoto(true);
    setStatus("Leyendo código en la foto…");
    const url = URL.createObjectURL(file);
    try {
      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      if (attempt !== photoRead.current) return;
      const result = await new BrowserMultiFormatReader().decodeFromImageUrl(url);
      if (attempt !== photoRead.current) return;
      const value = result.getText().trim();
      if (!productBarcodePattern.test(value)) throw new Error("Código inválido");
      setMode("upc"); setTerm(value);
      await search("upc", value);
    } catch {
      if (attempt === photoRead.current) setStatus("No se pudo leer el código en la foto. Toma otra con el código completo y enfocado.");
    } finally {
      URL.revokeObjectURL(url);
      if (attempt === photoRead.current) setReadingPhoto(false);
    }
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
            void search("upc", value);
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
    </> : <button type="button" className="secondary" disabled={readingPhoto || requestingCamera} onClick={() => void openCamera()}><Icon name="scan" /> Escanear código de barras</button>}
    <div className={styles.scanPhoto}>
      {[true, false].map((capture) => <label key={String(capture)}>
        <Icon name={capture ? "camera" : "image"} /> {capture ? "Tomar foto" : "Elegir foto"}
        <input type="file" accept="image/*" capture={capture ? "environment" : undefined} disabled={readingPhoto}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void scanPhoto(file);
          }} />
      </label>)}
    </div>
    <form className={styles.productSearch} onSubmit={(event) => { event.preventDefault(); stopCamera(); void search(mode, term); }}>
      <label>Buscar por<select value={mode} onChange={(event) => {
        lookupId.current++; setMode(event.target.value as typeof mode); setTerm(""); setResults([]);
      }}><option value="code">Código de item</option><option value="upc">UPC</option><option value="name">Nombre</option></select></label>
      <label>{mode === "name" ? "Nombre" : mode === "upc" ? "UPC Code" : "Código de item"}
        <input value={term} maxLength={100} inputMode="text" onChange={(event) => {
          lookupId.current++; setTerm(event.target.value); setResults([]); setStatus(""); setProduct(undefined); onSelect(undefined);
        }} /></label>
      <button type="submit" disabled={readingPhoto}><Icon name="search" /> Buscar</button>
    </form>
    {status && <p role="status">{status}</p>}
    {!!results.length && <ul className={styles.productResults}>{results.map((item) => <li key={item.code}>
      <button type="button" className="secondary" onClick={() => select(item)}>{item.display_name || item.code} · {item.code}</button>
    </li>)}</ul>}
    {product && <div className={styles.productSummary}><strong>{product.display_name || product.code}</strong>
      <small>{[product.code, product.upc_code, product.sale_unit, product.base_price == null ? "" : `Precio de catálogo $${product.base_price}`].filter(Boolean).join(" · ")}</small>
    </div>}
    <form onSubmit={(event) => { event.preventDefault(); if (product) onSave(); }}>
      <fieldset disabled={!product}>{children}<button type="submit"><Icon name="done" /> Guardar producto</button></fieldset>
    </form>
  </dialog>;
}
