import { usePortalText } from "./account-menu";
export function DashboardPeriod({ value, onChange, disabled }: {
  value: string; onChange: (value: string) => void; disabled?: boolean;
}) {
  const t = usePortalText();
  const now = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "America/New_York" }).format(new Date()).slice(0, 7);
  const [year, month] = value.split("-");
  const [currentYear, currentMonth] = now.split("-");
  const format = new Intl.DateTimeFormat(t("es", "en"), { month: "long", timeZone: "UTC" });
  return <>
    <label>{t("Año", "Year")}<select value={year} disabled={disabled} onChange={(event) => {
      const selected = event.target.value;
      onChange(`${selected}-${selected === currentYear && month > currentMonth ? currentMonth : month}`);
    }}>{Array.from({ length: Number(currentYear) - 1899 }, (_, index) => Number(currentYear) - index)
      .map((item) => <option key={item}>{item}</option>)}</select></label>
    <label>{t("Mes", "Month")}<select value={month} disabled={disabled} onChange={(event) => onChange(`${year}-${event.target.value}`)}>
      {Array.from({ length: year === currentYear ? Number(currentMonth) : 12 }, (_, index) =>
        <option key={index} value={String(index + 1).padStart(2, "0")}>{format.format(new Date(Date.UTC(2020, index, 1)))}</option>)}
    </select></label>
  </>;
}
