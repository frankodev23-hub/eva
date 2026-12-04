"use client";

import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "./client";
import { Icon } from "./eva-icon";
import { importProductSalesCsv } from "./product-sales";

export function ProductSalesImport({ companyId }: { companyId: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get("history");
    if (!(file instanceof File) || !file.size) return;
    setBusy(true); setFailed(false); setMessage("Validando CSV…");
    let imported = 0;
    let processed = 0;
    try {
      await importProductSalesCsv(companyId, file, (rows, saved, retry) => {
        processed = rows;
        imported = saved;
        setMessage(retry
          ? `Supabase tardó demasiado. Reintentando con hasta ${retry.toLocaleString()} filas por lote · ${processed.toLocaleString()} filas procesadas…`
          : `Procesadas ${processed.toLocaleString()} filas · ${imported.toLocaleString()} compras nuevas…`);
      });
      setMessage(`${imported.toLocaleString()} compras nuevas de ${processed.toLocaleString()} filas revisadas.`);
      form.reset();
    } catch (error) {
      setFailed(true);
      setMessage(`${error instanceof Error ? error.message : "No se pudo importar."}${imported ? ` Se guardaron ${imported} compras antes del error.` : ""}`);
    } finally { setBusy(false); }
  }

  return <section aria-label="Importar historial de compras">
    <h3>Importar historial de compras</h3>
    <p>Sube el CSV de NetSuite 2869. Las filas ya guardadas se conservan y los duplicados se omiten.</p>
    <form className="stack" onSubmit={upload}>
      <label>Archivo CSV<input name="history" type="file" accept=".csv,.txt,.tsv,text/csv,text/plain,text/tab-separated-values" disabled={busy} required /></label>
      <div><button disabled={busy}><Icon name="plus" /> Importar compras</button></div>
    </form>
    {message && <p role={failed ? "alert" : "status"}>{message}</p>}
  </section>;
}

type Purchase = {
  row_key: string; sale_date: string; invoice: string; code: string; description: string;
  raw_values?: Record<string, string>; quantity: number | null; unit_price: number | null; total: number | null; seller: string;
};
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const size = 25;
const empty = { query: "", from: "", to: "" };

export function CustomerProductSales({ companyId, customerId }: { companyId: string; customerId: string }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState(empty);
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<Purchase[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    setLoading(true); setError(""); setRows([]);
    void supabase!.rpc("read_eva_customer_products", {
      target_company: companyId, target_customer: customerId,
      search_term: filter.query, from_day: filter.from || null, to_day: filter.to || null, page_offset: page * size,
    }).abortSignal(abort.signal).then((result) => {
      if (abort.signal.aborted) return;
      if (result.error) setError(result.error.message);
      else setRows(result.data);
      setLoading(false);
    });
    return () => abort.abort();
  }, [open, companyId, customerId, filter, page]);

  return <details onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Historial de productos comprados</summary>
    <form className="row" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      setFilter({ query: String(data.get("query")).trim(), from: String(data.get("from")), to: String(data.get("to")) });
      setPage(0);
    }}>
      <label>Producto, factura o vendedor<input name="query" type="search" maxLength={160} /></label>
      <label>Desde<input name="from" type="date" /></label><label>Hasta<input name="to" type="date" /></label>
      <button><Icon name="search" /> Filtrar</button>
    </form>
    {loading ? <p role="status">Cargando compras…</p> : error ? <p role="alert">{error}</p> : !rows.length ? <p>Sin compras para estos filtros.</p> :
      <div className="table-scroll"><table>
        <thead><tr>{["Fecha", "Factura", "Código", "Producto", "Cantidad", "Precio unitario", "Total", "Vendedor"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{rows.slice(0,size).map((row) => <tr key={row.row_key}>
          <td>{row.sale_date}</td><td>{row.invoice}</td><td>{row.code}</td><td>{row.description}</td>
          <td>{row.quantity ?? row.raw_values?.quantity ?? "—"}</td><td>{row.unit_price == null ? row.raw_values?.unit_price ?? "—" : dollars.format(row.unit_price)}</td><td>{row.total == null ? row.raw_values?.total ?? "—" : dollars.format(row.total)}</td><td>{row.seller}</td>
        </tr>)}</tbody>
      </table></div>}
    <div className="row">
      <button type="button" className="secondary" disabled={page === 0 || loading} onClick={() => setPage(page - 1)}>Anterior</button>
      <button type="button" className="secondary" disabled={rows.length <= size || loading} onClick={() => setPage(page + 1)}>Siguiente</button>
    </div>
  </details>;
}
