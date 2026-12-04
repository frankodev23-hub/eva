"use client";

import { Icon } from "./eva-icon";
import { NetSuiteLive } from "./netsuite-live";
import { TransactionLookup } from "./transaction-lookup";

export function Billing({ company, user, token, territory, active }: {
  company: { id: string; netsuite_account: string | null };
  user: string;
  token: string;
  active: boolean;
  territory?: string | null;
}) {
  return <section className="card" aria-labelledby="billing-heading">
    {company.netsuite_account === "5616726"
      ? <><TransactionLookup companyId={company.id} kind="invoice" /><NetSuiteLive key={`${company.id}:${user}`} companyId={company.id} user={user} token={token} territory={territory} active={active} /></>
      : <><h2 id="billing-heading"><Icon name="invoice" /> Facturación</h2><p role="status">Configura la cuenta de NetSuite CAD desde Business → Clientes.</p></>}
  </section>;
}
