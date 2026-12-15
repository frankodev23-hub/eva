import {minorUnits} from "./ev-open-invoice-certification.mjs";
import {parseCsv} from "./ev-csv.mjs";

const statuses=new Set(["paid in full"]);
const normalize=value=>String(value??"").trim().toLowerCase();
function sourceDay(value){
  const match=/^(\d{1,2})\/(\d{1,2})\/(\d{4}) \d{1,2}:\d{2} [ap]m$/i.exec(String(value??""));
  if(!match)return null;
  const [,month,day,year]=match;
  const iso=year+"-"+month.padStart(2,"0")+"-"+day.padStart(2,"0");
  const date=new Date(iso+"T00:00:00Z");
  return Number.isFinite(+date)&&date.toISOString().slice(0,10)===iso?iso:null;
}

export async function recoverDocumentaryInvoices({ids,lookup,download,publish,guard}){
  const batch=[...new Set(ids)].filter(id=>/^[1-9]\d{0,17}$/.test(id)).slice(0,3);
  const resolved=[],pending=[],deferred=[];
  const verified=new Map();
  let date=null;
  for(const id of batch){
    await guard();
    const item=await lookup(id);
    const day=sourceDay(item?.modified);
    let confirmed=false;
    try{confirmed=item?.state==="observed"&&item.id===id&&statuses.has(normalize(item.status))
      &&minorUnits(item.remaining)==="0"&&Boolean(day)&&Boolean(sourceDay(item.created));}catch{}
    if(!confirmed){pending.push(id);continue;}
    if(date&&day!==date){deferred.push(id);continue;}
    date=day;verified.set(id,item);
  }
  if(!verified.size)return {resolved,pending,deferred,runId:null};
  await guard();
  const [headers,...records]=parseCsv(await download(date));
  const idx=Object.fromEntries(headers.map((value,index)=>[value.trim(),index]));
  const matched=new Map(),duplicates=new Set();
  for(const row of records){
    const id=row[idx.internal_id];
    if(!verified.has(id))continue;
    if(matched.has(id))duplicates.add(id);
    matched.set(id,row);
  }
  const accepted=[];
  for(const [id,evidence] of verified){
    const row=matched.get(id);
    let agrees=false;
    try{agrees=Boolean(row)&&row.length===headers.length&&!duplicates.has(id)&&row[idx.currency]==="USD"
      &&statuses.has(normalize(row[idx.status]))&&minorUnits(row[idx.amount_remaining])==="0"
      &&normalize(row[idx.last_modified_at])===normalize(evidence.modified)
      &&normalize(row[idx.created_at])===normalize(evidence.created);}catch{}
    if(agrees){accepted.push(row);resolved.push(id);}else pending.push(id);
  }
  if(!accepted.length)return {resolved,pending,deferred,runId:null};
  const csv=[headers,...accepted].map(row=>row.map(value=>'"'+value.replaceAll('"','""')+'"').join(",")).join("\n");
  await guard();
  const runId=await publish(csv,date);
  return {resolved,pending,deferred,runId};
}
