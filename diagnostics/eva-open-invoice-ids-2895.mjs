import {parseCsv} from "../integrations/netsuite-browser/ev-csv.mjs";
import {minorUnits} from "../integrations/netsuite-browser/ev-open-invoice-certification.mjs";

const money=["amount","amount_paid","amount_remaining"];
const fields=["internal_id","document_number","location","location_id",...money,"created_at","last_modified_at"];

function dates(value) {
  const m=/^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}) (?:(am)|(pm))$/i.exec(value);
  if(!m)return null;
  const [,month,day,year,hour,minute,,pm]=m;
  const date=new Date(Date.UTC(+year,+month-1,+day,(+hour%12)+(pm?12:0),+minute));
  return +hour>=1&&+hour<=12&&+minute<60&&date.getUTCMonth()===+month-1&&date.getUTCDate()===+day
    ?date.toISOString().slice(0,19):null;
}

export function readDetail(csv,searchId,sourceTotal){
  const [headers,...records]=parseCsv(csv);
  const normalized=headers.map(value=>value.trim());
  if(new Set(normalized).size!==normalized.length||!fields.every(key=>normalized.includes(key))||
    searchId===2883&&!normalized.includes("currency"))throw Error("detail_headers_invalid");
  const rows=new Map(), duplicates=new Set(), unlocated=[], invalidDates=[], invalidMoney=[], currencyMismatch=[];
  let sorted=true,last=0n;
  for(const cells of records){
    if(cells.length!==normalized.length)throw Error("detail_row_width_invalid");
    const row=Object.fromEntries(normalized.map((key,i)=>[key,cells[i].trim()]));
    if(!/^[1-9]\d{0,17}$/.test(row.internal_id)||!row.document_number)throw Error("detail_identity_invalid");
    if(rows.has(row.internal_id)){duplicates.add(row.internal_id);continue;}
    const id=BigInt(row.internal_id);
    if(id<=last)sorted=false;
    last=id;
    if(!/^[1-9]\d*$/.test(row.location_id)||!row.location)unlocated.push(row.internal_id);
    const created=dates(row.created_at),modified=dates(row.last_modified_at);
    if(!created||!modified||modified<created)invalidDates.push(row.internal_id);
    const cents=money.map(key=>minorUnits(row[key]));
    if(BigInt(cents[0])<=0n||BigInt(cents[1])<0n||BigInt(cents[2])<=0n||
      BigInt(cents[0])-BigInt(cents[1])!==BigInt(cents[2]))invalidMoney.push(row.internal_id);
    if(searchId===2883&&row.currency!=="USD")currencyMismatch.push(row.internal_id);
    rows.set(row.internal_id,{id:row.internal_id,number:row.document_number,location:row.location_id,
      locationName:row.location,created,modified,cents});
  }
  return {rows, count:records.length,sourceTotal,unique:rows.size,sorted,duplicates:[...duplicates],
    unlocated,invalidDates,invalidMoney,currencyMismatch};
}

export function summarize(rows) {
  const totals=new Map();
  for(const row of rows.values()){
    const bucket=totals.get(row.location)??{count:0,location:row.locationName,cents:[0n,0n,0n],modified:null};
    bucket.count++;
    bucket.cents=bucket.cents.map((value,i)=>value+BigInt(row.cents[i]));
    if(row.modified&&(!bucket.modified||row.modified>bucket.modified))bucket.modified=row.modified;
    totals.set(row.location,bucket);
  }
  return Object.fromEntries([...totals].map(([id,bucket])=>[id,{...bucket,cents:bucket.cents.map(String)}]));
}

export function detailDifferences(left,right){
  const output=[];
  for(const id of new Set([...left.rows.keys(),...right.rows.keys()])){
    const a=left.rows.get(id),b=right.rows.get(id);
    if(!a||!b||a.number!==b.number||a.location!==b.location||a.created!==b.created||
      a.modified!==b.modified||a.cents.some((value,i)=>value!==b.cents[i])){
      output.push({id,left:a??null,right:b??null});
    }
  }
  return output;
}

export function readOriginalControl(csv){
  const [header,...records]=parseCsv(csv);
  const expected=["location","location_id","Count of invoice_count","Sum of amount","Sum of amount_paid",
    "Sum of amount_remaining","Maximum of last_modified_at"];
  if(JSON.stringify(header)!==JSON.stringify(expected))throw Error("control_headers_invalid");
  const rows=records.map((row,index)=>{
    const [location,id,count,...rest]=row.map(x=>x.trim());
    if(row.length!==7||!/^\d+$/.test(count))throw Error("control_row_invalid");
    const total=index===records.length-1&&/^total$/i.test(location)&&!id;
    if(!total&&!/^[1-9]\d*$/.test(id))throw Error("control_location_invalid");
    return {location,id,count:Number(count),cents:rest.slice(0,3).map(x=>minorUnits(x)),modified:dates(rest[3]),total};
  });
  const total=rows.pop();
  if(!total?.total||new Set(rows.map(x=>x.id)).size!==rows.length)throw Error("control_scope_invalid");
  return {rows,total,locationSum:{
    count:rows.reduce((n,row)=>n+row.count,0),
    cents:money.map((_,i)=>rows.reduce((n,row)=>n+BigInt(row.cents[i]),0n).toString()),
  }};
}

export function assessDocumentaryWindow(captures,now=Date.now()){
  const expected=[2895,2883,2883,2895];
  const issues=new Set();
  if(captures.length!==expected.length)return {eligible:false,issues:["requires_four_documentary_captures"]};
  let first=0,last=0;
  for(const [index,capture] of captures.entries()){
    const start=Date.parse(capture.startedAt),end=Date.parse(capture.finishedAt);
    if(capture.id!==expected[index]||!/^[a-f0-9]{64}$/.test(capture.sha256??"")||
      !Number.isFinite(start)||!Number.isFinite(end)||start<last||end<start||end>now){
      issues.add("capture_identity_or_order_invalid");
    }
    if(index===0)first=start;
    last=end;
    const d=capture.detail;
    if(!d||d.unique===0||d.count!==d.unique||d.sourceTotal!==d.unique||
      d.duplicates.length||d.unlocated.length||d.invalidDates.length||d.invalidMoney.length||
      d.currencyMismatch.length||capture.id===2895&&!d.sorted){
      issues.add("documentary_population_invalid");
    }
  }
  if(now-first>12*60000)issues.add("capture_window_expired");
  if(captures.every(capture=>capture.detail)&&
    captures.slice(1).some(capture=>detailDifferences(captures[0].detail,capture.detail).length)){
    issues.add("documentary_cuts_differ");
  }
  return {eligible:issues.size===0,issues:[...issues]};
}
