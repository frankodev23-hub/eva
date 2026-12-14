"use client";

import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "./client";
import { Icon } from "./eva-icon";
import { CustomerSummary } from "./customer-cue";
import { importProductSalesCsv } from "./product-sales";

export function ProductSalesImport({ companyId }: { companyId: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const file = fields.get("history");
    const startRow = Number(fields.get("start_row"));
    if (!(file instanceof File) || !file.size) return;
    if (!Number.isSafeInteger(startRow) || startRow < 1) {
      setFailed(true); setMessage("Indica una fila de datos inicial válida.");
      return;
    }
    setBusy(true); setFailed(false);
    setMessage(startRow === 1 ? "Validando CSV…" : `Localizando la fila de datos ${startRow.toLocaleString()}…`);
    let imported = 0;
    let processed = 0;
    try {
      await importProductSalesCsv(companyId, file, (rows, saved, retry) => {
        processed = rows;
        imported = saved;
        const lastRow = startRow + processed - 1;
        const position = processed
          ? `Última fila de datos procesada: ${lastRow.toLocaleString()}`
          : `Fila inicial de datos: ${startRow.toLocaleString()}`;
        const counts = `${processed.toLocaleString()} filas en este intento · ${imported.toLocaleString()} compras nuevas`;
        setMessage(retry
          ? `${position} · ${counts}. Reintentando con hasta ${retry.toLocaleString()} filas por lote…`
          : `${position} · ${counts}…`);
      }, undefined, startRow);
      setMessage(`Filas de datos ${startRow.toLocaleString()} a ${(startRow + processed - 1).toLocaleString()} completadas · ${imported.toLocaleString()} compras nuevas.`);
      form.reset();
    } catch (error) {
      setFailed(true);
      setMessage(`${error instanceof Error ? error.message : "No se pudo importar."}${processed
        ? ` Se procesaron ${processed.toLocaleString()} filas. Reanuda desde la fila ${(startRow + processed).toLocaleString()}.` : ""}`);
    } finally { setBusy(false); }
  }

  return <section aria-label="Importar historial de compras">
    <h3>Importar historial de compras</h3>
    <p>Sube el CSV de NetSuite 2869. Las filas ya guardadas se conservan y los duplicados se omiten.</p>
    <form className="stack" onSubmit={upload}>
      <label>Archivo CSV<input name="history" type="file" accept=".csv,.txt,.tsv,text/csv,text/plain,text/tab-separated-values" disabled={busy} required /></label>
      <label>Empezar en la fila de datos<input name="start_row" type="number" inputMode="numeric" defaultValue={1}
        min={1} step={1} disabled={busy} required /></label>
      <small>La fila 1 es el primer registro después del encabezado. Usa el mismo CSV al reanudar.</small>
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

export function CustomerCommercialToday({ companyId, customerId }: { companyId: string; customerId: string }) {
  const [sale, setSale] = useState<{ day: string; count: number; cents: number;
    sync: {baseline_day: string | null; current_covered?: boolean} | null } | null>();
  const [latest, setLatest] = useState<{ number: string; date: string; amount: number | null }>();
  const needsHistory = sale !== undefined && !sale?.count && !sale?.sync?.current_covered;
  useEffect(() => {
    if (!supabase) return;
    const client = supabase;
    const abort = new AbortController();
    async function refresh() {
      if (document.hidden) return;
      const { data, error } = await client.rpc("eva_customer_sales_today", {
        target_company: companyId, target_customer: customerId,
      }).abortSignal(abort.signal);
      if (!abort.signal.aborted) setSale(error ? null : data ?? null);
    }
    void refresh();
    const timer = window.setInterval(refresh, 30_000);
    return () => { abort.abort(); window.clearInterval(timer); };
  }, [companyId, customerId]);
  useEffect(() => {
    if (!needsHistory || !supabase) return;
    const controller = new AbortController();
    void supabase.rpc("eva_customer_document_history", {
      c: companyId, k: customerId, kind: "invoice", first_day: null, last_day: null, page: 0,
    }).abortSignal(controller.signal).then(({ data, error }) => {
      if (!controller.signal.aborted && !error) setLatest(data?.[0]?.document);
    });
    return () => controller.abort();
  }, [companyId, customerId, needsHistory]);
  return <section className="card" aria-label="Facturación comercial del día">
    <h3>Facturación comercial del día</h3>
    {sale === undefined ? <small role="status">Consultando actividad…</small> : !sale ? <small>No se pudo consultar la actividad del día.</small> :
      sale.count || sale.sync?.current_covered ? <p><strong>{dollars.format(sale.cents / 100)}</strong> · {sale.count} {sale.count === 1 ? "factura" : "facturas"}</p>
        : <small>Sin actividad disponible hoy. Puedes consultar facturas de otras fechas en el historial.</small>}
    {needsHistory && latest && <p><strong>Última factura disponible</strong> · {latest.number} · {latest.date}
      {latest.amount != null && <> · {dollars.format(latest.amount / 100)}</>}</p>}
  </section>;
}

export function CustomerProductSales({ companyId, customerId, mobileCards = false }: { companyId: string; customerId: string; mobileCards?: boolean }) {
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
    void supabase!.rpc("eva_customer_product_history", {
      c: companyId, k: customerId, term: filter.query, first_day: filter.from || null, last_day: filter.to || null, page,
    }).abortSignal(abort.signal).then((result) => {
      if (abort.signal.aborted) return;
      if (result.error) setError(result.error.message);
      else setRows(result.data);
      setLoading(false);
    });
    return () => abort.abort();
  }, [open, companyId, customerId, filter, page]);

  return <details onToggle={(event) => setOpen(event.currentTarget.open)}>
    <CustomerSummary icon="folder">Historial de productos comprados</CustomerSummary>
    <form className="eva-purchase-filters" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      setFilter({ query: String(data.get("query")).trim(), from: String(data.get("from")), to: String(data.get("to")) });
      setPage(0);
    }}>
      <label>Producto, factura o vendedor<input name="query" type="search" maxLength={160} /></label>
      <label>Desde<input name="from" type="date" /></label><label>Hasta<input name="to" type="date" /></label>
      <button><Icon name="search" /> Filtrar</button>
    </form>
    {loading ? <p role="status">Cargando compras…</p> : error ? <p role="alert">No se pudo consultar el historial de productos.</p> : !rows.length ? <p>Sin compras para estos filtros.</p> :
      <div className="table-scroll"><table className={mobileCards ? "eva-mobile-records" : undefined}>
        <thead><tr>{["Producto", "Código", "Cantidad", "Precio unitario", "Fecha", "Factura", "Vendedor", "Total"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{rows.slice(0,size).map((row) => <tr key={row.row_key}>
          <td data-label="Producto">{row.description}</td><td data-label="Código">{row.code}</td>
          <td data-label="Cantidad">{row.quantity ?? row.raw_values?.quantity ?? "—"}</td>
          <td data-label="Precio unitario">{row.unit_price == null ? row.raw_values?.unit_price ?? "—" : dollars.format(row.unit_price)}</td>
          <td data-label="Fecha">{row.sale_date}</td><td data-label="Factura">{row.invoice}</td><td data-label="Vendedor">{row.seller}</td>
          <td data-label="Total">{row.total == null ? row.raw_values?.total ?? "—" : dollars.format(row.total)}</td>
        </tr>)}</tbody>
      </table></div>}
    <div className="row">
      <button type="button" className="secondary" disabled={page === 0 || loading} onClick={() => setPage(page - 1)}>Anterior</button>
      <button type="button" className="secondary" disabled={rows.length <= size || loading} onClick={() => setPage(page + 1)}>Siguiente</button>
    </div>
  </details>;
}
