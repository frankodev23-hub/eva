"use client";

import { OpsLoader } from "./ops-loader";
import {useCardObservation} from "./use-card-observation";
import { useEffect, useState } from "react";
import { Eye, ReceiptText } from "lucide-react";
import { supabase } from "./client";
import { usePortalText } from "./account-menu";
import { creditAvailability } from "./credit-availability";
import { ExactDocumentDialog, exactDocumentDate, exactDocumentMoney, type ExactDocument } from "./exact-documents";
import { FinancialStatusBadge } from "./financial-status-badge";
import { DateRangePicker } from "./ui/date-picker";
import { Input } from "./ui/shadcn/input";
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
  const [invoiceOptions,setInvoiceOptions]=useState<Record<string,string|number|boolean>>({});
  const [detail, setDetail] = useState<ExactDocument>();
  const [attempt,retry]=useState(0);
  const [result, setResult] = useState<{ key: string; rows: ExactDocument[]; error?: string }>();
  const published=useCardObservation(companyId,customerId)?.reading?.documents;
  const first = range.from || null;
  const last = range.to || null;
  const key = JSON.stringify([companyId, customerId, kind, page, filter, first, last, invoiceOptions,attempt]);
  useEffect(() => {
    const controller = new AbortController();
    let active=true;
    const timeout=window.setTimeout(()=>controller.abort(),15000);
    const timed=t("Se agotó el tiempo de consulta.","The request timed out.");
    const failed=t("No se pudo consultar el historial.","Could not load document history.");
    async function load(){
      try{
        const {data,error}=await supabase!.rpc("eva_history_page",{c:companyId,k:customerId,kind,first_day:first,last_day:last,page,filter,opts:invoiceOptions}).abortSignal(controller.signal);
        if(!active)return;
        const reason=controller.signal.aborted||error?.code==="57014"?timed:
          error?.code==="42501"?t("Sin acceso a esta cartera.","Portfolio access denied."):
          error?.code==="P0002"?t("Sincronización de documentos pendiente.","Document sync pending."):
          error||!Array.isArray(data)?failed:undefined;
        setResult({key,error:reason,rows:reason?[]:data.map(({id,document}:{id:string;document:ExactDocument})=>({...document,id,kind}))});
      }catch{if(active)setResult({key,error:controller.signal.aborted?timed:failed,rows:[]});}
      finally{window.clearTimeout(timeout)}
    }
    void load();
    return ()=>{active=false;window.clearTimeout(timeout);controller.abort()};
  }, [companyId, customerId, kind, first, last, page, filter, key, invoiceOptions,t,published]);
  const current = result?.key === key ? result : undefined;
  const restricted=!!(first||last||filter!=="all"||Object.keys(invoiceOptions).length||page);
  const filters = credit
    ? [["all", t("Todos","All")], ["available",t("Disponibles","Available")], ["unavailable",t("No disponibles","Unavailable")]]
    : [["all",t("Todas","All")], ["open",t("Abiertas","Open")], ["paid",t("Pagadas","Paid")], ["overdue",t("Vencidas","Overdue")]];
  return <section className={`${styles.documentPage} grid min-w-0 gap-2`} data-eva-query-controls>
    <div className="flex flex-wrap items-center gap-2">
      <Tabs className={styles.documentFilters} value={filter} onValueChange={(value)=>{setFilter(value);setPage(0);}}>
        <TabsList aria-label={t("Estado del documento","Document status")}>
          {filters.map(([value,label]) => <TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      <Button type="button" size="sm" variant="outline" onClick={()=>{setPage(0);setRange({from:"",to:""});setFilter("all");setInvoiceOptions({});retry(n=>n+1)}}>{t("Restablecer filtros","Reset filters")}</Button>
      <DateRangePicker from={range.from} to={range.to} onApply={(from,to)=>{setRange({from,to});setPage(0);}} />
    </div>
    {<details className="rounded-md border border-border px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium">{t("Filtros de documentos","Document filters")}{Object.keys(invoiceOptions).length>0&&" · "+t("Activos","Active")}</summary>
      <form key={attempt} className={`${styles.documentFilterFields} mt-3 grid min-w-0 gap-2`} onSubmit={event=>{
        event.preventDefault();
        const form=new FormData(event.currentTarget);
        const next:Record<string,string|number|boolean>={};
        for(const name of ["reference","dueFrom","dueTo","order"]){
          const value=String(form.get(name)??"").trim();
          if(value)next[name]=value;
        }
        for(const name of ["amountMin","amountMax","balanceMin","balanceMax"]){
          const value=String(form.get(name)??"").trim();
          if(value&&Number.isFinite(Number(value)))next[name]=Math.round(Number(value)*100);
        }
        if(form.get("incomplete"))next.incomplete=true;
        setInvoiceOptions(next);
        setPage(0);
      }} onReset={()=>{setInvoiceOptions({});setPage(0);}}>
        <label className="grid gap-1 text-xs">{t("Número de documento","Document number")}<Input name="reference" maxLength={24}/></label>
        {!credit && <><label className="grid gap-1 text-xs">{t("Vence desde","Due from")}<Input name="dueFrom" type="date"/></label>
        <label className="grid gap-1 text-xs">{t("Vence hasta","Due through")}<Input name="dueTo" type="date"/></label></>}
        {([["amountMin",t("Importe original mínimo","Minimum original amount")],
          ["amountMax",t("Importe original máximo","Maximum original amount")],
          ["balanceMin",t("Saldo mínimo","Minimum balance")],["balanceMax",t("Saldo máximo","Maximum balance")]] as const)
          .map(([name,label])=><label key={name} className="grid gap-1 text-xs">{label}<Input name={name} type="number" min="0" step="0.01"/></label>)}
        <label className="grid gap-1 text-xs">{t("Orden","Sort")}
          <select name="order" className="min-h-8 rounded-md border border-input bg-background px-2 text-sm">
            <option value="">{t("Emisión más reciente","Newest issue date")}</option>
            <option value="issuedAsc">{t("Emisión más antigua","Oldest issue date")}</option>
            <option value="dueAsc">{t("Vencimiento más próximo","Earliest due date")}</option>
            <option value="amountDesc">{t("Mayor importe original","Largest original amount")}</option>
            <option value="balanceDesc">{t("Mayor saldo","Largest balance")}</option>
          </select>
        </label>
        {!credit && <label className="flex items-center gap-2 text-xs"><input name="incomplete" type="checkbox"/>{t("Solo información incompleta","Incomplete records only")}</label>}
        <div className="col-span-full flex flex-wrap gap-2">
          <Button type="submit" size="sm">{t("Aplicar filtros","Apply filters")}</Button>
          <Button type="reset" size="sm" variant="outline">{t("Restablecer","Reset")}</Button>
        </div>
      </form>
    </details>}
    {!current ? <OpsLoader variant="table">{t("Cargando documentos…","Loading documents…")}</OpsLoader>
      : current.error ? <div role="alert">{current.error} <Button type="button" onClick={()=>retry(n=>n+1)}>{t("Reintentar","Retry")}</Button></div>
      : !current.rows.length ? <p>{restricted?t("Sin coincidencias para los filtros seleccionados.","No matches for the selected filters."):t("Sin documentos registrados en las fuentes sincronizadas.","No documents in synced sources.")}</p>
      : <Table className={styles.documentTable}>
        <TableHeader><TableRow>
          <TableHead>{t("Documento","Document")}</TableHead>
          <TableHead className={styles.documentWide}>{t("Emisión","Issued")}</TableHead>
          {!credit && <TableHead className={styles.documentWide}>{t("Vencimiento","Due date")}</TableHead>}
          <TableHead className={`${styles.documentWide} text-right`}>{t("Original","Original")}</TableHead>
          {credit ? <TableHead className={`${styles.documentWide} text-right`}>{t("Aplicado","Applied")}</TableHead>
            : <TableHead className={`${styles.documentWide} text-right`}>{t("Aplicaciones de pago observadas","Observed payment applications")}</TableHead>}
          <TableHead className="text-right">{t("Saldo","Balance")}</TableHead>
          {!credit && <TableHead className={styles.documentWide}>{t("Liquidación verificada","Verified settlement")}</TableHead>}
          <TableHead className={styles.documentWide}>{t("Estado","Status")}</TableHead>
          <TableHead><span className="sr-only">{t("Detalle","Details")}</span></TableHead>
        </TableRow></TableHeader>
        <TableBody>{current.rows.slice(0,25).map((doc) => {
          const operational = credit ? creditAvailability(doc) : null;
          const original = credit && doc.amount != null ? Math.abs(doc.amount) : doc.amount;
          const balance = operational ? operational.balance : doc.balance;
          const applied = operational && original != null && balance != null && balance <= original && operational.state !== "excluded"
            ? original - balance : null;
          const historical = !credit && doc.source === "commercial" && doc.balance == null;
          const state = historical
            ? <span className="text-xs text-muted-foreground">{doc.status ? `NetSuite: ${doc.status}` : t("Estado desconocido","Unknown status")}</span>
            : <FinancialStatusBadge document={doc} />;
          const due = doc.due ? exactDocumentDate(doc.due) : t("Sin fecha verificada","No verified date");
          const date = [exactDocumentDate(doc.date), operational?.age != null ? `${operational.age} ${operational.age===1?t("día","day"):t("días","days")}` : null].filter(Boolean).join(" · ");
          const late = doc.verifiedDaysLate==null ? null : doc.verifiedDaysLate===0 ? t("Puntual","On time")
            : `${doc.verifiedDaysLate} ${doc.verifiedDaysLate===1?t("día de atraso","day late"):t("días de atraso","days late")}`;
          const money = (amount: number | null | undefined) => exactDocumentMoney(amount,doc.currency);
          return <TableRow key={doc.id}>
            <TableCell className="whitespace-normal">
              <span className="flex items-center gap-1 font-medium"><ReceiptText size={14}/>{doc.number}</span>
              <small className={styles.documentCompact}>{date}</small>
              <div className={styles.documentCompact}>{state}</div>
              {!credit && <small className={`${styles.documentCompact} text-muted-foreground`}>{t("Vencimiento","Due date")}: {due}</small>}
              {!credit && doc.verifiedSettlementDay&&<small className={styles.documentCompact}>
                {t("Liquidación","Settlement")}: {exactDocumentDate(doc.verifiedSettlementDay)}{late&&` · ${late}`}
              </small>}
              {historical && <small className="block text-muted-foreground">{t("Historial comercial · saldo sin verificar","Sales history · balance unverified")}</small>}
              {operational && doc.status && <small className="block">NetSuite · {doc.status}</small>}
            </TableCell>
            <TableCell className={styles.documentWide}>{date || "—"}</TableCell>
            {!credit && <TableCell className={styles.documentWide}>{due}</TableCell>}
            <TableCell className={`${styles.documentWide} text-right`}>{money(original)}</TableCell>
            <TableCell className={`${styles.documentWide} text-right tabular-nums`}>{money(credit?applied:doc.observedAppliedPayments)}</TableCell>
            <TableCell className="text-right tabular-nums">{money(balance)}
              <small className={styles.documentCompact}>{t("Original","Original")} {money(original)}</small>
              {credit && <small className={styles.documentCompact}>{t("Aplicado","Applied")} {money(applied)}</small>}
              {!credit && doc.observedAppliedPayments!=null && <small className={styles.documentCompact}>{t("Aplicaciones de pago observadas","Observed payment applications")} {money(doc.observedAppliedPayments)}</small>}
            </TableCell>
            {!credit && <TableCell className={styles.documentWide}>
              {exactDocumentDate(doc.verifiedSettlementDay)}{doc.verifiedSettlementDay&&late&&<small className="block text-muted-foreground">
                {late}
              </small>}
            </TableCell>}
            <TableCell className={styles.documentWide}>{state}</TableCell>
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
