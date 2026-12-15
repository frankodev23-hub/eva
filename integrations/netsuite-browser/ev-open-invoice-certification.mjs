import {openConsensus} from "./ev-open-consensus.mjs";
import {parseCsv,parseOpenDocuments} from "./ev-csv.mjs";

export const certificationIntervalMinutes=60;
export const cadOpenInvoicePolicy=Object.freeze({
  companyId:"32a84624-e9e4-45da-af42-e9446f8f45a9",
  account:"5616726",
  baseCurrency:"USD",
  basisFields:Object.freeze(["amount","amount_paid","amount_remaining"]),
});

export async function certificationManifest(report,response){
  if(!response)return null;
  const capture={report,hash:await hash(response.csv),total:response.total??null,
    ...(response.timings?{timings:response.timings}:{}),
    ...(response.capturedAt?{capturedAt:response.capturedAt}:{})};
  try{
    if(report===2894)return {...capture,control:parseOpenInvoiceControl(response.csv)};
    return {...capture,documents:parseOpenDocuments("openInvoices",response.csv)
      .map(row=>[row.internal_id,row.location_id,row.currency,minorUnits(row.amount),
        minorUnits(row.amount_paid),minorUnits(row.amount_remaining),row.last_modified_at,
        row.customer_id,row.due_date??"",row.transaction_date??""])
      .sort((a,b)=>a[0].localeCompare(b[0],"en"))};
  }catch(error){
    const reason=report===2894&&/^[a-z_]+$/.test(error.message)?error.message:"invalid_invoice_capture";
    return {...capture,invalid:true,reason,...(error.controlDelta?{controlDelta:error.controlDelta}:{})};
  }
}

export function cadFinancialBasis(companyId,account,{before,first,second,after}){
  if(companyId!==cadOpenInvoicePolicy.companyId||account!==cadOpenInvoicePolicy.account)return null;
  const captures=[before,first,second,after].map(capture=>capture.sourceEvidence);
  const common=captures[0]?.scopeHash;
  if(!common||captures.some(evidence=>!evidence?.id||evidence.scopeHash!==common||
    evidence.account!==account||evidence.basisCurrency!==cadOpenInvoicePolicy.baseCurrency||
    !cadOpenInvoicePolicy.basisFields.every(field=>evidence.baseMoneyFields?.includes(field))))return null;
  return {scopeEvidenceId:common,basisEvidenceId:captures.map(e=>e.id).join(":"),currencyEvidenceId:"cad-import-base-currency-confirmed-usd"};
}

export function createCadCertificationTask({loadLastAttempt,saveLastAttempt,tryWithIdleLease,clock=Date.now}){
  let running=false;
  return async function tick({companyId,account,...options}){
    if(companyId!==cadOpenInvoicePolicy.companyId||account!==cadOpenInvoicePolicy.account)return {state:"out_of_scope"};
    if(running)return {state:"busy"};
    running=true;
    try{
      const result=await tryWithIdleLease(companyId,async()=>{
        const now=clock();
        const last=await loadLastAttempt(companyId);
        if(last!=null&&now-last<certificationIntervalMinutes*60000)return {state:"not_due"};
        await saveLastAttempt(companyId,now);
        return runControlWindow({...options,expectedCurrency:cadOpenInvoicePolicy.baseCurrency,
          confirmBasis:captures=>cadFinancialBasis(companyId,account,captures)});
      });
      return result??{state:"deferred"};
    }finally{running=false;}
  };
}
const fields=["location","location_id","Count of invoice_count","Sum of amount","Sum of amount_paid","Sum of amount_remaining","Maximum of last_modified_at"];
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),byte=>byte.toString(16).padStart(2,"0")).join("");

export function minorUnits(value,locale="en-US"){
  const source=String(value??"").trim();
  const us=/^-?(?:(?:\d+|\d{1,3}(?:,\d{3})+)?\.\d{1,2}|\d+)$/;
  const es=/^-?(?:(?:\d+|\d{1,3}(?:\.\d{3})+)?,\d{1,2}|\d+)$/;
  if(!["en-US","es"].includes(locale)||!(locale==="es"?es:us).test(source))throw new Error("invalid_money");
  const canonical=locale==="es"?source.replaceAll(".","").replace(",","."):source.replaceAll(",","");
  const [whole,decimal="00"]=canonical.replace(/^-/,"").split(".");
  return ((BigInt(whole)*100n+BigInt(decimal.padEnd(2,"0")))*(canonical.startsWith("-")?-1n:1n)).toString();
}

