// Outside baseline: the same short request the Gamma panel sends, bought at OpenRouter with
// card credit, so "price against elsewhere" rests on our own receipts on both sides.
//
//   OPENROUTER_API_KEY=... node src/buy/openrouter.js [--models a,b] [--dry-run] [--out dir]
//
// For each model it records: the OpenRouter model matched, its published price, the answer
// (raw), seconds, tokens, and what OpenRouter says it charged (usage.cost and the generation
// record). Credit is read before and after. One request per model, one at a time.
// The key is never printed or saved. Refuses to run if the worst case is over SPEND_CAP_USD.

import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SPEND_CAP_USD = 0.25;
const MAX_TOKENS = 800; // same cap as the Gamma panel
const PROMPT = 'In two short sentences, explain what a checksum is and why it is useful.';
const API = 'https://openrouter.ai/api/v1';

// The models the Gamma panel buys at each service (from its receipts), by the name used there.
export const PANEL_MODELS = {
  'Chutes (SN64)': 'thinkingmachines/Inkling-2-Mini-TEE',
  'KubeTEE (SN90)': 'moonshotai/kimi-k3.1-pro-tee',
  'Engy (SN53)': 'deepseek-v4-flash-0731',
  'saygm (SN28)': 'claude-fable-5',
  'Ditto (SN118)': 'openai/gpt-6-luna',
  'Yugos (SN34)': 'qwen3.7-max',
  'Chutes (SN64) DeepSeek 1214': 'deepseek-ai/DeepSeek-V4.1-Flash-1214-TEE', // listed Dec 14-15
};

// Exact OpenRouter ids where the name rule below would be ambiguous (date-suffixed versions).
export const OR_SLUGS = {
  'deepseek-ai/DeepSeek-V4.1-Flash-1214-TEE': 'deepseek/deepseek-v4.1-flash-1214',
};

// "thinkingmachines/Inkling-2-Mini-TEE" -> "inkling-2-mini"; drops vendor, -tee, date suffixes.
export function baseName(id) {
  return String(id).toLowerCase().split('/').pop().replace(/:.*$/, '').replace(/-tee$/, '')
    .replace(/-\d{4}$/, '').replace(/[._]/g, '-');
}

// Pick the OpenRouter model for a panel model: exact base-name match first, then the
// shortest OpenRouter id whose base name starts with ours. Null if nothing fits.
export function matchModel(panelId, orModels) {
  if (OR_SLUGS[panelId]) return orModels.find((m) => m.id === OR_SLUGS[panelId]) || null;
  const want = baseName(panelId);
  const plain = orModels.filter((m) => !String(m.id).includes(':'));
  const exact = plain.find((m) => baseName(m.id) === want);
  if (exact) return exact;
  const starts = plain.filter((m) => baseName(m.id).startsWith(want)).sort((a, b) => a.id.length - b.id.length);
  return starts[0] || null;
}

export function worstCaseUsd(model, promptTokens = 100, maxTokens = MAX_TOKENS) {
  const p = model?.pricing || {};
  return promptTokens * Number(p.prompt || 0) + maxTokens * Number(p.completion || 0) + Number(p.request || 0);
}

async function call(method, path, key, body) {
  const started = Date.now();
  try {
    const res = await fetch(API + path, {
      method,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'Subnet Ledger baseline' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text.slice(0, 2000); }
    return { ok: res.ok, status: res.status, secs: (Date.now() - started) / 1000, body: json };
  } catch (err) {
    return { ok: false, status: 0, secs: (Date.now() - started) / 1000, body: String(err.message || err) };
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Same windows as the weekly Gamma text job (gamma.py job_text): 12,000-character windows of the
// licence corpus, 100 windows, same instruction. Used to re-send chosen windows to one model here.
const JOB_WINDOW = 12000;
const JOB_INSTRUCTION = 'Summarise the following licence excerpt for a busy engineer in 5 short bullet points. Excerpt:\n\n';
const WINDOWS_CAP_USD = 1.0;
const WINDOWS_MAX_TOKENS = 1000; // answers to this job run ~450 tokens; keeps the worst case under the cap at Claude prices

async function windowsRun(key, model, windows, outDir) {
  const corpus = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'fixtures', 'license-corpus.txt'), 'utf8');
  const step = Math.max(1, Math.floor((corpus.length - JOB_WINDOW) / 100));
  const receipt = { kind: 'outside baseline, weekly-job windows', provider: 'OpenRouter', model, windows, max_tokens: WINDOWS_MAX_TOKENS, started: new Date().toISOString(), items: [] };
  receipt.credits_before = await call('GET', '/credits', key);
  const list = await call('GET', '/models', key);
  const m = (list.body?.data || []).find((x) => x.id === model) || matchModel(model, list.body?.data || []);
  receipt.openrouter_model = m?.id || null;
  receipt.published_price = m?.pricing || null;
  if (!m) throw new Error(`Model ${model} not listed at OpenRouter. Nothing bought.`);
  const worst = windows.length * (4500 * Number(m.pricing.prompt || 0) + WINDOWS_MAX_TOKENS * Number(m.pricing.completion || 0));
  receipt.worst_case_usd = worst;
  if (worst > WINDOWS_CAP_USD) throw new Error(`Worst case $${worst.toFixed(4)} is over the $${WINDOWS_CAP_USD} cap. Nothing bought.`);
  for (const i of windows) {
    const text = corpus.slice(i * step, i * step + JOB_WINDOW);
    const res = await call('POST', '/chat/completions', key, { model: m.id, max_tokens: WINDOWS_MAX_TOKENS, usage: { include: true }, messages: [{ role: 'user', content: JOB_INSTRUCTION + text }] });
    const msg = res.body?.choices?.[0]?.message || {};
    receipt.items.push({ window: i, status: res.status, secs: res.secs, answered: !!msg.content, refusal: msg.refusal ?? null,
      finish_reason: res.body?.choices?.[0]?.finish_reason ?? null, usage: res.body?.usage ?? null, provider: res.body?.provider ?? null,
      error: res.ok ? null : res.body, content_start: typeof msg.content === 'string' ? msg.content.slice(0, 200) : null });
    await sleep(2000);
  }
  await sleep(10000);
  receipt.credits_after = await call('GET', '/credits', key);
  receipt.finished = new Date().toISOString();
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `${receipt.started.slice(0, 16).replace(/[-:]/g, '')}-openrouter-windows.json`);
  writeFileSync(file, JSON.stringify(receipt, null, 2));
  for (const it of receipt.items) console.log(`window ${it.window}: HTTP ${it.status} answered=${it.answered} refusal=${String(it.refusal).slice(0, 80)} cost=${it.usage?.cost}`);
}

