"use client";

import { ActionTooltip } from "./ui/action-tooltip";
import { useSyncExternalStore } from "react";
import { Icon } from "./eva-icon";
import { Button } from "./ui/shadcn/button";

const themeEvent = "eva-theme-change";

function subscribe(onChange: () => void) {
  window.addEventListener(themeEvent, onChange);
  const preference = window.matchMedia("(prefers-color-scheme: dark)");
  preference.addEventListener("change", onChange);
  return () => {
    window.removeEventListener(themeEvent, onChange);
    preference.removeEventListener("change", onChange);
  };
}

function isDark() {
  return document.documentElement.dataset.theme === "dark" ||
    (document.documentElement.dataset.theme === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches);
}

export function ThemeButton({ portal = false }: { portal?: boolean }) {
  const dark = useSyncExternalStore(subscribe, isDark, () => false);
  const label = dark ? "Activar tema claro" : "Activar tema oscuro";
  function toggle() {
    document.documentElement.dataset.theme = isDark() ? "light" : "dark";
    window.dispatchEvent(new Event(themeEvent));
  }
  const icon = <Icon name={dark ? "sun" : "moon"}/>;
  return portal
    ? <ActionTooltip label={label}><Button variant="ghost" size="icon" type="button" aria-label={label} onClick={toggle}>{icon}</Button></ActionTooltip>
    : <ActionTooltip label={label}><button className="secondary theme-toggle" type="button" aria-label={label} onClick={toggle}>{icon}</button></ActionTooltip>;
}