export function parseOpenInvoiceControl(csv,locale){
  const [headers,...records]=parseCsv(csv);
  if(!headers||new Set(headers).size!==headers.length||fields.some(field=>!headers.includes(field)))throw new Error("invalid_control_headers");
  const locations=new Map();
  let total;
  for(const [index,cells] of records.entries()){
    if(cells.length!==headers.length)throw new Error("invalid_control_row");
    const [location,id,count,original,paid,remaining,modified]=fields.map(field=>cells[headers.indexOf(field)].trim());
    if(!/^\d+$/.test(count))throw new Error("invalid_control_count");
    const row={count:Number(count),original:minorUnits(original,locale),paid:minorUnits(paid,locale),remaining:minorUnits(remaining,locale),modified};
    if(!Number.isSafeInteger(row.count)||BigInt(row.original)-BigInt(row.paid)!==BigInt(row.remaining))throw new Error("invalid_control_balance");
    if(!id&&index===records.length-1&&/^(?:grand total|total(?: general)?|totals?)?$/i.test(location)){
      total=row;
    }else{
      if(!/^[1-9]\d*$/.test(id)||locations.has(id))throw new Error("invalid_control_location");
      locations.set(id,row);
    }
  }
  if(!total||!locations.size)throw new Error("missing_control_total");
  const sums=[...locations.values()];
  const delta={
    count:sums.reduce((n,row)=>n+row.count,0)-total.count,
    ...Object.fromEntries(["original","paid","remaining"].map(key=>[key,
      String(sums.reduce((n,row)=>n+BigInt(row[key]),0n)-BigInt(total[key]))])),
  };
  if(delta.count!==0||["original","paid","remaining"].some(key=>delta[key]!=="0"))
    throw Object.assign(new Error("control_total_mismatch"),{controlDelta:delta});
  return {locations:Object.fromEntries([...locations].sort()),total};
}

function summarizeInvoices(rows,normalizeTime,expectedCurrency){
  const locations={};
  const seen=new Map();
  for(const row of rows){
    const id=row.internal_id, location=row.location_id;
    if(!/^[1-9]\d*$/.test(id)||seen.has(id)||!/^[1-9]\d*$/.test(location))throw new Error("invalid_or_duplicate_invoice");
    if(expectedCurrency&&row.currency!==expectedCurrency)throw new Error("unexpected_invoice_currency");
    const values=[row.amount,row.amount_paid,row.amount_remaining].map(value=>minorUnits(value));
    const modified=normalizeTime(row.last_modified_at);
    if(!Number.isFinite(modified)||BigInt(values[0])-BigInt(values[1])!==BigInt(values[2]))throw new Error("invalid_invoice_balance_or_timestamp");
    seen.set(id,JSON.stringify([location,row.currency,...values,modified]));
    const entry=locations[location]??={count:0,original:0n,paid:0n,remaining:0n,modified:0};
    entry.count++;
    ["original","paid","remaining"].forEach((key,index)=>{entry[key]+=BigInt(values[index]);});
    entry.modified=Math.max(entry.modified,modified);
  }
  return {seen,locations};
}

