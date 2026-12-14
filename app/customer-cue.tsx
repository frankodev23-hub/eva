import type { ComponentProps, ReactNode } from "react";
import { Icon } from "./eva-icon";

type Glyph = ComponentProps<typeof Icon>["name"];
type Tone = "neutral" | "success" | "warning" | "credit" | "information";

export function CustomerCue({ icon, tone = "neutral", children }: { icon: Glyph; tone?: Tone; children: ReactNode }) {
  return <span className="eva-customer-cue" data-tone={tone}>
    <span className="eva-customer-cue-icon"><Icon name={icon}/></span><span>{children}</span>
  </span>;
}

export function CustomerSummary({ icon, tone, children, amount }: {
  icon: Glyph; tone?: Tone; children: ReactNode; amount?: ReactNode;
}) {
  return <summary className="eva-customer-summary">
    <CustomerCue icon={icon} tone={tone}>{children}</CustomerCue>
    {amount != null && <strong>{amount}</strong>}
    <span className="eva-customer-chevron" aria-hidden="true"><Icon name="chevronDown"/><Icon name="chevronUp"/></span>
  </summary>;
}