async function main() {
  const key = (process.env.OPENROUTER_API_KEY || '').trim();
  if (!key) throw new Error('OPENROUTER_API_KEY is not set.');
  const a = process.argv.slice(2);
  if (a.includes('--windows')) {
    const out = a.includes('--out') ? a[a.indexOf('--out') + 1] : (process.env.RECEIPT_DIR || 'purchases');
    const model = a.includes('--model') ? a[a.indexOf('--model') + 1] : null;
    if (!model) throw new Error('--windows needs --model <openrouter id>');
    return windowsRun(key, model, a[a.indexOf('--windows') + 1].split(',').map(Number), out);
  }
  const dryRun = a.includes('--dry-run');
  const outDir = a.includes('--out') ? a[a.indexOf('--out') + 1] : (process.env.RECEIPT_DIR || 'purchases');
  const only = a.includes('--models') ? a[a.indexOf('--models') + 1].split(',') : null;

  const receipt = { kind: 'outside baseline', provider: 'OpenRouter', started: new Date().toISOString(), prompt: PROMPT, max_tokens: MAX_TOKENS, items: [] };
  receipt.key_check = await call('GET', '/key', key);
  receipt.credits_before = await call('GET', '/credits', key);
  const list = await call('GET', '/models', key);
  const orModels = Array.isArray(list.body?.data) ? list.body.data : [];
  receipt.models_listed = orModels.length;

  const panel = Object.entries(PANEL_MODELS).filter(([, id]) => !only || only.includes(id));
  let worst = 0;
  for (const [service, panelId] of panel) {
    const m = matchModel(panelId, orModels);
    receipt.items.push({ service, panel_model: panelId, openrouter_model: m?.id || null, published_price: m?.pricing || null });
    if (m) worst += worstCaseUsd(m);
  }
  receipt.worst_case_usd = worst;
  if (worst > SPEND_CAP_USD) throw new Error(`Worst case $${worst.toFixed(4)} is over the $${SPEND_CAP_USD} cap. Nothing bought.`);

  for (const item of receipt.items) {
    if (!item.openrouter_model) { item.note = 'no matching model at OpenRouter'; continue; }
    if (dryRun) continue;
    const res = await call('POST', '/chat/completions', key, {
      model: item.openrouter_model, max_tokens: MAX_TOKENS, usage: { include: true },
      messages: [{ role: 'user', content: PROMPT }],
    });
    item.response = res;
    item.secs = res.secs;
    item.ok = res.ok && !!res.body?.choices?.[0]?.message?.content;
    item.charged_usd = res.body?.usage?.cost ?? null;
    item.provider = res.body?.provider ?? null;
    const id = res.body?.id;
    if (id) {
      await sleep(3000);
      item.generation = await call('GET', `/generation?id=${encodeURIComponent(id)}`, key);
    }
    await sleep(2000);
  }
  await sleep(10000);
  receipt.credits_after = await call('GET', '/credits', key);
  receipt.finished = new Date().toISOString();

  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `${receipt.started.slice(0, 16).replace(/[-:]/g, '').replace('T', 'T')}-openrouter.json`);
  writeFileSync(file, JSON.stringify(receipt, null, 2));
  console.log(`Receipt saved: ${file}`);
  console.log(`Key check: HTTP ${receipt.key_check.status}. Credits before: ${JSON.stringify(receipt.credits_before.body?.data ?? receipt.credits_before.body).slice(0, 200)}`);
  for (const i of receipt.items) {
    console.log(`- ${i.service}: ${i.panel_model} -> ${i.openrouter_model ?? 'none'} | ok=${i.ok ?? '-'} ${i.secs ?? '-'}s charged=${i.charged_usd ?? '-'} provider=${i.provider ?? '-'} price=${JSON.stringify(i.published_price)}`);
  }
  console.log(`Credits after: ${JSON.stringify(receipt.credits_after.body?.data ?? receipt.credits_after.body).slice(0, 200)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => { console.error(String(err.message || err)); process.exit(1); });
}
