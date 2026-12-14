"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { ComponentProps } from "react";
import { X } from "lucide-react";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogTitle = DialogPrimitive.Title;

export function DialogContent({ children, className, closeLabel, ...props }:
  ComponentProps<typeof DialogPrimitive.Content> & { closeLabel: string }) {
  return <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className="ui-dialog-overlay"/>
    <DialogPrimitive.Content {...props} aria-describedby={props["aria-describedby"]}
      className={["ui-dialog-content", className].filter(Boolean).join(" ")}>
      {children}
      <DialogPrimitive.Close className="ui-dialog-close secondary" aria-label={closeLabel}>
        <X aria-hidden="true" size={17}/>
      </DialogPrimitive.Close>
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>;
}
