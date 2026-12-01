"use client";

import { Icon } from "./eva-icon";
import { NetSuiteLive } from "./netsuite-live";

export function Billing({ company, token, territory, active }: {
  company: { id: string; netsuite_account: string | null };
  token: string;
  active: boolean;
  territory?: string | null;
}) {
  return <section className="card" aria-labelledby="billing-heading">
    <h2 id="billing-heading"><Icon name="invoice" /> Facturación</h2>
    {company.netsuite_account === "5616726"
      ? <NetSuiteLive key={company.id} companyId={company.id} token={token} territory={territory} active={active} />
      : <p role="status">Configura la cuenta de NetSuite CAD desde Business → Clientes.</p>}
  </section>;
}
