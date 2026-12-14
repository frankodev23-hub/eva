import type { ComponentProps, ReactNode } from "react";
import { Icon } from "./eva-icon";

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
  return <span className="eva-status-tag eva-tone executive-status" data-tone={tone}>{children}</span>;
}

export function DataTable({ children, mobileRecords = false, label }: { children: ReactNode; mobileRecords?: boolean; label?: string }) {
  return <div className="table-scroll executive-data-table" tabIndex={label ? 0 : undefined}
    role={label ? "region" : undefined} aria-label={label}>
    <table className={mobileRecords ? "eva-mobile-records" : undefined}>{children}</table>
  </div>;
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
  return <section className={["card executive-chart", className].filter(Boolean).join(" ")}>
    <PageHeader level="h2" title={title} actions={actions}/>{children}
  </section>;
}

export function Dialog({ className, ...props }: ComponentProps<"dialog">) {
  return <dialog {...props} className={["eva-profile-dialog executive-dialog", className].filter(Boolean).join(" ")}/>;
}

export function FilterDrawer(props: ComponentProps<"dialog">) {
  return <Dialog {...props} data-discard-without-confirmation className={["executive-filter-drawer",props.className].filter(Boolean).join(" ")}/>;
}

export function NotificationCenter({ children, label }: { children: ReactNode; label: string }) {
  return <section className="card notification-panel executive-notifications" aria-label={label}>{children}</section>;
}

export function EmptyState({ children, icon = "folder" }: { children: ReactNode; icon?: Glyph }) {
  return <div className="executive-empty" role="status"><Icon name={icon}/><div>{children}</div></div>;
}

export function LoadingSkeleton({ children }: { children: ReactNode }) {
  return <p className="eva-loading executive-loading" role="status"><i aria-hidden="true"/>{children}</p>;
}
