import type { ButtonHTMLAttributes } from "react";

export function InternalTab({ active, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { active: boolean }) {
  return <button {...props} type="button" className={["secondary", "eva-internal-tab", className].filter(Boolean).join(" ")}
    aria-current={active ? "page" : undefined} />;
}
