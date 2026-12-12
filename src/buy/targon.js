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
const MAX_TOKENS = 800;
const PROMPT = 'In two short sentences, explain what a checksum is and why it is useful.';
const SKIP = /(embed|rerank|whisper|tts|image|vision-only|guard|uncensored)/i;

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

// Cheapest listed text model if prices are given, else the first listed text model.
export function pickModel(list) {
  const items = Array.isArray(list?.data) ? list.data : Array.isArray(list) ? list : [];
  const text = items.filter((m) => m && m.id && !SKIP.test(m.id));
  const price = (m) => {
    const p = m.pricing || {};
    const v = Number(p.completion ?? p.output ?? p.completion_price ?? NaN);
    return Number.isFinite(v) ? v : Infinity;
  };
  text.sort((a, b) => price(a) - price(b));
  return text[0]?.id || null;
}

async function main() {
  const key = (process.env.TARGON_API_KEY || '').trim();
  if (!key) throw new Error('TARGON_API_KEY is not set.');
  const a = process.argv.slice(2);
  const outDir = a.includes('--out') ? a[a.indexOf('--out') + 1] : (process.env.RECEIPT_DIR || 'purchases');
  const forced = a.includes('--model') ? a[a.indexOf('--model') + 1] : null;

  const r = { kind: 'targon account use', service: 'Targon', netuid: 4, started: new Date().toISOString(), prompt: PROMPT, max_tokens: MAX_TOKENS };
  r.orgs = await call('GET', '/tha/v3/orgs', key);
  const orgs = Array.isArray(r.orgs.body) ? r.orgs.body : (r.orgs.body?.data || r.orgs.body?.orgs || []);
  const slug = orgs[0]?.slug || orgs[0]?.org_slug || orgs[0]?.name || null;
  r.org_slug = slug;
  if (slug) {
    r.credits_before = await call('GET', `/tha/v3/orgs/${encodeURIComponent(slug)}/credits`, key);
    r.wallet = await call('GET', `/tha/v3/orgs/${encodeURIComponent(slug)}/wallet`, key);
  }
  r.models = await call('GET', '/v1/models', key);
  r.model = forced || pickModel(r.models.body);
  if (r.model) {
    r.chat = await call('POST', '/v1/chat/completions', key, {
      model: r.model, max_tokens: MAX_TOKENS, messages: [{ role: 'user', content: PROMPT }],
    });
    r.ok = r.chat.ok && !!r.chat.body?.choices?.[0]?.message?.content;
    await new Promise((res) => setTimeout(res, 20000));
    if (slug) r.credits_after = await call('GET', `/tha/v3/orgs/${encodeURIComponent(slug)}/credits`, key);
  }
  r.finished = new Date().toISOString();

  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `${r.started.slice(0, 13)}${r.started.slice(14, 16)}-sn4-use.json`);
  writeFileSync(file, JSON.stringify(r, null, 2));
  console.log(`Receipt saved: ${file}`);
  const short = (x) => JSON.stringify(x?.body ?? x).slice(0, 400);
  console.log(`orgs: HTTP ${r.orgs.status} slug=${slug}`);
  console.log(`credits before: ${short(r.credits_before)}`);
  console.log(`wallet: ${short(r.wallet)}`);
  console.log(`models: HTTP ${r.models.status} ${short(r.models).slice(0, 300)}`);
  console.log(`chat with ${r.model}: HTTP ${r.chat?.status} ok=${r.ok} ${r.chat?.secs}s usage=${JSON.stringify(r.chat?.body?.usage)}`);
  if (!r.ok) console.log(`chat body: ${short(r.chat)}`);
  console.log(`credits after: ${short(r.credits_after)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => { console.error(String(err.message || err)); process.exit(1); });
}
