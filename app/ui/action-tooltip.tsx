"use client";

import type { ReactElement, ReactNode } from "react";
import { useSyncExternalStore } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "./shadcn/tooltip";

const touchQuery = "(hover: none) and (pointer: coarse)";
function subscribe(callback: () => void) {
  const media = window.matchMedia(touchQuery);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}
const hasTouchOnly = () => window.matchMedia(touchQuery).matches;
const initialTouch = () => false;

export function ActionTooltip({ children, label }: { children: ReactElement; label: ReactNode }) {
  const touchOnly = useSyncExternalStore(subscribe,hasTouchOnly,initialTouch);
  if (touchOnly || label == null || label === "") return children;
  return <Tooltip>
    <TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent sideOffset={5}>{label}</TooltipContent>
  </Tooltip>;
}