export async function runControlWindow({runId,download,parseInvoices,normalizeTime,saveEvidence,previousKeys,controlLocale="en-US",confirmBasis,expectedCurrency}){
  const evidence=[];
  const reasons=new Set();
  const capture=async(searchId,slot)=>{
    const requestStartedAt=new Date().toISOString();
    try{
      const response=await download(searchId);
      evidence.push({searchId,slot,requestStartedAt,receivedAt:new Date().toISOString(),csv:response.csv,sha256:await hash(response.csv),total:response.total??null,sourceEvidence:response.sourceEvidence??null});
      return response;
    }catch{
      evidence.push({searchId,slot,requestStartedAt,receivedAt:new Date().toISOString(),error:"download_failed"});
      reasons.add(slot+"_download_failed");
    }
  };
  const before=await capture(2894,"before");
  const first=await capture(2883,"first");
  const second=await capture(2883,"second");
  const after=await capture(2894,"after");
  const differences={onlyFirst:[],onlySecond:[],modified:[],absent:[]};
  let reconciliation;
  try{
    const a=summarizeInvoices(parseInvoices(first.csv),normalizeTime,expectedCurrency);
    const b=summarizeInvoices(parseInvoices(second.csv),normalizeTime,expectedCurrency);
    differences.onlyFirst=[...a.seen.keys()].filter(key=>!b.seen.has(key));
    differences.onlySecond=[...b.seen.keys()].filter(key=>!a.seen.has(key));
    differences.modified=[...a.seen].filter(([key,value])=>b.seen.has(key)&&b.seen.get(key)!==value).map(([key])=>key);
    if(!Array.isArray(previousKeys))reasons.add("previous_scope_unverified");
    differences.absent=[...new Set(previousKeys??[])].filter(key=>!a.seen.has(key)||!b.seen.has(key));
    if(Object.values(differences).some(list=>list.length))reasons.add("invoice_discrepancies");
    if(first.total!==a.seen.size||second.total!==b.seen.size)reasons.add("source_total_unverified");
    const controls=[parseOpenInvoiceControl(before.csv,controlLocale),parseOpenInvoiceControl(after.csv,controlLocale)];
    if(JSON.stringify(controls[0])!==JSON.stringify(controls[1]))reasons.add("control_changed");
    for(const [detail,control] of [[a,controls[0]],[b,controls[1]]]){
      if(control.total.count!==detail.seen.size||Object.keys(detail.locations).length!==Object.keys(control.locations).length)reasons.add("scope_mismatch");
      for(const [id,row] of Object.entries(control.locations)){
        const match=detail.locations[id];
        if(!match||row.count!==match.count||["original","paid","remaining"].some(key=>row[key]!==String(match[key]))||
          normalizeTime(row.modified)!==match.modified)reasons.add("location_reconciliation_failed");
      }
      const max=Math.max(...Object.values(detail.locations).map(row=>row.modified));
      if(control.total.modified&&normalizeTime(control.total.modified)!==max)reasons.add("total_timestamp_mismatch");
    }
    const basis=await confirmBasis?.({before,first,second,after});
    reconciliation={basis:confirmed(basis)?basis:null,controls};
    if(!confirmed(basis))reasons.add("currency_scope_or_basis_unverified");
  }catch{
    reasons.add("invalid_or_incomplete_evidence");
  }
  const result={runId,evidence,reconciliation,differences,reasons:[...reasons],outcome:reasons.size?"provisional":"candidate_for_independent_review"};
  try{await saveEvidence(result);}catch{return {...result,outcome:"provisional",reasons:[...reasons,"evidence_storage_failed"]};}
  return result;
}

function confirmed(value){return Boolean(value?.scopeEvidenceId&&value?.basisEvidenceId&&value?.currencyEvidenceId);}

export const invoiceControlBudgetMs = 150_000;

function netSuiteMinute(value){
  const parts=/^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}) ([ap]m)$/i.exec(value);
  if(!parts)return NaN;
  const [,m,d,y,h,min,half]=parts;
  const hour=Number(h)%12+(half.toLowerCase()==="pm"?12:0);
  const date=new Date(Date.UTC(Number(y),Number(m)-1,Number(d),hour,Number(min)));
  return Number(h)>=1&&Number(h)<=12&&Number(min)<60&&date.getUTCDate()===Number(d)&&date.getUTCMonth()===Number(m)-1?+date:NaN;
}

function discrepancyEvidence(first,second){
  const fields=["internal_id","location_id","created_at","last_modified_at","status","currency","amount","amount_paid","amount_remaining","due_date"];
  const project=row=>row?Object.fromEntries(fields.map(key=>[key,row[key]??null])):null;
  const left=new Map(first.map(row=>[row.internal_id,row]));
  const right=new Map(second.map(row=>[row.internal_id,row]));
  return [...new Set([...left.keys(),...right.keys()])].flatMap(id=>{
    const before=left.get(id),after=right.get(id);
    if(before&&after&&Object.keys(before).every(key=>before[key]===after[key]))return [];
    return [{id,before:project(before),after:project(after)}];
  });
}

