import { useId, type ReactNode } from "react";

type ChartItem = { label: string; value: number };

export function WorkbenchChart({ title, items, format = String, empty = "Sin datos para estos filtros.", renderLabel, onSelect }: {
  title: string;
  items: ChartItem[];
  format?: (value: number) => string;
  empty?: string;
  renderLabel?: (label: string) => ReactNode;
  onSelect?: (label: string) => void;
}) {
  const id = useId();
  const values = items.filter(({ value }) => Number.isFinite(value));
  const min = values.reduce((lowest, { value }) => Math.min(lowest, value), 0);
  const max = values.reduce((highest, { value }) => Math.max(highest, value), 0);
  const span = max - min || 1;
  const axis = (-min / span) * 100;

  return <figure className="eva-workbench-chart" aria-labelledby={id}>
    <figcaption id={id}>{title}</figcaption>
    {!values.length ? <p className="muted">{empty}</p> : <ul>
      {values.map(({ label, value }, index) => <li key={`${label}-${index}`} title={`${label}: ${format(value)}`}>
        <span>{renderLabel ? renderLabel(label) : onSelect ? <button type="button" className="eva-sales-customer-link" onClick={() => onSelect(label)}>{label}</button> : label}</span>
        <div className="eva-chart-track" aria-hidden="true">
          <i className="eva-chart-axis" style={{ insetInlineStart: `${axis}%` }} />
          <i className="eva-chart-fill" data-negative={value < 0}
            style={{ insetInlineStart: `${axis + (Math.min(value, 0) / span) * 100}%`, width: `${Math.abs(value) / span * 100}%` }} />
        </div>
        <strong>{format(value)}</strong>
      </li>)}
    </ul>}
  </figure>;
}
