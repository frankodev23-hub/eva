"use client";

import { useCallback, useEffect, useState } from "react";
import styles from "./credit-workspace.module.css";
import { message, supabase } from "./client";
import { type CreditProduct } from "./credit-product-csv";

type CatalogRow = CreditProduct & { id: number };
const size = 25;

export function CreditProductCatalog({ companyId }: { companyId: string }) {
  const [rows, setRows] = useState<CatalogRow[]>([]);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    let request = supabase!.from("credit_products").select("id,code,display_name,sale_unit,base_price,product_type,last_modified,upc_code", { count: "exact" }).eq("company_id", companyId);
    const filter = query.trim().replace(/[%_\\]/g, "\\$&");
    if (filter) request = request.or(`code.ilike.%${filter.replace(/[(),"]/g, "")}%,display_name.ilike.%${filter.replace(/[(),"]/g, "")}%,upc_code.ilike.%${filter.replace(/[(),"]/g, "")}%`);
    const result = await request.order("code").order("id").range(page * size, page * size + size - 1);
    if (result.error) throw new Error(result.error.message);
    return { rows: result.data as CatalogRow[], total: result.count ?? 0 };
  }, [companyId, query, page]);

  useEffect(() => {
    let current = true;
    void load().then((data) => { if (current) { setRows(data.rows); setTotal(data.total); } })
      .catch((reason) => { if (current) setError(message(reason)); });
    return () => { current = false; };
  }, [load]);

  return <section className={styles.catalog} aria-label="Catálogo de productos">
    <label>Buscar en el catálogo<input value={query} maxLength={100} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label>
    {error && <p role="alert">{error}</p>}
    <div className={styles.catalogCards}><ul>{rows.map((row) => <li key={row.id}><strong>{row.display_name || row.code}</strong><small>{[row.code, row.upc_code && `UPC ${row.upc_code}`, row.sale_unit, row.base_price != null && `$${row.base_price}`].filter(Boolean).join(" · ")}</small></li>)}</ul></div>
    <div className={`table-scroll ${styles.desktop}`}><table>
      <thead><tr>{["Name", "Description", "UPC Code", "Base Price", "Primary Sale Unit", "Type", "Last Modified"].map((field) =>
        <th key={field} scope="col">{field}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}>
        <th scope="row">{row.code}</th><td>{row.display_name}</td><td>{row.upc_code}</td><td>{row.base_price ?? ""}</td>
        <td>{row.sale_unit ?? ""}</td><td>{row.product_type ?? ""}</td><td>{row.last_modified ?? ""}</td>
      </tr>)}</tbody>
    </table></div>
    <div className="row">
      <button type="button" className="secondary" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</button>
      <span>{total ? `${page * size + 1}–${Math.min((page + 1) * size, total)} de ${total}` : "Sin productos"}</span>
      <button type="button" className="secondary" disabled={(page + 1) * size >= total} onClick={() => setPage(page + 1)}>Siguiente</button>
    </div>
  </section>;
}
