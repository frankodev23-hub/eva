"use client";

import { NetSuiteLive } from "./netsuite-live";

export function Billing({ company, token, territory }: {
  company: { id: string; netsuite_account: string | null };
  token: string;
  territory?: string | null;
}) {
  return <section className="card" aria-labelledby="billing-heading">
    <h2 id="billing-heading">Facturación</h2>
    {company.netsuite_account === "5616726"
      ? <NetSuiteLive key={company.id} companyId={company.id} token={token} territory={territory} />
      : <p role="status">Configura la cuenta de NetSuite CAD desde Business → Clientes.</p>}
  </section>;
}
