// Watches a few X accounts for new posts and writes them, locked, for the project.
//
// Used by the "X watch" job, which a scheduled check runs about once an hour in Anthony's waking hours. Each run
// reads only posts newer than the last one seen (since_id), so a quiet hour costs nothing and a busy one a few
// cents. Posts that touch our topics are marked so the check can draft a reply. The job log shows counts only.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { chooseRefreshToken, loadState, lockState, refreshAccess } from './client.js';
import { PRICE, lockForReader, repliesOpen, searchRecent } from './news.js';

export const DEFAULT_TOPICS = ['root', 'subnet', 'buyback', 'emission', 'revenue', 'kraken', 'gamma', 'subsid', 'dtao', 'alpha'];

export function watchQuery(accounts) {
  return `(${accounts.map((a) => `from:${a.replace(/^@/, '')}`).join(' OR ')}) -is:retweet -is:reply`;
}

// A thread watch reads every reply in one conversation (for example, answers under a post we replied to).
export const threadQuery = (conversationId) => `conversation_id:${conversationId}`;

export function topicsIn(text, topics = DEFAULT_TOPICS) {
  const lower = (text ?? '').toLowerCase();
  return topics.filter((t) => lower.includes(t.toLowerCase()));
}

export function renderWatch({ posts, users, ranAt, topics = DEFAULT_TOPICS, accounts = [] }) {
  const byId = new Map(users.map((u) => [u.id, u]));
  const stamp = ranAt.toISOString().slice(0, 16).replace('T', ' ');
  const lines = [`# X watch (${accounts.map((a) => `@${a.replace(/^@/, '')}`).join(', ')}), ${stamp} UTC`, ''];
  if (!posts.length) return [...lines, 'No new posts.', ''].join('\n');
  const fits = posts.filter((p) => topicsIn(p.text, topics).length);
  lines.push(`${posts.length} new post${posts.length === 1 ? '' : 's'}, ${fits.length} on our topics. Newest first. Written by the author, not checked.`, '');
  for (const p of posts) {
    const u = byId.get(p.author_id);
    const handle = u ? u.username : p.author_id;
    const hit = topicsIn(p.text, topics);
    const m = p.public_metrics ?? {};
    const target = p.in_reply_to_user_id ? byId.get(p.in_reply_to_user_id) : null;
    const replyTo = p.in_reply_to_user_id ? ` · reply to ${target ? `@${target.username} (${target.public_metrics?.followers_count ?? '?'} followers)` : 'someone'}` : '';
    lines.push(`- ${p.created_at?.slice(0, 16).replace('T', ' ')} · @${handle} · https://x.com/${handle}/status/${p.id}${replyTo} · ${hit.length ? `FITS (${hit.join(', ')})` : 'skip'} · ${m.like_count ?? 0} likes, ${m.reply_count ?? 0} replies${repliesOpen(p) ? '' : ' · REPLIES LIMITED'}`);
    lines.push(`  ${(p.text ?? '').replace(/\s+/g, ' ').trim()}`);
  }
  lines.push('');
  return lines.join('\n');
}

export async function watchAccounts({ accounts = [], conversation = null, query = null, topics = DEFAULT_TOPICS, env, statePath, publicKeyPem, outPath, maxPosts = 20, capUsd = 0.2, now = new Date(), fetchImpl = fetch, log = console.log }) {
  const creds = { clientId: env.X_CLIENT_ID, clientSecret: env.X_CLIENT_SECRET, fetchImpl };
  if (!creds.clientId || !creds.clientSecret) {
    log('Watching X is not set up (no keys), so nothing was read.');
    return { read: false, reason: 'not-set-up' };
  }
  let state = loadState(statePath, creds.clientSecret, { existsSync, readFileSync }, log);
  const { refreshToken, seededFrom, replaced } = chooseRefreshToken(state, env.X_REFRESH_TOKEN);
  if (!refreshToken) {
    log('The X account is not linked yet, so nothing was read.');
    return { read: false, reason: 'not-linked' };
  }
  if (replaced) log('A new X sign-in was found in the secrets and replaces the saved one.');
  const save = (next) => {
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(statePath, `${lockState(next, creds.clientSecret)}\n`);
  };
  const tokens = await refreshAccess(refreshToken, creds);
  state = { ...state, refreshToken: tokens.refreshToken ?? refreshToken, seededFrom };
  save(state);

  // A raw query (one-off, for example `from:someone is:reply`) reads the last 7 days each time and keeps no since_id.
  const key = query ? `query:${query}` : conversation ? `thread:${conversation}` : accounts.map((a) => a.replace(/^@/, '').toLowerCase()).sort().join(',');
  const sinceIds = { ...(state.watchSinceIds ?? {}) };
  // First run: only the last few hours, so the first alert is about something fresh.
  const startTime = new Date(now.getTime() - (query ? 7 * 24 : conversation ? 72 : 6) * 3_600_000).toISOString();
  const perRun = Math.min(maxPosts, Math.max(10, Math.floor(capUsd / PRICE.post)));
  const found = await searchRecent(query ?? (conversation ? threadQuery(conversation) : watchQuery(accounts)), tokens.accessToken, { sinceId: query ? undefined : sinceIds[key], startTime, maxResults: perRun, withReplyTargets: Boolean(query), fetchImpl });
  // X cuts long posts to about 280 characters in `text`; the whole post is in note_tweet.
  for (const p of found.posts) if (p.note_tweet?.text) p.text = p.note_tweet.text;
  if (found.newestId) sinceIds[key] = found.newestId;
  const spent = found.posts.length * PRICE.post + found.users.length * PRICE.user;
  const digest = renderWatch({ posts: found.posts, users: found.users, ranAt: now, topics, accounts: query ? [`query ${query}`] : conversation ? [`thread ${conversation}`] : accounts });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, lockForReader(digest, publicKeyPem));
  save({ ...state, watchSinceIds: sinceIds, watchRuns: (state.watchRuns ?? 0) + 1 });
  const fits = found.posts.filter((p) => topicsIn(p.text, topics).length).length;
  log(`Read ${found.posts.length} new posts from ${conversation ? 'the watched thread' : `${accounts.length} watched account`}${accounts.length === 1 ? '' : 's'}; ${fits} on our topics. Estimated cost $${spent.toFixed(2)} at most (cap $${capUsd.toFixed(2)}).`);
  return { read: true, total: found.posts.length, fits, spent };
}
