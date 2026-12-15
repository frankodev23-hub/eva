import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { usePortalText } from "./account-menu";

export type CustomerStatus = "active" | "inactive" | "all";
export function matchesCustomerStatus(route:unknown,status:CustomerStatus) {
  const inactive = ["inactiva","inactivo-fd"].includes(String(route??"").trim().toLowerCase().replace(/\s*-\s*/g,"-"));
  return status==="all" || inactive===(status==="inactive");
}

export function CustomerStatusFilter({value,onChange}:{value:CustomerStatus;onChange:(status:CustomerStatus)=>void}) {
  const t=usePortalText();
  return <div className="grid gap-1 text-xs"><span>{t("Estado del cliente","Customer status")}</span>
    <Select value={value} onValueChange={next=>onChange(next as CustomerStatus)}>
      <SelectTrigger aria-label={t("Estado del cliente","Customer status")}><SelectValue/></SelectTrigger>
      <SelectContent><SelectItem value="active">{t("Activos","Active")}</SelectItem>
        <SelectItem value="inactive">{t("Inactivos","Inactive")}</SelectItem>
        <SelectItem value="all">{t("Todos","All")}</SelectItem></SelectContent>
    </Select>
  </div>;
}