export async function prepareOpenInvoiceReconciliation({download,guard,onStage=()=>{},onRejected=async()=>{}}){
  const observed=[];
  const capture=async(report,id,stage)=>{
    await guard();
    onStage(stage);
    const response=await download(report,id);
    const manifest=await certificationManifest(id,response);
    if(manifest)observed.push(manifest);
    if(!manifest||manifest.invalid){
      const message=stage+": "+(manifest?.reason??"missing_capture");
      await onRejected({message,captures:observed.map(({report,hash,capturedAt,total})=>({report,hash,capturedAt,total})),
        controlDelta:manifest?.controlDelta,locations:[],differenceCount:0,documents:[]});
      throw new Error(message);
    }
    return {response,manifest};
  };
  const before=await capture("openInvoicesControl",2894,"Control 2894 inicial");
  const first=await capture("openInvoices",2883,"Facturas 2883 · primera captura");
  const second=await capture("openInvoices",2883,"Facturas 2883 · segunda captura");
  const after=await capture("openInvoicesControl",2894,"Control 2894 final");
  const a=parseOpenDocuments("openInvoices",first.response.csv);
  const b=parseOpenDocuments("openInvoices",second.response.csv);
  const consensus=openConsensus(a,b);
  const initial=before.manifest.control;
  const receipts=[before.manifest,first.manifest,second.manifest,after.manifest];
  const reject=async message=>{
    const changes=discrepancyEvidence(a,b);
    const locations=new Set(changes.flatMap(({before,after})=>[before?.location_id,after?.location_id]).filter(Boolean));
    const controls=[initial,after.manifest.control];
    for(const id of new Set(controls.flatMap(control=>Object.keys(control.locations)))){
      if(JSON.stringify(controls[0].locations[id])!==JSON.stringify(controls[1].locations[id]))locations.add(id);
    }
    await onRejected({message,captures:receipts.map(({report,hash,capturedAt,total})=>({report,hash,capturedAt,total})),
      controls,locations:[...locations],differenceCount:changes.length,documents:changes.slice(0,50)});
    throw new Error(message);
  };
  if(first.manifest.total===null||second.manifest.total===null)return reject("Contador TOTAL de 2883 no verificable.");
  if(!consensus.rows.length||consensus.different||consensus.firstOnly||consensus.secondOnly)
    return reject("Capturas 2883 distintas: "+JSON.stringify({
      changed:consensus.different,firstOnly:consensus.firstOnly,secondOnly:consensus.secondOnly,
    }));
  if(first.manifest.total!==consensus.rows.length||second.manifest.total!==consensus.rows.length||
    initial.total.count!==consensus.rows.length)return reject("Los contadores 2883/2894 no coinciden.");
  const totals=summarizeInvoices(a,netSuiteMinute,"USD");
  if(Object.keys(totals.locations).length!==Object.keys(initial.locations).length||
    Object.entries(initial.locations).some(([id,row])=>{
      const actual=totals.locations[id];
      return !actual||row.count!==actual.count||netSuiteMinute(row.modified)!==actual.modified||
        ["original","paid","remaining"].some(key=>row[key]!==String(actual[key]));
    }))return reject("Los importes o las fechas por locacion no concilian.");
  if(JSON.stringify(initial)!==JSON.stringify(after.manifest.control))return reject("El control 2894 cambio durante la captura.");
  return {rows:consensus.rows,manifests:receipts};
}


