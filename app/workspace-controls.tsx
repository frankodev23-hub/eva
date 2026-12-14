"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import { format } from "date-fns";
import { enUS, es } from "date-fns/locale";
import { usePortalText } from "./account-menu";
import { Icon } from "./eva-icon";
import { MetricCard } from "./executive-components";
import { Button } from "./ui/shadcn/button";
import { Calendar } from "./ui/shadcn/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/shadcn/popover";

export function CompactMetrics({ items }: { items: {
  label: string; value: ReactNode; icon: ComponentProps<typeof Icon>["name"];
}[] }) {
  return <dl className="eva-dense-metrics">{items.map((item) => <MetricCard key={item.label} {...item}/>)}</dl>;
}

export function DateNavigator({ day, onChange, onStep, dateTrigger, children }: {
  day: string; onChange: (day: string) => void; onStep: (direction: number) => void;
  dateTrigger?: ReactNode; children?: ReactNode;
}) {
  const t = usePortalText();
  const [open, setOpen] = useState(false);
  const selected = new Date(day + "T12:00:00");
  return <div className="eva-dense-date">
    <Button type="button" variant="ghost" size="icon-sm" aria-label={t("Fecha anterior","Previous date")} onClick={() => onStep(-1)}><Icon name="left"/></Button>
    {dateTrigger ?? <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button type="button" variant="outline" size="sm" aria-label={t("Fecha seleccionada","Selected date")}>
        <Icon name="calendar"/>{new Intl.DateTimeFormat(t("es-US","en-US"),{ dateStyle:"medium" }).format(selected)}
      </Button></PopoverTrigger>
      <PopoverContent align="start" className="eva-calendar-popover w-auto p-0">
        <Calendar mode="single" selected={selected} defaultMonth={selected} locale={t("es","en")==="es" ? es : enUS}
          onSelect={(value) => { if (value) { onChange(format(value,"yyyy-MM-dd")); setOpen(false); } }}/>
      </PopoverContent>
    </Popover>}
    <Button type="button" variant="ghost" size="icon-sm" aria-label={t("Fecha siguiente","Next date")} onClick={() => onStep(1)}><Icon name="right"/></Button>
    {children}
  </div>;
}

export { DateNavigator as CompactDateNavigation };
