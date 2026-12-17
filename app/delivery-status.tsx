"use client";

import { usePortalText } from "./account-menu";
import { ActionTooltip } from "./ui/action-tooltip";
import { Button } from "./ui/shadcn/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/shadcn/popover";

const states: Record<string, [string, string, string]> = {
  pending: ["Pendiente", "Pending", "bg-orange-600"],
  scheduled: ["Programada", "Scheduled", "bg-violet-600"],
  delivered: ["Entregada", "Delivered", "bg-green-600"],
  partial: ["Entrega parcial", "Partial delivery", "bg-blue-600"],
  failed: ["No entregada", "Failed delivery", "bg-red-600"],
  issue: ["Incidencia", "Incident", "bg-red-600"],
  cancelled: ["Cancelada", "Cancelled", "bg-slate-500"],
  rescheduled: ["Reprogramada", "Rescheduled", "bg-violet-600"],
  en_route: ["En camino", "En route", "bg-teal-600"],
  arrived: ["En el cliente", "At customer", "bg-teal-600"],
};

export function useDeliveryStatusLabel(state: string) {
  const t = usePortalText();
  const [es,en]=states[state]??[state,state];
  return t(es,en);
}

export function DeliveryStatus({ state, label, expanded=false }: { state: string; label?: string; expanded?:boolean }) {
  const t = usePortalText();
  const [es, en, color] = states[state] ?? [state, state, "bg-slate-500"];
  const description = label || t(es, en);
  return <Popover>
    <ActionTooltip label={description}>
      <PopoverTrigger asChild>
        <Button type="button" data-delivery-status variant="ghost" size="icon" className="ml-auto size-11 shrink-0 cursor-pointer" aria-label={description}>
          <span aria-hidden="true" className={`block size-3 rounded-full ${color}`} />{expanded&&description}
        </Button>
      </PopoverTrigger>
    </ActionTooltip>
    <PopoverContent align="end" className="w-auto px-3 py-2 text-sm">{description}</PopoverContent>
  </Popover>;
}
