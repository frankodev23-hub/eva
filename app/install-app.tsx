"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Icon } from "./eva-icon";
import { DropdownMenuItem } from "./ui/shadcn/dropdown-menu";

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const Installation = createContext<{ prompt: InstallPrompt | null; standalone: boolean; platform: "ios" | "android" | "desktop" }>({
  prompt: null, standalone: false, platform: "desktop",
});

export function InstallProvider({ children }: { children: ReactNode }) {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [standalone, setStandalone] = useState(false);
  const [platform, setPlatform] = useState<"ios" | "android" | "desktop">("desktop");
  useEffect(() => {
    const modes = ["standalone", "minimal-ui", "window-controls-overlay"].map((mode) => matchMedia(`(display-mode: ${mode})`));
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    setPlatform(ios ? "ios" : /Android/.test(navigator.userAgent) ? "android" : "desktop");
    const refresh = () => {
      const installed = modes.some((mode) => mode.matches) || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
      setStandalone(installed);
      if (installed) setPrompt(null);
    };
    function capture(event: Event) {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    }
    const clear = () => { setPrompt(null); refresh(); };
    refresh();
    if (process.env.NODE_ENV === "production" && window.isSecureContext && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/eva-sw.js").catch(() => undefined);
    }
    modes.forEach((mode) => mode.addEventListener("change", refresh));
    window.addEventListener("pageshow", refresh);
    window.addEventListener("beforeinstallprompt", capture);
    window.addEventListener("appinstalled", clear);
    return () => {
      window.removeEventListener("beforeinstallprompt", capture);
      window.removeEventListener("appinstalled", clear);
      window.removeEventListener("pageshow", refresh);
      modes.forEach((mode) => mode.removeEventListener("change", refresh));
    };
  }, []);
  return <Installation.Provider value={{ prompt, standalone, platform }}>{children}</Installation.Provider>;
}

export function InstallApp({ english }: { english: boolean }) {
  const { prompt, standalone, platform } = useContext(Installation);
  const [help, setHelp] = useState(false);
  const [accepted, setAccepted] = useState(false);

  async function install() {
    if (prompt) {
      try {
        await prompt.prompt();
        if ((await prompt.userChoice).outcome === "accepted") {
          setAccepted(true);
          setHelp(false);
          return;
        }
      } catch {
        // Show the browser menu instructions if its prompt is unavailable.
      }
    }
    setHelp(!help);
  }

  if (standalone || accepted) return null;
  return <div className="eva-install-app">
    <DropdownMenuItem onSelect={(event) => { event.preventDefault(); void install(); }}>
      <Icon name="download" />{english ? "Install Eva Business" : "Instalar Eva Business"}
    </DropdownMenuItem>
    {help && <p role="status">{platform === "ios"
      ? english ? "In Safari, choose Share → Add to Home Screen." : "En Safari, elige Compartir → Añadir a pantalla de inicio."
      : platform === "android"
        ? english ? "Open the browser menu and choose Install app or Add to Home screen." : "Abre el menú del navegador y elige Instalar aplicación o Añadir a pantalla de inicio."
        : english ? "Use the install icon in the address bar or look for Install this site as an app in the browser menu."
          : "Usa el icono de instalación de la barra de direcciones o busca Instalar este sitio como aplicación en el menú del navegador."}</p>}
  </div>;
}
