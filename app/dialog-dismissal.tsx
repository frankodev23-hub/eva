"use client";

import { useEffect } from "react";

export function DialogDismissal() {
  useEffect(() => {
    const edited = new WeakSet<HTMLDialogElement>();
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
          edited.delete(dialog);
        } else if (index < 0) {
          openDialogs.push(dialog);
        }
      }
      for (let index = openDialogs.length - 1; index >= 0; index--) {
        if (!openDialogs[index].isConnected) openDialogs.splice(index, 1);
      }
    }

    function canDiscard(dialog: HTMLDialogElement) {
      const english = document.documentElement.lang === "en";
      return dialog.hasAttribute("data-keep-draft") || dialog.hasAttribute("data-discard-without-confirmation") || !edited.has(dialog) ||
        window.confirm(english ? "Discard unsaved changes?" : "Se perderán los cambios sin guardar. ¿Quieres cerrar la ventana?");
    }

    function markEdited(event: Event) {
      const control = event.target;
      if (!(control instanceof HTMLElement) || !control.matches("input, textarea, select, [contenteditable]")) return;
      const dialog = control.closest("dialog");
      if (dialog) edited.add(dialog);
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
      if (/^(cerrar(?: ficha)?|close|cancelar|cancel|volver|back)$/i.test(label) && !canDiscard(dialog)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    function onCancel(event: Event) {
      if (event.target instanceof HTMLDialogElement && !canDiscard(event.target)) {
        event.preventDefault();
        event.stopPropagation();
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
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("cancel", onCancel, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("input", markEdited, true);
    document.addEventListener("change", markEdited, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("cancel", onCancel, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("input", markEdited, true);
      document.removeEventListener("change", markEdited, true);
    };
  }, []);
  return null;
}
