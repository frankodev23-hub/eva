import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseCsv, validateEvCsv } from '../integrations/netsuite-browser/ev-csv.mjs';

const sha = input => createHash('sha256').update(input).digest('hex');
const date = /^\d{4}-\d{2}-\d{2}$/;
const sources = new Map([
  ['invoices', 37503], ['creditMemos', 11740], ['payments', 31719], ['paymentApplications', 45715],
]);
const folder = process.argv[2];
const output = process.argv[3] ? createWriteStream(process.argv[3], { flags: 'wx' }) : process.stdout;
if (!folder) throw Error('Supply the private directory containing the 52 verified captures.');
const files = (await readdir(folder)).filter(name => name.endsWith('.json')).sort();
if (files.length !== 52) throw Error('Expected exactly 52 capture manifests.');
const captures = new Map(Array.from(sources.keys(), source => [source, []]));
const literal = value => "'" + String(value).replaceAll("'", "''") + "'";

for (const name of files) {
  const m = JSON.parse(await readFile(join(folder, name), 'utf8'));
  const { source, first, last, rows, sha256, capturedAt } = m;
  if (!sources.has(source) || !date.test(first) || !date.test(last)
    || !Number.isSafeInteger(rows) || !Number.isFinite(Date.parse(capturedAt))
    || name !== [source, first, last].join('-') + '.json') throw Error('Invalid manifest: ' + name);
  const raw = await readFile(join(folder, name.replace(/\.json$/, '.csv')));
  if (sha(raw) !== sha256) throw Error('File hash mismatch: ' + name);
  const csv = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  if (validateEvCsv(source, csv).rows !== rows) throw Error('File count mismatch: ' + name);
  const records = parseCsv(csv);
  const headers = records.shift().map(h => h.trim());
  const data = records.map(record => Object.fromEntries(headers.flatMap((key, index) =>
    source === 'payments' && ['amount_paid', 'amount_remaining'].includes(key) ? [] : [[key, record[index]]])));
  const encoded = JSON.stringify(data);
  captures.get(source).push({ first, last, rows, capturedAt, sha256, bytes: raw.length, encoded });
}

for (const [source, blocks] of captures) {
  let next = '2025-12-16';
  for (const b of blocks) {
    if (b.first !== next || b.last < b.first) throw Error('Coverage gap or overlap in ' + source);
    next = new Date(Date.parse(b.last) + 86400000).toISOString().slice(0, 10);
  }
  if (blocks.length !== 13 || next !== '2026-12-17' || blocks.reduce((sum, b) => sum + b.rows, 0) !== sources.get(source)) {
    throw Error('Annual coverage total mismatch in ' + source);
  }
}

output.write("\\set ON_ERROR_STOP on\nset standard_conforming_strings=on;\nset lock_timeout='2s';\nset statement_timeout='60s';\n");
output.write("select eva_compact.capacity() as initial_capacity;\n");
for (const [source, blocks] of captures) for (const b of blocks) {
  const args = [source, b.first, b.last, b.sha256, b.capturedAt].map(literal).join(',');
  output.write(
    "select " + literal(source) + " as source," + literal(b.first) + " as first_day, "
    + "private.eva_load_financial_history((select id from public.companies where netsuite_account='5616726' and lower(btrim(name))='cad import inc'),"
    + args + "," + b.bytes + "," + b.rows + "," + literal(b.encoded) + "," + literal(sha(b.encoded)) + ") as result;\n",
  );
}
output.write("select eva_compact.capacity() as final_capacity;\n");

if (output !== process.stdout) {
  output.end();
  await finished(output);
}
