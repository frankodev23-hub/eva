"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { usePortalText } from "./account-menu";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "./ui/shadcn/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/shadcn/dialog";
import { Sheet, SheetContent, SheetTitle } from "./ui/shadcn/sheet";
import { useIsMobile } from "./ui/shadcn/use-mobile";

function snapshot(root: HTMLElement) {
  return JSON.stringify([...root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input,select,textarea")]
    .filter((field) => !field.closest("[data-eva-query-controls]"))
    .map((field) => field instanceof HTMLInputElement && (field.type === "checkbox" || field.type === "radio") ? field.checked
      : field instanceof HTMLInputElement && field.type === "file" ? [...(field.files ?? [])].map(({name,size,lastModified}) => [name,size,lastModified])
      : field.value));
}

export function SharedModal({ title, children, onClose, busy = false, guard = false, hideTitle = false, className = "", mobileSheet = false, closeLabel }: {
  title: string; children: ReactNode; onClose: () => void;
  busy?: boolean; guard?: boolean; hideTitle?: boolean; className?: string; mobileSheet?: boolean; closeLabel?: string;
}) {
  const t = usePortalText();
  const isMobile = useIsMobile();
  const root = useRef<HTMLDivElement | null>(null);
  const initial = useRef("");
  const [confirming, setConfirming] = useState(false);
  const markSaved = useCallback(() => { if (root.current) initial.current = snapshot(root.current); }, []);
  const connect = useCallback((element: HTMLDivElement | null) => {
    root.current = element;
    if (!element) return;
    initial.current = snapshot(element);
    element.addEventListener("eva-operation-saved", markSaved);
    return () => element.removeEventListener("eva-operation-saved", markSaved);
  }, [markSaved]);
  function requestClose() {
    if (busy) return;
    if (guard && root.current && initial.current !== snapshot(root.current)) setConfirming(true);
    else onClose();
  }
  return <>
    {isMobile && mobileSheet ? <Sheet open onOpenChange={(open) => { if (!open) requestClose(); }}>
      <SheetContent ref={connect} aria-describedby={undefined} closeLabel={closeLabel ?? t("Cerrar", "Close")}
        className={`eva-shared-modal w-full max-w-none ${className}`}>
        <SheetTitle className={hideTitle ? "sr-only" : undefined}>{title}</SheetTitle>
        {children}
      </SheetContent>
    </Sheet> : <Dialog open onOpenChange={(open) => { if (!open) requestClose(); }}>
      <DialogContent ref={connect} aria-describedby={undefined} closeLabel={closeLabel ?? t("Cerrar", "Close")}
        className={`eva-shared-modal max-h-[calc(100dvh-2rem)] overflow-y-auto ${className}`}>
        <DialogHeader className={hideTitle ? "sr-only" : "pr-8"}>
          <DialogTitle className="text-base">{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>}
    <AlertDialog open={confirming} onOpenChange={setConfirming}>
      <AlertDialogContent className="eva-shared-modal">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Cambios sin guardar", "Unsaved changes")}</AlertDialogTitle>
          <AlertDialogDescription>{t("¿Cerrar el formulario y descartar los cambios?", "Close this form and discard the edits?")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("Cancelar", "Cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={onClose}>{t("Descartar", "Discard")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
