"use client";

import { useEffect } from "react";
import { confirmOperation } from "./operation-feedback";

export function DialogDismissal() {
  useEffect(() => {
    const baselines = new WeakMap<HTMLDialogElement, string>();
    const allowClose = new WeakSet<HTMLDialogElement>();
    const openDialogs: HTMLDialogElement[] = [];
    let pointerDialog: HTMLDialogElement | undefined;

    function topDialog() {
      return [...openDialogs].reverse().find((dialog) => dialog.open && dialog.isConnected);
    }

    function updateDialogs(records: MutationRecord[]) {
      for (const record of records) {
        const dialog = record.target;
        if (!(dialog instanceof HTMLDialogElement)) continue;
        const index = openDialogs.indexOf(dialog);
        if (!dialog.open) {
          if (index >= 0) openDialogs.splice(index, 1);
          baselines.delete(dialog);
        } else if (index < 0) {
          openDialogs.push(dialog);
          baselines.set(dialog, snapshot(dialog));
        }
      }
      for (let index = openDialogs.length - 1; index >= 0; index--) {
        if (!openDialogs[index].isConnected) openDialogs.splice(index, 1);
      }
    }

    function snapshot(dialog: HTMLDialogElement) {
      return JSON.stringify([...dialog.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea")]
        .filter((field) => !field.closest("[data-eva-query-controls]"))
        .map((field) => field instanceof HTMLInputElement && (field.type === "checkbox" || field.type === "radio") ? field.checked
          : field instanceof HTMLInputElement && field.type === "file" ? [...(field.files ?? [])].map((file) => [file.name, file.size, file.lastModified])
          : field.value));
    }

    function shouldConfirm(dialog: HTMLDialogElement) {
      return baselines.has(dialog) && !allowClose.has(dialog) && !dialog.hasAttribute("data-keep-draft")
        && !dialog.hasAttribute("data-discard-without-confirmation") && baselines.get(dialog) !== snapshot(dialog);
    }

    async function confirmDiscard(dialog: HTMLDialogElement, close: () => void) {
      const english = document.documentElement.lang === "en";
      if (!await confirmOperation(english ? "Unsaved changes" : "Cambios sin guardar",
        english ? "Close this form and discard the edits?" : "¿Cerrar el formulario y descartar los cambios?",
        english ? "Discard" : "Descartar") || !dialog.open) return;
      allowClose.add(dialog);
      try { close(); } finally { allowClose.delete(dialog); }
    }

    function markSaved(event: Event) {
      const dialog = event.target instanceof Element ? event.target.closest("dialog") : null;
      if (dialog) baselines.set(dialog, snapshot(dialog));
    }

    function outside(dialog: HTMLDialogElement, event: MouseEvent) {
      if (event.target instanceof Node && event.target !== dialog && dialog.contains(event.target)) return false;
      const bounds = dialog.getBoundingClientRect();
      return event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom;
    }

    function requestClose(dialog: HTMLDialogElement) {
      if (typeof dialog.requestClose === "function") dialog.requestClose();
      else if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
    }

    function onPointerDown(event: PointerEvent) {
      const dialog = topDialog();
      pointerDialog = dialog && outside(dialog, event) ? dialog : undefined;
    }

    function onClick(event: MouseEvent) {
      for (const menu of document.querySelectorAll<HTMLDetailsElement>("details.route-history-menu[open]")) {
        if (event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
      }
      const dialog = topDialog();
      if (!dialog) return;
      if (pointerDialog === dialog && outside(dialog, event)) {
        pointerDialog = undefined;
        event.preventDefault();
        event.stopPropagation();
        requestClose(dialog);
        return;
      }
      pointerDialog = undefined;
      const button = event.target instanceof Element ? event.target.closest("button") : null;
      if (!button || !dialog.contains(button)) return;
      const label = button.getAttribute("aria-label") || button.textContent?.trim() || button.title;
      if (/^(cerrar(?: ficha)?|close|cancelar|cancel|volver|back)$/i.test(label) && shouldConfirm(dialog)) {
        event.preventDefault();
        event.stopPropagation();
        void confirmDiscard(dialog, () => button.click());
      }
    }

    function onCancel(event: Event) {
      if (event.target instanceof HTMLDialogElement && shouldConfirm(event.target)) {
        const dialog = event.target;
        event.preventDefault();
        event.stopPropagation();
        void confirmDiscard(dialog, () => requestClose(dialog));
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      const dialog = topDialog();
      if (event.key === "Escape" && dialog && !dialog.matches(":modal")) {
        event.preventDefault();
        event.stopPropagation();
        requestClose(dialog);
      }
    }

    const observer = new MutationObserver(updateDialogs);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
    openDialogs.push(...document.querySelectorAll<HTMLDialogElement>("dialog[open]"));
    for (const dialog of openDialogs) baselines.set(dialog, snapshot(dialog));
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("cancel", onCancel, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("eva-operation-saved", markSaved, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("cancel", onCancel, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("eva-operation-saved", markSaved, true);
    };
  }, []);
  return null;
}
