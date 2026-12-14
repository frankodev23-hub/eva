"use client";

import { createRoot } from "react-dom/client";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "./ui/shadcn/alert-dialog";
import { Toaster } from "./ui/shadcn/sonner";

export function OperationToaster() {
  return <Toaster/>;
}

export function openOperationAlert(title: string, detail: string, acceptLabel: string, cancelLabel: string) {
  const trigger = document.activeElement;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  return new Promise<boolean>((resolve) => {
    let finished = false;
    function finish(value: boolean) {
      if (finished) return;
      finished = true;
      setTimeout(() => {
        root.unmount();
        host.remove();
        if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
        resolve(value);
      }, 0);
    }
    root.render(<AlertDialog open onOpenChange={(open) => { if (!open) finish(false); }}>
      <AlertDialogContent className="eva-operation-alert">
        <AlertDialogHeader><AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{detail}</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction onClick={() => finish(true)}>{acceptLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>);
  });
}
