"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import styles from "./credit-workspace.module.css";
import { message, supabase } from "./client";
import { parseCreditProducts, type CreditProduct } from "./credit-product-csv";

type CatalogRow = CreditProduct & { id: number };
const size = 25;

export function CreditProductCatalog({ companyId, onUpdate }: { companyId: string; onUpdate: () => void }) {
  const [rows, setRows] = useState<CatalogRow[]>([]);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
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

  async function save(products: CreditProduct[], conflictNotice: string) {
    const result = await supabase!.rpc("replace_credit_products", { target_company: companyId, products });
    if (result.error) throw new Error(result.error.message);
    setNotice(`${result.data} productos guardados.${conflictNotice}`);
    onUpdate();
    setPage(0);
    if (page !== 0) return;
    const data = await load();
    setRows(data.rows); setTotal(data.total);
  }

  async function importFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get("csv");
    if (!(file instanceof File) || !file.size) return;
    setBusy(true); setError(""); setNotice("");
    try {
      if (file.size > 10_000_000) throw new Error("El CSV supera 10 MB.");
      const conflicts = new Set<string>();
      const products = parseCreditProducts(await file.text(), (code) => conflicts.add(code));
      const conflictNotice = conflicts.size
        ? ` Se conservó la primera fila de ${conflicts.size} códigos con datos distintos (${[...conflicts].slice(0, 5).join(", ")}${conflicts.size > 5 ? ", …" : ""}).`
        : "";
      if (!window.confirm(`¿Reemplazar el catálogo de esta empresa con ${products.length} productos?${conflictNotice}`)) return;
      await save(products, conflictNotice);
      form.reset();
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  return <section className={styles.catalog} aria-label="Catálogo de productos">
    <form className="row" onSubmit={importFile}>
      <label>Archivo CSV<input type="file" name="csv" accept=".csv,text/csv" required disabled={busy} /></label>
      <button disabled={busy}>Reemplazar catálogo</button>
    </form>
    <p>Carga la exportación completa de NetSuite. Incluye UPC Code como texto para conservar los ceros iniciales. Los códigos ausentes se retirarán del catálogo de esta empresa.</p>
    <label>Buscar en el catálogo<input value={query} maxLength={100} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label>
    {notice && <p role="status">{notice}</p>}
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
