import { X } from "lucide-react";
import { Button } from "./shadcn/button";

export function WindowClose({ label, disabled, className, onClick }: { label: string; disabled?: boolean; className?: string; onClick: () => void }) {
  return <Button type="button" variant="ghost" size="icon" data-slot="window-close" aria-label={label} disabled={disabled} className={className} onClick={onClick}><X /></Button>;
}
