// Reads X for Bittensor news on a watchlist and writes a locked digest.
//
// It uses the same X sign-in as the daily post (the saved, locked refresh token), so it must never
// run at the same time as the posting job: the workflow shares the "daily-reading" concurrency group.
// The renewed sign-in is saved before any search, and everything else in the saved state
// (such as the date of the last post) is kept as it was.
//
// The digest is locked with a public key, so only someone holding the matching private key can read it.
// Nothing about the posts found is printed to the job log, only counts and the estimated cost.
import { constants, createCipheriv, createDecipheriv, privateDecrypt, publicEncrypt, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { chooseRefreshToken, lockState, refreshAccess, unlockState } from './client.js';

export const X_SEARCH_URL = 'https://api.x.com/2/tweets/search/recent';
// Pay-per-use prices from docs.x.com/x-api/getting-started/pricing (checked Dec 8 2026).
// The same post or user fetched again within one UTC day is not charged twice; this estimate ignores that, so it runs high.
export const PRICE = { post: 0.005, user: 0.01 };

// ---- Locking the digest (RSA-OAEP wraps a fresh AES-256-GCM key) ----

export function lockForReader(text, publicKeyPem) {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const wrapped = publicEncrypt({ key: publicKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key);
  return JSON.stringify({ v: 1, key: wrapped.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') });
}

export function unlockForReader(locked, privateKeyPem) {
  const box = JSON.parse(locked);
  const key = privateDecrypt({ key: privateKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(box.key, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(box.data, 'base64')), decipher.final()]).toString('utf8');
}

// ---- Searching ----

export async function searchRecent(query, accessToken, { sinceId, startTime, maxResults = 20, fetchImpl = fetch }) {
  const params = new URLSearchParams({
    query,
    max_results: String(Math.min(100, Math.max(10, maxResults))),
    sort_order: 'recency',
    'tweet.fields': 'created_at,public_metrics,author_id,lang,conversation_id',
    expansions: 'author_id',
    'user.fields': 'username,name,verified,public_metrics',
  });
  if (sinceId) params.set('since_id', sinceId);
  else if (startTime) params.set('start_time', startTime);
  const response = await fetchImpl(`${X_SEARCH_URL}?${params}`, { headers: { authorization: `Bearer ${accessToken}` } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = body.detail ?? body.title ?? JSON.stringify(body).slice(0, 200);
    const error = new Error(`X search failed (${response.status}): ${detail}`);
    error.status = response.status;
    throw error;
  }
  return { posts: body.data ?? [], users: body.includes?.users ?? [], newestId: body.meta?.newest_id ?? null };
}

const engagement = (p) => {
  const m = p.public_metrics ?? {};
  return (m.like_count ?? 0) + 2 * (m.retweet_count ?? 0) + 2 * (m.quote_count ?? 0) + (m.reply_count ?? 0);
};

export function renderDigest({ results, ranAt, hours, estimatedUsd }) {
  const lines = [`# X watchlist digest, ${ranAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`, ''];
  lines.push(`Covers new posts since the last run${hours ? ` (first run: last ${hours} hours)` : ''}. Estimated X cost of this run: $${estimatedUsd.toFixed(2)}.`);
  lines.push('Posts are what people wrote on X, unverified. Treat them as leads, not facts.', '');
  for (const r of results) {
    lines.push(`## ${r.label}`, '', `Query: \`${r.query}\``, '');
    if (r.error) { lines.push(`Search failed: ${r.error}`, ''); continue; }
    if (!r.posts.length) { lines.push('Nothing new.', ''); continue; }
    const byId = new Map(r.users.map((u) => [u.id, u]));
    for (const p of [...r.posts].sort((a, b) => engagement(b) - engagement(a))) {
      const u = byId.get(p.author_id);
      const who = u ? `@${u.username} (${u.name}, ${u.public_metrics?.followers_count ?? '?'} followers)` : `user ${p.author_id}`;
      const m = p.public_metrics ?? {};
      const text = p.text.replace(/\s+/g, ' ').trim();
      lines.push(`- ${p.created_at?.slice(0, 16).replace('T', ' ')} · ${who} · ${m.like_count ?? 0} likes, ${m.retweet_count ?? 0} reposts, ${m.reply_count ?? 0} replies`);
      lines.push(`  ${text}`);
      lines.push(`  https://x.com/${u?.username ?? 'i'}/status/${p.id}`);
    }
    if (r.capped) lines.push('', '_More posts matched than this run was allowed to read; the rest were skipped._');
    lines.push('');
  }
  return lines.join('\n');
}

// Runs every watchlist search within a spending cap and returns the digest text.
export async function readNews({ watchlist, env, statePath, publicKeyPem, outPath, hours = 24, capUsd = 0.3, now = new Date(), fetchImpl = fetch, log = console.log }) {
  const creds = { clientId: env.X_CLIENT_ID, clientSecret: env.X_CLIENT_SECRET, fetchImpl };
  if (!creds.clientId || !creds.clientSecret) {
    log('Reading X is not set up (no keys), so nothing was read.');
    return { read: false, reason: 'not-set-up' };
  }
  let state = { refreshToken: null, lastPosted: null };
  if (existsSync(statePath)) state = unlockState(readFileSync(statePath, 'utf8'), creds.clientSecret);
  const { refreshToken, seededFrom } = chooseRefreshToken(state, env.X_REFRESH_TOKEN);
  if (!refreshToken) {
    log('The X account is not linked yet, so nothing was read.');
    return { read: false, reason: 'not-linked' };
  }
  const save = (next) => {
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(statePath, `${lockState(next, creds.clientSecret)}\n`);
  };
  const tokens = await refreshAccess(refreshToken, creds);
  // Save the renewed sign-in first: once X replaces the refresh token, the old one stops working.
  state = { ...state, refreshToken: tokens.refreshToken ?? refreshToken, seededFrom };
  save(state);

  const sinceIds = { ...(state.newsSinceIds ?? {}) };
  const startTime = new Date(now.getTime() - Math.min(hours, 167) * 3_600_000).toISOString();
  let spent = 0;
  const seenUsers = new Set();
  const results = [];
  for (const item of watchlist) {
    const perQuery = item.max ?? 20;
    // Stop before a search whose posts alone could take the run past the cap (authors add a little more).
    if (spent + perQuery * PRICE.post > capUsd) {
      results.push({ ...item, posts: [], users: [], error: 'skipped this run to stay under the spending cap' });
      continue;
    }
    try {
      const found = await searchRecent(item.query, tokens.accessToken, { sinceId: sinceIds[item.id], startTime, maxResults: perQuery, fetchImpl });
      const newUsers = found.users.filter((u) => !seenUsers.has(u.id));
      newUsers.forEach((u) => seenUsers.add(u.id));
      spent += found.posts.length * PRICE.post + newUsers.length * PRICE.user;
      if (found.newestId) sinceIds[item.id] = found.newestId;
      results.push({ ...item, ...found, capped: found.posts.length >= perQuery });
    } catch (error) {
      results.push({ ...item, posts: [], users: [], error: error.message });
      if (error.status === 401 || error.status === 403 || error.status === 402 || error.status === 429) break;
    }
  }
  state = { ...state, newsSinceIds: sinceIds };
  save(state);

  const firstRun = !(state.newsRuns > 0);
  const digest = renderDigest({ results, ranAt: now, hours: firstRun ? hours : null, estimatedUsd: spent });
  save({ ...state, newsRuns: (state.newsRuns ?? 0) + 1 });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, lockForReader(digest, publicKeyPem));
  const total = results.reduce((n, r) => n + r.posts.length, 0);
  const failed = results.filter((r) => r.error).map((r) => `${r.id}: ${r.error}`);
  log(`Read ${total} posts across ${results.length} searches. Estimated cost $${spent.toFixed(2)} (cap $${capUsd.toFixed(2)}).`);
  if (failed.length) log(`Searches that did not complete: ${failed.join(' | ')}`);
  return { read: true, total, spent, failed };
}