export async function prepareDocumentaryReconciliation({download,guard,onStage=()=>{},onRejected=async()=>{}}){
  const captures=[];
  const sequence=[[2895,"openInvoiceIds"],[2883,"openInvoices"],[2883,"openInvoices"],[2895,"openInvoiceIds"]];
  const reject=async(message,documents=[])=>{
    await onRejected({message,captures:captures.map(({manifest})=>({
      report:manifest.report,hash:manifest.hash,total:manifest.total,
      startedAt:manifest.startedAt,capturedAt:manifest.capturedAt,
    })),documents:documents.slice(0,50),differenceCount:documents.length,
      locations:[...new Set(documents.flatMap(({before,after})=>[before?.location_id,after?.location_id]).filter(Boolean))]});
    throw new Error(message);
  };
  for(const [index,[id,source]] of sequence.entries()){
    await guard();
    onStage(`Captura ${id} (${index+1}/4)`);
    const response=await download(source,id);
    const manifest={report:id,hash:response.rawSha256??null,total:response.total??null,
      startedAt:response.startedAt,capturedAt:response.capturedAt,timings:response.timings};
    const capture={manifest,rows:[]};
    captures.push(capture);
    try{
      if(!/^[a-f0-9]{64}$/.test(manifest.hash??""))throw new Error("Huella de descarga no disponible");
      let rows;
      if(id===2883)rows=parseOpenDocuments("openInvoices",response.csv);
      else{
        const [header,...records]=parseCsv(response.csv);
        const normalized=header.map(value=>value.trim());
        const fields=["internal_id","document_number","location","location_id","amount","amount_paid","amount_remaining","created_at","last_modified_at"];
        if(JSON.stringify(normalized)!==JSON.stringify(fields)||records.some(row=>row.length!==fields.length))
          throw new Error("2895: columnas inesperadas");
        rows=records.map(row=>Object.fromEntries(fields.map((field,i)=>[field,row[i].trim()])));
        let previous=0n;
        for(const row of rows){
          if(!/^[1-9]\d{0,17}$/.test(row.internal_id)||BigInt(row.internal_id)<=previous)
            throw new Error("2895: identificadores duplicados o fuera de orden");
          previous=BigInt(row.internal_id);
        }
      }
      summarizeInvoices(rows,netSuiteMinute,id===2883?"USD":null);
      capture.rows=rows;
      if(rows.length===0||manifest.total!==rows.length)
        throw new Error("Contador TOTAL no coincide ("+(manifest.total??"no disponible")+", filas "+rows.length+")");
      manifest.documents=rows.map(row=>{
        const [original,paid,remaining]=[row.amount,row.amount_paid,row.amount_remaining].map(value=>minorUnits(value));
        const created=netSuiteMinute(row.created_at),modified=netSuiteMinute(row.last_modified_at);
        if(!row.document_number||!row.location||!Number.isFinite(created)||created>modified||
          BigInt(original)<=0n||BigInt(paid)<0n||BigInt(remaining)<=0n||BigInt(original)-BigInt(paid)!==BigInt(remaining))
          throw new Error("Documento con fecha, identidad o saldo no verificable");
        return [row.internal_id,row.location_id,row.currency??null,original,paid,remaining,row.last_modified_at,
          row.customer_id??null,row.due_date??null,row.transaction_date??null,row.created_at,row.document_number];
      });
      if(id===2883)manifest.documents.sort((a,b)=>a[0].localeCompare(b[0],"en"));
      capture.rows=rows;
    }catch(error){
      const earlier=captures[0]?.rows??[];
      const previous=new Map(earlier.map(row=>[row.internal_id,row]));
      const current=new Map(capture.rows.map(row=>[row.internal_id,row]));
      const difference=earlier.length&&capture.rows.length?[...new Set([...previous.keys(),...current.keys()])]
        .filter(key=>!previous.has(key)||!current.has(key))
        .map(key=>({id:key,before:documentEvidence(previous.get(key)),after:documentEvidence(current.get(key))})):[];
      return reject(`${id}: ${error.message}`,difference);
    }
  }
  const projected=row=>[row[0],row[1],...row.slice(3,6),netSuiteMinute(row[6]),netSuiteMinute(row[10]),row[11]];
  const project=documents=>JSON.stringify(documents.map(projected).sort((a,b)=>a[0].localeCompare(b[0],"en")));
  const reference=project(captures[0].manifest.documents);
  for(const capture of captures.slice(1)){
    if(project(capture.manifest.documents)===reference)continue;
    const first=new Map(captures[0].rows.map(row=>[row.internal_id,row]));
    const second=new Map(capture.rows.map(row=>[row.internal_id,row]));
    const signature=row=>row&&JSON.stringify([row.document_number,row.location_id,
      ...[row.amount,row.amount_paid,row.amount_remaining].map(value=>minorUnits(value)),
      netSuiteMinute(row.created_at),netSuiteMinute(row.last_modified_at)]);
    const differences=[...new Set([...first.keys(),...second.keys()])].flatMap(id=>{
      const before=first.get(id),after=second.get(id);
      return signature(before)===signature(after)?[]:[{id,before:documentEvidence(before),after:documentEvidence(after)}];
    });
    return reject("Los cortes documentales no coinciden",differences);
  }
  if(JSON.stringify(captures[1].manifest.documents)!==JSON.stringify(captures[2].manifest.documents))
    return reject("Las dos capturas 2883 difieren en campos financieros");
  return {rows:captures[2].rows,manifests:captures.map(capture=>capture.manifest)};
}

function documentEvidence(row){
  if(!row)return null;
  const {internal_id,location_id,created_at,last_modified_at,status,amount,amount_paid,amount_remaining}=row;
  return {internal_id,location_id,created_at,last_modified_at,status,amount,amount_paid,amount_remaining};
}
