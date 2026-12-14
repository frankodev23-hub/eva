"use client";

import { CalendarDays } from "lucide-react";
import { useRef, useState } from "react";
import type { DateRange } from "react-day-picker";
import { enUS, es } from "react-day-picker/locale";
import { usePortalText } from "../account-menu";
import { Button } from "./shadcn/button";
import { Calendar } from "./shadcn/calendar";
import { Input } from "./shadcn/input";
import { Popover, PopoverContent, PopoverTrigger } from "./shadcn/popover";

function localDate(value?: string) { return value ? new Date(value + "T12:00:00") : undefined; }
function dayKey(date?: Date) {
  return date ? [String(date.getFullYear()).padStart(4,"0"),date.getMonth()+1,date.getDate()].map(value=>String(value).padStart(2,"0")).join("-") : "";
}

const calendarSurface = "z-[70] w-auto max-w-[calc(100vw-1rem)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto border-border p-0";

export function DatePicker({ value, onChange, min, max, label, disabled, required, clearable }: {
  value: string; onChange: (date: string) => void; min?: string; max?: string; label: string;
  disabled?: boolean; required?: boolean; clearable?: boolean;
}) {
  const t = usePortalText();
  const [open,setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = localDate(value);
  const bounds = [...(min ? [{ before: localDate(min)! }] : []), ...(max ? [{ after: localDate(max)! }] : [])];
  const formatted = selected && new Intl.DateTimeFormat(t("es-US","en-US"),{dateStyle:"medium"}).format(selected);
  return <Popover open={open} onOpenChange={setOpen} modal>
    {required && <input type="date" className="sr-only" aria-hidden="true" tabIndex={-1} value={value}
      onChange={(event)=>onChange(event.target.value)} required min={min} max={max} disabled={disabled}
      onInvalid={(event)=>{event.preventDefault();trigger.current?.focus();setOpen(true);}} />}
    <PopoverTrigger asChild>
      <Button ref={trigger} type="button" disabled={disabled} variant="outline" size="sm" className="max-w-full min-w-0 border-border" aria-label={formatted ? label + " · " + formatted : label}>
        <CalendarDays /><span className="min-w-0 whitespace-normal text-left">{formatted || label}</span>
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" collisionPadding={8} className={calendarSurface}>
      <Calendar mode="single" locale={t("es","en") === "es" ? es : enUS} autoFocus selected={selected} defaultMonth={selected}
        startMonth={localDate(min)} endMonth={localDate(max)} disabled={bounds} onSelect={(date)=>{
          if (date) { onChange(dayKey(date)); setOpen(false); }
        }} />
      {clearable && value && <div className="flex justify-end border-t border-border p-2">
        <Button type="button" variant="ghost" size="sm" className="border-0 bg-transparent text-foreground" onClick={()=>{onChange("");setOpen(false);}}>
          {t("Limpiar fecha","Clear date")}
        </Button>
      </div>}
    </PopoverContent>
  </Popover>;
}

export function DateTimePicker({ label, name, value = "", onChange, required }: {
  label: string; name?: string; value?: string; onChange?: (value: string)=>void; required?: boolean;
}) {
  const t=usePortalText();
  const [date,setDate]=useState(value.slice(0,10));
  const [time,setTime]=useState(value.slice(11,16));
  const timeInput=useRef<HTMLInputElement>(null);
  const change=(nextDate:string,nextTime:string)=>{
    setDate(nextDate);setTime(nextTime);
    onChange?.(nextDate && nextTime ? nextDate+"T"+nextTime : "");
  };
  return <div className="flex flex-wrap items-center gap-2" role="group" aria-label={label}>
    <DatePicker label={label} value={date} required={required || Boolean(time)} clearable={!required}
      onChange={(next)=>change(next,next ? time : "")} />
    <Input ref={timeInput} type="time" aria-label={t("Hora","Time")} className="w-auto min-w-0" value={time}
      onChange={(event)=>change(date,event.target.value)} required={required || Boolean(date)} />
    {name && <input type="hidden" name={name} value={date && time ? date+"T"+time : ""} />}
  </div>;
}

export function DateRangePicker({ from, to, onApply, min, max, clearable = true }: {
  from: string; to: string; onApply: (from: string,to: string)=>void; min?: string; max?: string; clearable?: boolean;
}) {
  const t = usePortalText();
  const [open,setOpen] = useState(false);
  const [draft,setDraft] = useState<DateRange>();
  const bounds = [...(min ? [{ before: localDate(min)! }] : []), ...(max ? [{ after: localDate(max)! }] : [])];
  const label = [from,to !== from ? to : ""].filter(Boolean).join(" – ") || t("Período","Period");
  return <Popover modal open={open} onOpenChange={(next)=>{
    if (next) setDraft(from || to ? { from: localDate(from),to: localDate(to) } : undefined);
    setOpen(next);
  }}>
    <PopoverTrigger asChild><Button type="button" variant="outline" size="sm" className="max-w-full min-w-0 border-border">
      <CalendarDays /><span className="min-w-0 whitespace-normal text-left">{label}</span>
    </Button></PopoverTrigger>
    <PopoverContent align="start" collisionPadding={8} className={calendarSurface}>
      <Calendar mode="range" locale={t("es","en") === "es" ? es : enUS} autoFocus defaultMonth={localDate(from || to)}
        startMonth={localDate(min)} endMonth={localDate(max)} disabled={bounds} selected={draft} onSelect={setDraft} />
      <div className="flex justify-end gap-2 border-t border-border p-2">
        {clearable && <Button type="button" variant="ghost" size="sm" onClick={()=>{onApply("","");setOpen(false);}}>{t("Limpiar","Clear")}</Button>}
        <Button type="button" size="sm" disabled={!draft?.from} onClick={()=>{
          if (draft?.from) { onApply(dayKey(draft.from),dayKey(draft.to ?? draft.from)); setOpen(false); }
        }}>{t("Aplicar","Apply")}</Button>
      </div>
    </PopoverContent>
  </Popover>;
}
