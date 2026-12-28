// Counts our repeated test requests per service from the private purchase records, for receipts/checks.json.
//
//   node scripts/hourly-checks.mjs <folder of purchase records>
//
// It prints every service it finds. Nothing is written: a person copies the rows that may be published into
// receipts/checks.json, because that file is public (see receipts/README.md). A service whose record includes
// failed requests is asked about first and is not copied in until then.
//
// A check counts as answered when every step of it succeeded. A check that failed on our own side
// (our chain connection was rate limited, our account had no credit, or our own price cap refused the offer)
// is left out of both numbers.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Our own mistakes, not the service's: chain-node rate limits, our GPU price cap, and our picker sending a chat request to a model the service lists as a decisions model (KubeTEE).
const OURS = [/RPC endpoint rate limited this source/, /max_price_per_gpu_hour/, /is a decisions model and does not answer chat requests/];

export function tally(records) {
  const by = new Map();
  for (const r of records) {
    if (!r || typeof r.netuid !== 'number' || typeof r.started !== 'string') continue;
    const calls = Array.isArray(r.calls) ? r.calls : [];
    let ok;
    let ours = false;
    if (typeof r.ok === 'boolean') ok = r.ok;
    else if (calls.length > 0 && calls.every((c) => c.rc === undefined || c.rc === null)) { ok = false; ours = true; } // account-based check that stopped before it could ask: no credit
    else ok = calls.length > 0 && (calls.every((c) => c.rc === 0) || (calls.at(-1).rc === 0 && /again/.test(calls.at(-1).step ?? '')));
    if (calls.length === 0 && typeof r.ok !== 'boolean') ours = true;
    if (!ok && calls.some((c) => c.rc && OURS.some((p) => p.test(String(c.stderr ?? ''))))) ours = true;
    const day = r.started.slice(0, 10);
    const s = by.get(r.netuid) ?? { netuid: r.netuid, service: r.service, since: null, through: null, checks: 0, answered: 0, lastMiss: null, leftOut: 0 };
    if (ours) { s.leftOut += 1; by.set(r.netuid, s); continue; }
    s.checks += 1;
    if (ok) s.answered += 1; else if (!s.lastMiss || day > s.lastMiss) s.lastMiss = day;
    if (!s.since || day < s.since) s.since = day;
    if (!s.through || day > s.through) s.through = day;
    by.set(r.netuid, s);
  }
  return [...by.values()].sort((a, b) => a.netuid - b.netuid);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  if (!dir) { console.error('Give the folder of purchase records.'); process.exit(1); }
  const records = readdirSync(dir).filter((f) => f.endsWith('-use.json')).map((f) => { try { return JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { return null; } });
  const rows = tally(records);
  for (const s of rows) console.error(`SN${s.netuid} ${s.service}: ${s.answered} of ${s.checks} (${s.checks ? ((s.answered / s.checks) * 100).toFixed(1) : '-'}%), ${s.since} to ${s.through}, last miss ${s.lastMiss ?? 'none'}, left out as ours ${s.leftOut}`);
  console.log(JSON.stringify(rows, null, 2));
}
