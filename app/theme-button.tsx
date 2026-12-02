"use client";

import { useSyncExternalStore } from "react";
import { Icon } from "./eva-icon";

const themeKey = "eva:theme";
const themeEvent = "eva-theme-change";

function subscribe(onChange: () => void) {
  window.addEventListener(themeEvent, onChange);
  window.addEventListener("storage", onChange);
  const preference = window.matchMedia("(prefers-color-scheme: dark)");
  preference.addEventListener("change", onChange);
  return () => {
    window.removeEventListener(themeEvent, onChange);
    window.removeEventListener("storage", onChange);
    preference.removeEventListener("change", onChange);
  };
}

function isDark() {
  return document.documentElement.dataset.theme === "dark" ||
    (!document.documentElement.dataset.theme && window.matchMedia("(prefers-color-scheme: dark)").matches);
}

export function ThemeButton() {
  const dark = useSyncExternalStore(subscribe, isDark, () => false);
  const label = dark ? "Activar tema claro" : "Activar tema oscuro";
  return <button className="secondary theme-toggle" type="button" aria-label={label} title={label}
    onClick={() => {
      const theme = isDark() ? "light" : "dark";
      document.documentElement.dataset.theme = theme;
      try { window.localStorage.setItem(themeKey, theme); } catch { /* Apply for the current page. */ }
      window.dispatchEvent(new Event(themeEvent));
    }}>
    <Icon name={dark ? "sun" : "moon"} />
  </button>;
}
