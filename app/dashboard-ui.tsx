import type { ReactNode } from "react";
import { Icon } from "./eva-icon";
import { LoadingSkeleton, MetricCard } from "./executive-components";

type IconName = Parameters<typeof Icon>[0]["name"];
export function Loading({ children }: { children: ReactNode }) {
  return <LoadingSkeleton>{children}</LoadingSkeleton>;
}
export function DashboardMetrics({ items }: { items: { label: string; icon: IconName; value: ReactNode }[] }) {
  return <dl className="executive-metrics">{items.map((item) => <MetricCard key={item.label} {...item}/>)}</dl>;
}
