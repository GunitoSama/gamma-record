// One small, ordinary test purchase at Chutes, written down as a receipt.
//
//   CHUTES_API_KEY=... node src/buy/chutes.js [--models a,b,c] [--dry-run]
//
// What it does, in order:
//   1. Reads the account (balance if Chutes reports one), discounts and quotas.
//   2. Reads Chutes' public price list and picks the three cheapest text models
//      (or the ones named with --models).
//   3. Sends each model the same short, everyday question (a few hundred tokens at most).
//   4. Waits, reads the balance again, and compares what was charged with what the price list says.
//   5. Looks up the same models on OpenRouter's public price list for an outside price.
//   6. Saves everything as purchases/<date>-chutes.json and prints a plain summary.
//
// Safety: the key is never printed or saved. It refuses to run if the worst case for the whole
// test is over SPEND_CAP_USD. It sends one request per model, nothing in parallel (Chutes' terms
// allow benchmarking but forbid overloading the service).

import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const SPEND_CAP_USD = 0.05;
const MAX_TOKENS = 200;
const PROMPT = 'In two short sentences, explain what a checksum is and why it is useful.';
const API = 'https://api.chutes.ai';
const LLM = 'https://llm.chutes.ai/v1';

function loadKey() {
  if (process.env.CHUTES_API_KEY) return process.env.CHUTES_API_KEY.trim();
  for (const file of ['.env', '../taoroute-main/.env']) {
    if (!existsSync(file)) continue;
    const m = readFileSync(file, 'utf8').match(/^\s*CHUTES_API_KEY\s*=\s*"?([^"\n]+)"?/m);
    if (m) return m[1].trim();
  }
  throw new Error('No Chutes key found. Set CHUTES_API_KEY or put it in a .env file.');
}

function args() {
  const out = { models: null, dryRun: false };
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--models') out.models = a[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a[i] === '--dry-run') out.dryRun = true;
  }
  return out;
}

async function getJson(url, key) {
  const started = Date.now();
  try {
    const res = await fetch(url, { headers: key ? { Authorization: `Bearer ${key}` } : {} });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = text.slice(0, 500); }
    return { ok: res.ok, status: res.status, ms: Date.now() - started, body };
  } catch (err) {
    return { ok: false, status: 0, ms: Date.now() - started, body: String(err.message || err) };
  }
}

// Chutes' price list has been seen both per token and per million tokens. Treat tiny numbers as per token.
export function perMillion(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n > 0 && n < 0.001 ? n * 1e6 : n;
}

export function priceOf(model) {
  const p = model.pricing || {};
  return { input: perMillion(p.prompt ?? p.input), output: perMillion(p.completion ?? p.output) };
}

export function costUsd(price, usage) {
  if (!price || price.input == null || price.output == null || !usage) return null;
  return (usage.prompt_tokens * price.input + usage.completion_tokens * price.output) / 1e6;
}

// Find any number that looks like a balance in the account reply, without guessing too hard.
export function findBalance(me) {
  if (!me || typeof me !== 'object') return null;
  for (const key of ['balance', 'balance_usd', 'credits', 'credit_balance', 'available_balance']) {
    if (typeof me[key] === 'number') return { field: key, value: me[key] };
    if (typeof me[key] === 'string' && Number.isFinite(Number(me[key]))) return { field: key, value: Number(me[key]) };
  }
  return null;
}

export function baseName(id) {
  return String(id).toLowerCase().split('/').pop().replace(/-tee$/, '').replace(/[^a-z0-9.]+/g, '-');
}

function isTextModel(m) {
  const id = String(m.id).toLowerCase();
  if (/uncensored|abliterat|embed|whisper|tts|vision-only|image|rerank/.test(id)) return false;
  const p = priceOf(m);
  return p.input != null && p.output != null && p.input + p.output > 0;
}

