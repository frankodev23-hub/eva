"use client";
import { ActionTooltip } from "./ui/action-tooltip";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { CustomerDialog, type Customer } from "./customer-catalog";
import { supabase } from "./client";
import { Button } from "./ui/shadcn/button";
import { ExternalLink } from "lucide-react";
const Context = createContext<(name: string) => void>(() => {});

export function SalesCustomerLink({ name }: { name: string }) {
  const open = useContext(Context);
  return name ? <ActionTooltip label="Abrir ficha del cliente en EVA"><Button type="button" variant="link" className="h-auto! min-h-0! min-w-0 max-w-full whitespace-normal! [overflow-wrap:anywhere] p-0! text-left justify-start! leading-snug"
    onClick={() => open(name)}>{name}<ExternalLink aria-hidden="true"/></Button></ActionTooltip> : <>—</>;
}
export function SalesCustomerProvider({ companyId, account, personal, children }: { companyId: string; account: string | null; personal: boolean; children: ReactNode }) {
  const [name, setName] = useState("");
  const [detail, setDetail] = useState<Customer>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!name) return;
    const controller = new AbortController();
    setError("");
    void (async () => {
      try {
        const result = await supabase!.rpc("resolve_sales_customer", { target_company: companyId, customer_name: name }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (result.error) throw new Error(result.error.message);
        const rows = (result.data ?? []) as Customer[];
        if (rows.length !== 1) throw new Error(rows.length ? "Nombre ambiguo: abre el cliente desde el catálogo." : "No se encontró una ficha accesible.");
        setDetail(rows[0]); setName("");
      } catch (reason) { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason)); }
    })();
    return () => controller.abort();
  }, [name, companyId]);
  return <Context.Provider value={(value) => { setError(""); setName(value); }}>{children}
    {name && <div className="eva-sales-customer-status" role={error ? "alert" : "status"}>{error || "Abriendo ficha…"} <button type="button" className="secondary" onClick={() => setName("")}>Cerrar</button></div>}
    {detail && <CustomerDialog key={detail.internal_id} customer={detail} companyId={companyId} account={account} sellerView={personal} internalOnly={personal} showHistory onClose={() => setDetail(undefined)} />}
  </Context.Provider>;
}
