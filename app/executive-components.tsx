import { OpsLoader } from "./ops-loader";
import type { ComponentProps, ReactNode } from "react";
import { Icon } from "./eva-icon";
import { Badge } from "./ui/shadcn/badge";
import { Card } from "./ui/shadcn/card";
import { Skeleton } from "./ui/shadcn/skeleton";
import { Table } from "./ui/shadcn/table";

type Glyph = ComponentProps<typeof Icon>["name"];
type Tone = "info" | "success" | "warning" | "error" | "scheduled" | "working" | "added";

export function PageHeader({ title, actions, level = "h1" }: { title: ReactNode; actions?: ReactNode; level?: "h1" | "h2" | "h3" }) {
  const Heading = level;
  return <header className="executive-page-heading"><Heading>{title}</Heading>{actions && <div>{actions}</div>}</header>;
}

export function MetricCard({ label, icon, value }: { label: string; icon: Glyph; value: ReactNode }) {
  return <div className="executive-metric">
    <dt><span className="executive-metric-icon"><Icon name={icon}/></span><span>{label}</span></dt>
    <dd>{value}</dd>
  </div>;
}

export function MetricLink({ label, icon, value, onClick }: {
  label: string; icon: Glyph; value: ReactNode; onClick: () => void;
}) {
  return <button type="button" className="executive-metric-link" onClick={onClick}>
    <span className="executive-metric-icon"><Icon name={icon}/></span>
    <span className="executive-metric-description"><span>{label}</span><strong>{value}</strong></span>
    <Icon name="right"/>
  </button>;
}

export function StatusBadge({ tone = "info", children }: { tone?: Tone; children: ReactNode }) {
  return <Badge variant="secondary" className="eva-tone executive-status" data-tone={tone}>{children}</Badge>;
}

export function DataTable({ children, mobileRecords = false, label }: { children: ReactNode; mobileRecords?: boolean; label?: string }) {
  return <Table containerProps={{className:"table-scroll executive-data-table",tabIndex:label ? 0 : undefined,
    role:label ? "region" : undefined, "aria-label":label}} className={mobileRecords ? "eva-mobile-records" : undefined}>{children}</Table>;
}

export function CustomerRow(props: ComponentProps<"tr">) {
  return <tr {...props} className={["executive-customer-row", props.className].filter(Boolean).join(" ")}/>;
}

export function DeliveryRow(props: ComponentProps<"li">) {
  return <li {...props} className={["executive-delivery-row", props.className].filter(Boolean).join(" ")}/>;
}

export function ChartCard({ title, actions, children, className }: {
  title: ReactNode; actions?: ReactNode; children: ReactNode; className?: string;
}) {
  return <Card className={["card executive-chart", className].filter(Boolean).join(" ")}>
    <PageHeader level="h2" title={title} actions={actions}/>{children}
  </Card>;
}

export function NotificationCenter({ children, label }: { children: ReactNode; label: string }) {
  return <Card className="card notification-panel executive-notifications" aria-label={label}>{children}</Card>;
}

export function EmptyState({ children, icon = "folder" }: { children: ReactNode; icon?: Glyph }) {
  return <div className="executive-empty" role="status"><Icon name={icon}/><div>{children}</div></div>;
}

export function LoadingSkeleton({ children }: { children: ReactNode }) {
  return <div className="eva-loading executive-loading" role="status"><OpsLoader variant="card">{children}</OpsLoader></div>;
}
