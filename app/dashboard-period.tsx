import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { usePortalText } from "./account-menu";
export function DashboardPeriod({ value, onChange, disabled, compact }: {
  value: string; onChange: (value: string) => void; disabled?: boolean; compact?: boolean;
}) {
  const t = usePortalText();
  const now = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "America/New_York" }).format(new Date()).slice(0, 7);
  const [year, month] = value.split("-");
  const [currentYear, currentMonth] = now.split("-");
  const format = new Intl.DateTimeFormat(t("es", "en"), { month: "long", timeZone: "UTC" });
  const years = Array.from({ length: Number(currentYear) - 2019 }, (_, index) => String(Number(currentYear) - index));
  const months = Array.from({ length: year === currentYear ? Number(currentMonth) : 12 }, (_, index) => ({
    value: String(index+1).padStart(2, "0"), label: format.format(new Date(Date.UTC(2020,index,1))),
  }));
  const changeYear = (selected: string) => onChange(`${selected}-${selected === currentYear && month > currentMonth ? currentMonth : month}`);
  if (compact) return <>
    <div className="grid gap-1 text-xs"><span>{t("Año","Year")}</span>
      <Select value={year} disabled={disabled} onValueChange={changeYear}>
        <SelectTrigger aria-label={t("Año","Year")}><SelectValue /></SelectTrigger>
        <SelectContent>{years.map(item=><SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
      </Select>
    </div>
    <div className="grid gap-1 text-xs"><span>{t("Mes","Month")}</span>
      <Select value={month} disabled={disabled} onValueChange={item=>onChange(`${year}-${item}`)}>
        <SelectTrigger aria-label={t("Mes","Month")}><SelectValue /></SelectTrigger>
        <SelectContent>{months.map(item=><SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  </>;
  return <>
    <label>{t("Año","Year")}<select value={year} disabled={disabled} onChange={event=>changeYear(event.target.value)}>
      {years.map(item=><option key={item}>{item}</option>)}</select></label>
    <label>{t("Mes","Month")}<select value={month} disabled={disabled} onChange={event=>onChange(`${year}-${event.target.value}`)}>
      {months.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
  </>;
}
