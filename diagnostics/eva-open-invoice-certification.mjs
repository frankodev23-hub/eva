import { createHash } from "node:crypto";

const digest = value => createHash("sha256").update(value).digest("hex");
const fingerprint = value => digest(JSON.stringify(value));
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);

function normalizeRows(rows) {
  const documents = new Map();
  for (const row of rows) {
    if (typeof row.id!=="string" || !/^[1-9]\d{0,17}$/.test(row.id) || !/^[A-Z]{3}$/.test(row.currency) ||
        typeof row.location!=="string" || !row.location.trim() || typeof row.remainingMinor!=="string" ||
        !/^[1-9]\d{0,17}$/.test(row.remainingMinor) || !Number.isFinite(Date.parse(row.modifiedAt))) {
      throw new TypeError("Invalid open invoice evidence");
    }
    if (documents.has(row.id)) throw new TypeError("Duplicate internal ID");
    documents.set(row.id, [row.id,row.currency,row.location,row.remainingMinor,row.modifiedAt]);
  }
  return [...documents.values()].sort((a,b)=>a[0].localeCompare(b[0],"en"));
}

function summarize(documents) {
  const amounts = new Map();
  for (const [,currency,location,balance] of documents) {
    const key = JSON.stringify([currency,location]);
    amounts.set(key,(amounts.get(key)??0n)+BigInt(balance));
  }
  const keyList = documents.map(doc=>doc[0]);
  return {
    unique:documents.length,
    keysHash:fingerprint(keyList),
    rowsHash:fingerprint(documents),
    totals:[...amounts].sort(([a],[b])=>a.localeCompare(b,"en"))
      .map(([key,total])=>[...JSON.parse(key),total.toString()]),
  };
}

export function makeManifest({captureId,scopeHash,startedAt,finishedAt,rawCsv,rawRows,rows}) {
  if (!captureId || !/^[a-f0-9]{64}$/.test(scopeHash) || !Number.isFinite(Date.parse(startedAt)) ||
      !Number.isFinite(Date.parse(finishedAt)) || Date.parse(startedAt)>Date.parse(finishedAt) ||
      !Buffer.isBuffer(rawCsv) || !Number.isSafeInteger(rawRows) || rawRows<0) {
    throw new TypeError("Invalid capture metadata");
  }
  const documents = normalizeRows(rows);
  if (rawRows<documents.length) throw new TypeError("Impossible raw row count");
  return {captureId,scopeHash,startedAt,finishedAt,rawRows,bytes:rawCsv.length,
    rawHash:digest(rawCsv),documents,...summarize(documents)};
}

export function assessPublication({runId,publishedAt,publishedRowsHash,first,second,source,previousKeys=[],resolvedAbsent=[]}) {
  if(!runId || !Number.isFinite(Date.parse(publishedAt))) throw new TypeError("Invalid publication");
  const left=new Map(first.documents.map(row=>[row[0],row]));
  const right=new Map(second.documents.map(row=>[row[0],row]));
  const onlyFirst=[...left.keys()].filter(id=>!right.has(id));
  const onlySecond=[...right.keys()].filter(id=>!left.has(id));
  const modified=[...left.keys()].filter(id=>right.has(id)&&!same(left.get(id),right.get(id)));
  const absent=[...new Set(previousKeys)].filter(id=>!left.has(id)||!right.has(id));
  const reasons=[];
  if(first.captureId===second.captureId || Date.parse(first.finishedAt)>Date.parse(second.startedAt) ||
     Date.parse(second.finishedAt)>Date.parse(publishedAt)) reasons.push("invalid_capture_sequence");
  if(first.scopeHash!==second.scopeHash) reasons.push("different_scope");
  if(first.rawRows!==first.unique || second.rawRows!==second.unique) reasons.push("download_parse_gap");
  if(onlyFirst.length||onlySecond.length||modified.length) reasons.push("captures_differ");
  if(publishedRowsHash!==first.rowsHash || publishedRowsHash!==second.rowsHash) reasons.push("publication_digest_mismatch");
  if(!source || !source.controlId || [first.captureId,second.captureId].includes(source.controlId) || !Number.isFinite(Date.parse(source.cutoff)) ||
     Date.parse(source.cutoff)<Date.parse(first.startedAt) || Date.parse(source.cutoff)>Date.parse(second.finishedAt) ||
     source.scopeHash!==first.scopeHash || source.count!==first.unique) reasons.push("independent_scope_or_count_missing");
  if(!source || source.keysHash!==first.keysHash || !same(source.totals,first.totals) ||
     !source.reconciliationId) reasons.push("financial_reconciliation_missing_or_different");
  const absentResolved=new Set(resolvedAbsent.filter(item=>item.evidenceId && ["closed","applied","excluded","scope_change"].includes(item.reason)).map(item=>item.id));
  if(absent.some(id=>!absentResolved.has(id))) reasons.push("unresolved_missing_documents");
  return {runId,publishedAt,publishedRowsHash,first,second,source:source??null,onlyFirst,onlySecond,modified,absent,
    resolvedAbsent,outcome:reasons.length?"provisional":"candidate_for_independent_review",reasons};
}
