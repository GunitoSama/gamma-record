// Targon (SN4): Gamma reaches Targon only through an account (gamma transfer to the org wallet),
// so requests are made with the account's API token, not a hotkey signature.
//
//   TARGON_API_KEY=... node src/buy/targon.js [--out dir] [--model id]
//
// Records: the org, credit before and after, the model list (raw), one ordinary chat request
// with the same prompt and 800-token cap as the Gamma panel, seconds and usage.
// The key is never printed or saved.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const API = 'https://api.targon.com';

async function call(method, path, key, body) {
  const started = Date.now();
  try {
    const res = await fetch(API + path, {
      method,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text.slice(0, 3000); }
    return { ok: res.ok, status: res.status, secs: (Date.now() - started) / 1000, body: json };
  } catch (err) {
    return { ok: false, status: 0, secs: (Date.now() - started) / 1000, body: String(err.message || err) };
  }
}

const priceOf = (t) => {
  for (const k of ['hourly_price', 'price_per_hour', 'running_price', 'running_hourly_price', 'price', 'cost_per_hour']) {
    const v = Number(t?.[k] ?? t?.pricing?.[k] ?? NaN);
    if (Number.isFinite(v)) return v;
  }
  return Infinity;
};

// Cheapest READY sandbox template (by any hourly price field it carries).
export function pickTemplate(body) {
  const items = Array.isArray(body?.items) ? body.items : Array.isArray(body) ? body : (body?.data || []);
  const ready = items.filter((t) => t && (t.uid || t.id) && (!t.status || String(t.status).toUpperCase() === 'READY'));
  ready.sort((x, y) => priceOf(x) - priceOf(y));
  return ready[0] || null;
}

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

async function main() {
  const key = (process.env.TARGON_API_KEY || '').trim();
  if (!key) throw new Error('TARGON_API_KEY is not set.');
  const a = process.argv.slice(2);
  const outDir = a.includes('--out') ? a[a.indexOf('--out') + 1] : (process.env.RECEIPT_DIR || 'purchases');

  // Targon's /v1 inference API answers 410 Gone (Dec 12 2026); it now sells compute.
  // The ordinary request is the smallest sandbox: create, run one command, delete.
  const r = { kind: 'targon account use', service: 'Targon', netuid: 4, started: new Date().toISOString(), calls: [] };
  const step = async (name, method, path, body) => { const res = await call(method, path, key, body); r.calls.push({ step: name, method, path, ...res }); return res; };
  const orgs = await step('list orgs', 'GET', '/tha/v3/orgs');
  const org = (orgs.body?.items || [])[0] || null;
  const slug = org?.slug;
  r.org_slug = slug;
  r.org_credits_field_before = org?.credits ?? null;
  if (!slug) throw new Error('No Targon organization found.');
  const base = `/tha/v3/orgs/${encodeURIComponent(slug)}`;
  r.credits_before = (await step('credits before', 'GET', `${base}/credits`)).body;
  const templates = await step('list sandbox templates', 'GET', `${base}/sandbox-templates`);
  const t = pickTemplate(templates.body);
  r.template = t;
  if (t) {
    const name = `sl-${Date.now().toString(36)}`;
    const made = await step('create sandbox', 'POST', `${base}/workloads`, {
      type: 'SANDBOX', name, image: t.uid || t.id, sandbox_config: { idle_timeout_sec: 300, ttl_sec: 900 },
    });
    const uid = made.body?.uid || made.body?.workload_uid || made.body?.id || made.body?.workload?.uid;
    r.workload_uid = uid || null;
    if (uid) {
      try {
        await step('deploy', 'POST', `${base}/workloads/${uid}/deploy`);
        for (let i = 0; i < 18; i++) {
          await sleep(10000);
          const st = await step(`state at ${(i + 1) * 10} s`, 'GET', `${base}/workloads/${uid}/state`);
          const s = JSON.stringify(st.body || '').toUpperCase();
          if (/RUNNING|READY|ACTIVE/.test(s) || /FAIL|ERROR/.test(s)) break;
        }
        const ex = await step('run a command', 'POST', `${base}/workloads/${uid}/exec`, { cmd: 'echo hello && uname -a', timeout_sec: 60 });
        r.ok = ex.ok;
      } finally {
        await step('delete sandbox', 'DELETE', `${base}/workloads/${uid}`);
      }
    }
  }
  await sleep(20000);
  r.credits_after = (await step('credits after', 'GET', `${base}/credits`)).body;
  r.finished = new Date().toISOString();

  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `${r.started.slice(0, 13)}${r.started.slice(14, 16)}-sn4-use.json`);
  writeFileSync(file, JSON.stringify(r, null, 2));
  console.log(`Receipt saved: ${file}`);
  for (const c of r.calls) console.log(`- ${c.step}: HTTP ${c.status} ${c.secs}s ${JSON.stringify(c.body).slice(0, c.ok ? 300 : 600)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => { console.error(String(err.message || err)); process.exit(1); });
}
