import type { ReactNode } from "react";
import { Icon } from "./eva-icon";

type IconName = Parameters<typeof Icon>[0]["name"];
export function Loading({ children }: { children: ReactNode }) {
  return <p className="eva-loading" role="status"><Icon name="refresh" />{children}</p>;
}
export function DashboardMetrics({ items }: { items: { label: string; icon: IconName; value: ReactNode }[] }) {
  return <div className="eva-dashboard-metrics">{items.map(({ label, icon, value }) => <div key={label}>
    <span className="metric-icon"><Icon name={icon} /></span><div><span>{label}</span><strong>{value}</strong></div>
  </div>)}</div>;
}