async function ask(model, key) {
  const started = Date.now();
  try {
    const res = await fetch(`${LLM}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: MAX_TOKENS, messages: [{ role: 'user', content: PROMPT }] }),
      signal: AbortSignal.timeout(120_000),
    });
    const text = await res.text();
    const ms = Date.now() - started;
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    if (!res.ok || !body) return { ok: false, status: res.status, ms, error: (body?.detail || body?.error?.message || text).toString().slice(0, 300) };
    const choice = body.choices?.[0] || {};
    const answer = choice.message?.content || '';
    return {
      ok: true, status: res.status, ms,
      usage: body.usage || null,
      finish_reason: choice.finish_reason || null,
      answer_chars: answer.length,
      answer_preview: answer.slice(0, 160),
      empty_answer: answer.trim().length === 0,
    };
  } catch (err) {
    return { ok: false, status: 0, ms: Date.now() - started, error: String(err.message || err) };
  }
}

async function main() {
  const opts = args();
  const key = loadKey();
  const now = new Date();
  const receipt = { service: 'Chutes (SN64)', rail: 'card credit (prepaid USD balance)', started_utc: now.toISOString(), prompt: PROMPT, max_tokens: MAX_TOKENS, spend_cap_usd: SPEND_CAP_USD };

  const me = await getJson(`${API}/users/me`, key);
  receipt.account_check = { ok: me.ok, status: me.status, fields: me.body && typeof me.body === 'object' ? Object.keys(me.body) : null };
  receipt.balance_before = findBalance(me.body);
  const discounts = await getJson(`${API}/users/me/discounts`, key);
  receipt.discounts = discounts.ok ? discounts.body : { status: discounts.status };
  const quotas = await getJson(`${API}/users/me/quotas`, key);
  receipt.quotas = quotas.ok ? quotas.body : { status: quotas.status };

  const list = await getJson(`${LLM}/models`, null);
  if (!list.ok) throw new Error(`Could not read the Chutes price list (HTTP ${list.status}).`);
  const models = list.body.data || [];
  receipt.models_listed = models.length;

  let chosen;
  if (opts.models) {
    chosen = opts.models.map((id) => models.find((m) => m.id === id) || { id, pricing: {} });
  } else {
    chosen = models.filter(isTextModel).sort((a, b) => {
      const pa = priceOf(a), pb = priceOf(b);
      return (pa.input + pa.output) - (pb.input + pb.output);
    }).slice(0, 3);
  }

  // Worst case: prompt is ~30 tokens, answer is at most MAX_TOKENS.
  const worst = chosen.reduce((sum, m) => sum + (costUsd(priceOf(m), { prompt_tokens: 60, completion_tokens: MAX_TOKENS }) ?? 0.01), 0);
  receipt.worst_case_usd = worst;
  if (worst > SPEND_CAP_USD) throw new Error(`Worst case $${worst.toFixed(4)} is over the $${SPEND_CAP_USD} cap. Nothing was bought.`);

  const outside = await getJson('https://openrouter.ai/api/v1/models', null);
  const orModels = outside.ok ? outside.body.data || [] : [];

  receipt.calls = [];
  for (const m of chosen) {
    const price = priceOf(m);
    const row = { model: m.id, listed_price_per_million: price };
    const match = orModels.find((o) => baseName(o.id) === baseName(m.id));
    row.openrouter = match ? { id: match.id, price_per_million: priceOf(match) } : null;
    if (opts.dryRun) { receipt.calls.push(row); continue; }
    Object.assign(row, await ask(m.id, key));
    row.cost_by_price_list_usd = costUsd(price, row.usage);
    receipt.calls.push(row);
    await new Promise((r) => setTimeout(r, 2000)); // one at a time, gently
  }

  if (!opts.dryRun) {
    await new Promise((r) => setTimeout(r, 90_000)); // give billing a moment to catch up
    const after = await getJson(`${API}/users/me`, key);
    receipt.balance_after = findBalance(after.body);
  }
  const expected = receipt.calls.reduce((s, c) => s + (c.cost_by_price_list_usd || 0), 0);
  receipt.expected_charge_usd = expected;
  if (receipt.balance_before && receipt.balance_after) {
    receipt.actual_charge_usd = receipt.balance_before.value - receipt.balance_after.value;
  }
  receipt.finished_utc = new Date().toISOString();

  mkdirSync('purchases', { recursive: true });
  const file = join('purchases', `${now.toISOString().slice(0, 10)}-chutes${opts.dryRun ? '-dry' : ''}.json`);
  writeFileSync(file, JSON.stringify(receipt, null, 2));

  console.log(`\nChutes test ${opts.dryRun ? '(dry run, nothing bought)' : 'purchase'} - ${receipt.started_utc}`);
  console.log(`Account reachable: ${me.ok ? 'yes' : `no (HTTP ${me.status})`}; balance shown: ${receipt.balance_before ? `$${receipt.balance_before.value}` : 'not reported by the account endpoint'}`);
  for (const c of receipt.calls) {
    const outsideTxt = c.openrouter ? `OpenRouter $${c.openrouter.price_per_million.input}/$${c.openrouter.price_per_million.output}` : 'not on OpenRouter';
    const result = opts.dryRun ? '' : c.ok ? ` -> OK in ${(c.ms / 1000).toFixed(1)}s, ${c.usage?.prompt_tokens ?? '?'}+${c.usage?.completion_tokens ?? '?'} tokens, $${(c.cost_by_price_list_usd ?? 0).toFixed(6)}${c.empty_answer ? ', EMPTY ANSWER' : ''}` : ` -> FAILED (HTTP ${c.status}): ${c.error}`;
    console.log(`- ${c.model}: $${c.listed_price_per_million.input}/$${c.listed_price_per_million.output} per M tokens (${outsideTxt})${result}`);
  }
  if (!opts.dryRun) {
    console.log(`Expected charge by price list: $${expected.toFixed(6)}`);
    console.log(receipt.actual_charge_usd != null ? `Balance moved by: $${receipt.actual_charge_usd.toFixed(6)}` : 'Balance change: not measurable from the API (check the Chutes dashboard and note it in the log).');
  }
  console.log(`Receipt saved: ${file}\n`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => { console.error(`Stopped: ${err.message}`); process.exit(1); });
}
