"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Icon } from "./eva-icon";

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const Installation = createContext<InstallPrompt | null>(null);

export function InstallProvider({ children }: { children: ReactNode }) {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  useEffect(() => {
    function capture(event: Event) {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    }
    const clear = () => setPrompt(null);
    window.addEventListener("beforeinstallprompt", capture);
    window.addEventListener("appinstalled", clear);
    return () => {
      window.removeEventListener("beforeinstallprompt", capture);
      window.removeEventListener("appinstalled", clear);
    };
  }, []);
  return <Installation.Provider value={prompt}>{children}</Installation.Provider>;
}

export function InstallApp({ english }: { english: boolean }) {
  const prompt = useContext(Installation);
  const [help, setHelp] = useState(false);
  const [installed, setInstalled] = useState(false);

  async function install() {
    const standalone = window.matchMedia("(display-mode: standalone)").matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    if (standalone || installed) {
      setInstalled(true);
      setHelp(true);
      return;
    }
    if (prompt) {
      try {
        await prompt.prompt();
        if ((await prompt.userChoice).outcome === "accepted") {
          setInstalled(true);
          setHelp(false);
          return;
        }
      } catch {
        // Show the browser menu instructions if its prompt is unavailable.
      }
    }
    setHelp(!help);
  }

  return <div className="eva-install-app">
    <button type="button" className="secondary" onClick={() => void install()}>
      <Icon name="download" />{english ? "Install Eva Business" : "Instalar Eva Business"}
    </button>
    {help && <p role="status">{installed
      ? english ? "Eva Business is already installed." : "Eva Business ya está instalada."
      : english ? "On iPhone, open Safari → Share → Add to Home Screen. On Android, open the browser menu and choose Install app or Add to Home screen."
        : "En iPhone, abre Safari → Compartir → Añadir a pantalla de inicio. En Android, abre el menú del navegador y elige Instalar aplicación o Añadir a pantalla de inicio."}</p>}
  </div>;
}
