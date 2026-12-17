"use client";

import { OpsLoader } from "./ops-loader";
import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "./client";
import { Icon } from "./eva-icon";
import { Button } from "./ui/shadcn/button";
import { Input } from "./ui/shadcn/input";
import { ChevronDown, Download, Search } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/shadcn/collapsible";
import { Label } from "./ui/shadcn/label";
import { DateRangePicker } from "./ui/date-picker";
import { usePortalText } from "./account-menu";
import { downloadChartFile } from "./sales-chart-export";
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
  units?: string; raw_values?: Record<string, string>; quantity: number | null; unit_price: number | null; total: number | null; seller: string;
};
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const size = 25;
const empty = { query: "", from: "", to: "" };

export function CustomerProductSales({ companyId, customerId }: { companyId: string; customerId: string }) {
  const [filter, setFilter] = useState(empty);
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<Purchase[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);

  useEffect(() => {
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
  }, [companyId, customerId, filter, page]);

  const t = usePortalText();
  const [query,setQuery] = useState("");
  const rowsToShow = rows.slice(0,size).filter(({quantity})=>quantity !== 0);
  const apply = (from: string, to: string) => {
    setFilter({ query:query.trim(),from,to });
    setPage(0);
  };
  const unitOf = (row: Purchase) => row.units || row.raw_values?.units || row.raw_values?.unit || "—";
  const priceOf = (row: Purchase) => row.unit_price == null ? row.raw_values?.unit_price ?? "—" : dollars.format(row.unit_price);
  const nameOf = ({description,code}: Purchase) => {
    const name = description?.trim();
    return name && (name !== code || !/^\d+$/.test(name)) ? name : t("Nombre no disponible","Name unavailable");
  };
  async function exportPurchases() {
    if (!supabase || exporting) return;
    setExporting(true);
    setExportError(false);
    try {
      const quote = (value: string | number | null | undefined) => {
        if (value == null) return '""';
        const text = String(value);
        const safe = typeof value === "string" && /^[\s]*[=+@-]/.test(text) ? "'" + text : text;
        return '"' + safe.replaceAll('"', '""') + '"';
      };
      const lines = [[t("C?digo", "Code"), t("Nombre del producto", "Product name"),
        t("Cantidad", "Quantity"), t("Unidad", "Unit"), t("Precio unitario", "Unit price"),
        t("Fecha", "Date"), t("Documento", "Document"), "Total"].map(quote).join(",")];
      for (let index = 0; index <= 10_000; index++) {
        const { data, error } = await supabase.rpc("eva_customer_product_history", {
          c: companyId, k: customerId, term: filter.query, first_day: filter.from || null,
          last_day: filter.to || null, page: index,
        });
        if (error || !Array.isArray(data)) throw new Error("Product history export failed");
        const batch = data as Purchase[];
        for (const row of batch.slice(0, size)) {
          if (row.quantity !== 0) lines.push([row.code, nameOf(row), row.quantity, unitOf(row),
            row.unit_price, row.sale_date, row.invoice, row.total].map(quote).join(","));
        }
        if (batch.length <= size) {
          downloadChartFile(new Blob(["\uFEFF", lines.join("\r\n")], {type:"text/csv;charset=utf-8"}), "eva-productos.csv");
          return;
        }
      }
      throw new Error("Product history exceeds the exportable range");
    } catch {
      setExportError(true);
    } finally {
      setExporting(false);
    }
  }
  return <section className="@container min-w-0 space-y-2" data-eva-query-controls>
    <form data-slot="purchase-filters" className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); apply(filter.from,filter.to); }}>
      <div className="min-w-0 flex-1 basis-40">
        <Label htmlFor="purchase-query" className="mb-1 text-xs">{t("C?digo, nombre, factura o vendedor","Code, name, invoice or sales rep")}</Label>
        <Input id="purchase-query" type="search" maxLength={160} value={query} onChange={(event)=>setQuery(event.target.value)} />
      </div>
      <DateRangePicker from={filter.from} to={filter.to} onApply={apply} />
      <Button type="submit" variant="outline" size="sm" className="border-border"><Search />{t("Filtrar","Filter")}</Button>
      <Button type="button" variant="outline" size="sm" disabled={exporting || loading || Boolean(error) || !rows.length} onClick={() => void exportPurchases()}>
        <Download />{exporting ? <OpsLoader>{t("Exportando?","Exporting?")}</OpsLoader> : t("Exportar CSV","Export CSV")}
      </Button>
    </form>
    {exportError && <p role="alert" className="text-sm text-destructive">{t("No se pudo exportar el historial completo.","Could not export the complete history.")}</p>}
    {loading ? <OpsLoader variant="table">{t("Cargando compras…","Loading purchases…")}</OpsLoader>
      : error ? <p role="alert" className="text-sm text-destructive">{t("No se pudo consultar el historial de productos.","Could not load product history.")}</p>
      : !rowsToShow.length ? <p className="text-sm text-muted-foreground">{t("Sin compras para estos filtros.","No purchases match these filters.")}</p>
      : <Table aria-label={t("Historial de productos comprados","Product purchase history")} className="table-fixed border-collapse text-xs" containerProps={{ className:"rounded-md border border-border" }}>
        <TableHeader><TableRow className="border-border">
          <TableHead scope="col" className="hidden @min-[660px]:table-cell">{t("Código","Code")}</TableHead>
          <TableHead scope="col" className="w-[48%] @min-[660px]:w-1/4">{t("Nombre del producto","Product name")}</TableHead>
          <TableHead scope="col" className="whitespace-normal text-right">{t("Cantidad","Quantity")}</TableHead>
          <TableHead scope="col" className="hidden @min-[660px]:table-cell">{t("Unidad","Unit")}</TableHead>
          <TableHead scope="col" className="hidden whitespace-normal text-right @min-[660px]:table-cell">{t("Precio unitario","Unit price")}</TableHead>
          <TableHead scope="col" className="hidden @min-[660px]:table-cell">{t("Fecha","Date")}</TableHead>
          <TableHead scope="col" className="hidden @min-[660px]:table-cell">{t("Documento","Document")}</TableHead>
          <TableHead scope="col" className="text-right">Total</TableHead>
        </TableRow></TableHeader>
        <TableBody>{rowsToShow.map((row) => <TableRow key={row.row_key} className="border-border">
          <TableCell className="hidden break-all whitespace-normal @min-[660px]:table-cell">{row.code || "—"}</TableCell>
          <TableCell className="py-2 whitespace-normal break-words">
            <span className="font-medium">{nameOf(row)}</span>
            <span className="block text-muted-foreground @min-[660px]:hidden">{[row.code,row.sale_date,row.invoice].filter(Boolean).join(" · ")}</span>
            {(/^CM/i.test(row.invoice) || (row.quantity ?? 0) < 0) && <span className="block text-muted-foreground">{t("Crédito o devolución","Credit or return")}</span>}
            <Collapsible className="@min-[660px]:hidden">
              <CollapsibleTrigger asChild><Button variant="ghost" size="xs" type="button" className="group h-8 border-0 bg-transparent px-0 text-foreground"
                aria-label={t("Detalle de precio y unidad","Price and unit details") + " · " + nameOf(row)}>
                {t("Detalle","Details")}<ChevronDown className="group-data-[state=open]:rotate-180" />
              </Button></CollapsibleTrigger>
              <CollapsibleContent className="text-muted-foreground">{t("Unidad","Unit")} {unitOf(row)} · {t("Precio unitario","Unit price")} {priceOf(row)}</CollapsibleContent>
            </Collapsible>
          </TableCell>
          <TableCell className="whitespace-normal break-words text-right tabular-nums">{row.quantity ?? row.raw_values?.quantity ?? "—"}</TableCell>
          <TableCell className="hidden whitespace-normal @min-[660px]:table-cell">{unitOf(row)}</TableCell>
          <TableCell className="hidden text-right tabular-nums @min-[660px]:table-cell">{priceOf(row)}</TableCell>
          <TableCell className="hidden whitespace-normal @min-[660px]:table-cell">{row.sale_date}</TableCell>
          <TableCell className="hidden break-all whitespace-normal @min-[660px]:table-cell">{row.invoice}</TableCell>
          <TableCell className="whitespace-normal break-words text-right tabular-nums">{row.total == null ? row.raw_values?.total ?? "—" : dollars.format(row.total)}</TableCell>
        </TableRow>)}</TableBody>
      </Table>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" size="sm" className="border-border" disabled={page === 0 || loading} onClick={() => setPage(page - 1)}>{t("Anterior","Previous")}</Button>
      <Button type="button" variant="outline" size="sm" className="border-border" disabled={rows.length <= size || loading} onClick={() => setPage(page + 1)}>{t("Siguiente","Next")}</Button>
    </div>
  </section>;
}
