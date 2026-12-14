"use client";

import { useRef, type ComponentProps, type ReactNode } from "react";
import { usePortalText } from "./account-menu";
import { Icon } from "./eva-icon";
import { MetricCard } from "./executive-components";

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
  const input = useRef<HTMLInputElement>(null);
  return <div className="eva-dense-date">
    <button type="button" className="secondary eva-dense-icon" aria-label={t("Fecha anterior","Previous date")} onClick={() => onStep(-1)}><Icon name="left"/></button>
    {dateTrigger ?? <input ref={input} type="date" aria-label={t("Fecha seleccionada","Selected date")} value={day}
      onChange={(event) => { if (event.target.value) onChange(event.target.value); }}
      onClick={() => { if (input.current?.showPicker) { try { input.current.showPicker(); } catch { /* Native input remains available. */ } } }} />}
    <button type="button" className="secondary eva-dense-icon" aria-label={t("Fecha siguiente","Next date")} onClick={() => onStep(1)}><Icon name="right"/></button>
    {children}
  </div>;
}

export { DateNavigator as CompactDateNavigation };
