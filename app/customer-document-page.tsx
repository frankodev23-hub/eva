"use client";

import { useEffect, useState } from "react";
import { Eye, ReceiptText } from "lucide-react";
import { supabase } from "./client";
import { usePortalText } from "./account-menu";
import { creditAvailability } from "./credit-availability";
import { ExactDocumentDialog, exactDocumentMoney, type ExactDocument } from "./exact-documents";
import { FinancialStatusBadge } from "./financial-status-badge";
import { DateRangePicker } from "./ui/date-picker";
import { Button } from "./ui/shadcn/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";
import { Tabs, TabsList, TabsTrigger } from "./ui/shadcn/tabs";
import styles from "./customer-card.module.css";

export function CustomerDocumentPage({ companyId, customerId, kind, internalOnly }: {
  companyId: string; customerId: string; kind: "invoice" | "credit"; internalOnly: boolean;
}) {
  const t = usePortalText();
  const credit = kind === "credit";
  const [filter, setFilter] = useState("all");
  const [range, setRange] = useState({ from: "", to: "" });
  const [page, setPage] = useState(0);
  const [detail, setDetail] = useState<ExactDocument>();
  const [result, setResult] = useState<{ key: string; rows: ExactDocument[]; error: boolean }>();
  const first = range.from || null;
  const last = range.to || null;
  const key = JSON.stringify([companyId, customerId, kind, page, filter, first, last]);
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("eva_customer_document_page", {
      c: companyId, k: customerId, kind, first_day: first, last_day: last, page, filter,
    }).abortSignal(controller.signal).then(({data, error}) => {
      if (controller.signal.aborted) return;
      setResult({ key, error: !!error,
        rows: (data ?? []).map(({ id, document }: { id: string; document: ExactDocument }) => ({ ...document, id, kind })) });
    });
    return () => controller.abort();
  }, [companyId, customerId, kind, first, last, page, filter, key]);
  const current = result?.key === key ? result : undefined;
  const filters = credit
    ? [["all", t("Todos","All")], ["available",t("Disponibles","Available")], ["unavailable",t("No disponibles","Unavailable")]]
    : [["all",t("Todas","All")], ["open",t("Abiertas","Open")], ["paid",t("Pagadas","Paid")], ["overdue",t("Vencidas","Overdue")]];
  return <section className="grid gap-2" data-eva-query-controls>
    <div className="flex flex-wrap items-center gap-2">
      <Tabs className={styles.documentFilters} value={filter} onValueChange={(value)=>{setFilter(value);setPage(0);}}>
        <TabsList aria-label={t("Estado del documento","Document status")}>
          {filters.map(([value,label]) => <TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      <DateRangePicker from={range.from} to={range.to} onApply={(from,to)=>{setRange({from,to});setPage(0);}} />
    </div>
    {!current ? <p role="status">{t("Cargando documentos…","Loading documents…")}</p>
      : current.error ? <p role="alert">{t("No se pudo consultar el historial.","Could not load document history.")}</p>
      : !current.rows.length ? <p>{t("Sin documentos para estos filtros.","No documents match these filters.")}</p>
      : <Table className={styles.documentTable}>
        <TableHeader><TableRow>
          <TableHead>{t("Documento","Document")}</TableHead>
          <TableHead className="hidden sm:table-cell">{t("Fecha","Date")}</TableHead>
          <TableHead className="hidden sm:table-cell text-right">{t("Original","Original")}</TableHead>
          {credit && <TableHead className="hidden sm:table-cell text-right">{t("Aplicado","Applied")}</TableHead>}
          <TableHead className="text-right">{t("Saldo","Balance")}</TableHead>
          <TableHead className="hidden sm:table-cell">{t("Estado","Status")}</TableHead>
          <TableHead><span className="sr-only">{t("Detalle","Details")}</span></TableHead>
        </TableRow></TableHeader>
        <TableBody>{current.rows.slice(0,25).map((doc) => {
          const operational = credit ? creditAvailability(doc) : null;
          const original = credit && doc.amount != null ? Math.abs(doc.amount) : doc.amount;
          const balance = operational ? operational.balance : doc.balance;
          const applied = operational && original != null && balance != null && balance <= original && operational.state !== "excluded"
            ? original - balance : null;
          const state = <FinancialStatusBadge document={doc} />;
          const date = [doc.date, operational?.age != null ? `${operational.age} ${t("días","days")}` : null].filter(Boolean).join(" · ");
          const money = (amount: number | null | undefined) => exactDocumentMoney(amount,doc.currency);
          return <TableRow key={doc.id}>
            <TableCell className="whitespace-normal">
              <span className="flex items-center gap-1 font-medium"><ReceiptText size={14}/>{doc.number}</span>
              <small className="block sm:hidden">{date}</small>
              <div className="sm:hidden">{state}</div>
              {operational && doc.status && <small className="block">NetSuite · {doc.status}</small>}
            </TableCell>
            <TableCell className="hidden sm:table-cell">{date || "—"}</TableCell>
            <TableCell className="hidden sm:table-cell text-right">{money(original)}</TableCell>
            {credit && <TableCell className="hidden sm:table-cell text-right">{money(applied)}</TableCell>}
            <TableCell className="text-right tabular-nums">{money(balance)}
              <small className="block sm:hidden">{t("Original","Original")} {money(original)}</small>
              {credit && <small className="block sm:hidden">{t("Aplicado","Applied")} {money(applied)}</small>}
            </TableCell>
            <TableCell className="hidden sm:table-cell">{state}</TableCell>
            <TableCell><Button variant="ghost" size="icon-sm" aria-label={`${t("Abrir","Open")} ${doc.number}`} onClick={()=>setDetail(doc)}><Eye/></Button></TableCell>
          </TableRow>;
        })}</TableBody>
      </Table>}
    {(page > 0 || (current?.rows.length ?? 0) > 25) && <div className="flex items-center justify-between gap-2">
      <Button variant="outline" size="sm" disabled={page === 0} onClick={()=>setPage(page-1)}>{t("Anterior","Previous")}</Button>
      <span>{page+1}</span>
      <Button variant="outline" size="sm" disabled={(current?.rows.length ?? 0) <= 25} onClick={()=>setPage(page+1)}>{t("Siguiente","Next")}</Button>
    </div>}
    {detail && <ExactDocumentDialog companyId={companyId} document={detail} reference={detail.number}
      context="general" allowNetSuite={!internalOnly} onClose={()=>setDetail(undefined)}/>}
  </section>;
}
