"use client";

import { useState } from "react";
import { api, message } from "./client";
import { Icon } from "./eva-icon";

type Preview = {
  sheet: string;
  count: number;
  inserted: number;
  sample: { row_key: string; document_number: string; credit_date: string; location: string; item?: string }[];
};

export function GeneralCreditImport({ companyId, token }: { companyId: string; token: string }) {
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(check: boolean) {
    if (!file) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = new FormData();
      data.set("file", file);
      const response = await fetch(`${api}/v1/companies/${companyId}/credits/general-import?preview=${check}`, {
        method: "POST", headers: { Authorization: `Bearer ${token}` }, body: data,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof result?.detail === "string" ? result.detail : "No se pudo procesar el Excel.");
      const report: Preview = result;
      if (check) setPreview(report);
      else {
        setPreview(undefined);
        setNotice(`${report.count.toLocaleString()} líneas verificadas. ${report.inserted.toLocaleString()} líneas nuevas guardadas.`);
      }
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  return <details className="card">
    <summary>Importar Reporte Créditos General</summary>
    <form className="row" onSubmit={(event) => { event.preventDefault(); void submit(!preview); }}>
      <label>Excel de NetSuite (.xlsx)
        <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          disabled={busy} required onChange={(event) => {
            setFile(event.target.files?.[0]); setPreview(undefined); setNotice(""); setError("");
          }} />
      </label>
      <button disabled={busy || !file}><Icon name={preview ? "save" : "view"} /> {preview ? "Guardar líneas" : "Previsualizar"}</button>
    </form>
    {busy && <p role="status">{preview ? "Guardando líneas…" : "Validando el Excel…"}</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {preview && <>
      <p>{preview.sheet} · {preview.count.toLocaleString()} líneas</p>
      <div className="table-scroll"><table>
        <thead><tr><th>Documento</th><th>Fecha</th><th>Locación</th><th>Artículo</th></tr></thead>
        <tbody>{preview.sample.map((row) => <tr key={row.row_key}>
          <td>{row.document_number}</td><td>{row.credit_date}</td><td>{row.location || "—"}</td><td>{row.item || "—"}</td>
        </tr>)}</tbody>
      </table></div>
    </>}
  </details>;
}
