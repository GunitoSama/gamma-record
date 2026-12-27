import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { composePost } from '../src/x/compose.js';
import { chooseRefreshToken, lockState, tokenFingerprint, unlockState } from '../src/x/client.js';
import { postToday } from '../src/x/cli.js';

const feed = {
  updated: '2026-12-07T08:59:00.000Z',
  countingSince: '2026-11-19',
  totals: { spentUsd: 173127, payers: 253, subnetsWithSpend: 21, subnetsAcceptingGamma: 26, unspentUsd: 57101 },
  subnets: [
    { netuid: 51, name: 'Lium', spentUsd: 139488, shareOfAllSpend: 0.8057, payers: 15, payersUnconfirmed: false, topWalletShare: 0.4, repeatPayerShare: 0.6, read: 'Mixed' },
    { netuid: 80, name: 'OpenRoboto', spentUsd: 8625, shareOfAllSpend: 0.05, payers: 23, payersUnconfirmed: false, topWalletShare: 0.21, repeatPayerShare: 0.52, read: 'Broad, repeat demand' },
    { netuid: 24, name: null, spentUsd: 4097, shareOfAllSpend: 0.02, payers: 136, payersUnconfirmed: true, topWalletShare: 0.28, repeatPayerShare: 0.79, read: 'Payer count unconfirmed' },
  ],
  trend: [{ date: '2026-12-06', spentUsd: 167993 }, { date: '2026-12-07', spentUsd: 173127 }],
  thisWeek: ['$94,968 was spent in the last 7 days, bringing the total to $173,127.', "SN51 Lium took in the most: $76,257, or 80% of the week's spending."],
};

test('every day of a month produces a post that fits and only Monday carries the link', () => {
  const kinds = new Set();
  for (let d = 1; d <= 31; d += 1) {
    const date = new Date(Date.UTC(2026, 11, d));
    const post = composePost(feed, date);
    kinds.add(post.kind);
    assert.ok(post.text.length <= 280, post.text);
    assert.equal(post.text.includes('subnetledger.com'), date.getUTCDay() === 1, post.text);
    assert.doesNotMatch(post.text, /SN24/, 'a subnet with an unconfirmed payer count is never spotlighted');
    assert.doesNotMatch(post.text, /undefined|NaN|null/);
  }
  assert.deepEqual([...kinds].sort(), ['breadth', 'daily', 'spotlight', 'weekly']);
});

test('the daily form states the total, the past day and the largest subnet', () => {
  const date = [1, 2, 3, 4, 5, 6].map((d) => new Date(Date.UTC(2026, 11, d))).find((d) => composePost(feed, d).kind === 'daily');
  const { text } = composePost(feed, date);
  assert.match(text, /\$173,127 spent since Nov 19 by 253 paying wallets on 21 subnets/);
  assert.match(text, /\$5,134 of the total came in the past day/);
  assert.match(text, /Lium \(SN51\) is 81% of the total/);
});

test('saved state can only be opened with the same secret', () => {
  const locked = lockState({ refreshToken: 'r1', lastPosted: null }, 'secret-a');
  assert.doesNotMatch(locked, /r1/);
  assert.deepEqual(unlockState(locked, 'secret-a'), { refreshToken: 'r1', lastPosted: null });
  assert.throws(() => unlockState(locked, 'secret-b'));
});

test('posting swaps the token, saves the new one before sending, and never posts twice in a day', async () => {
  const statePath = `/tmp/x-state-${process.pid}/x-token.enc`;
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: init.body, auth: init.headers.authorization });
    if (url.endsWith('/oauth2/token')) return { ok: true, status: 200, json: async () => ({ access_token: 'access-1', refresh_token: 'refresh-2' }) };
    return { ok: true, status: 201, json: async () => ({ data: { id: '111' } }) };
  };
  const env = { X_CLIENT_ID: 'id', X_CLIENT_SECRET: 'secret', X_REFRESH_TOKEN: 'refresh-1' };
  const out = [];
  const now = new Date('2026-12-08T06:30:00Z');
  const first = await postToday({ feed, env, statePath, now, fetchImpl, log: (l) => out.push(l) });
  assert.equal(first.posted, true);
  assert.match(calls[0].body, /refresh_token=refresh-1/);
  assert.equal(calls[1].auth, 'Bearer access-1');
  assert.equal(JSON.parse(calls[1].body).text, first.text);
  assert.deepEqual(unlockState(readFileSync(statePath, 'utf8'), 'secret'), { refreshToken: 'refresh-2', lastPosted: '2026-12-08', seededFrom: tokenFingerprint('refresh-1') });
  assert.ok(!out.join('\n').includes('refresh-'), 'tokens are never printed');

  const again = await postToday({ feed, env, statePath, now, fetchImpl, log: () => {} });
  assert.equal(again.reason, 'already-posted');
  assert.equal(calls.length, 2);

  const nextDay = await postToday({ feed, env, statePath, now: new Date('2026-12-09T06:30:00Z'), fetchImpl, log: () => {} });
  assert.equal(nextDay.posted, true);
  assert.match(calls[2].body, /refresh_token=refresh-2/, 'the saved token is used, not the first one');
  rmSync(`/tmp/x-state-${process.pid}`, { recursive: true, force: true });
});

test('a failed post keeps the new token and reports the reason; no keys means nothing is sent', async () => {
  const statePath = `/tmp/x-state-fail-${process.pid}/x-token.enc`;
  const fetchImpl = async (url) => (url.endsWith('/oauth2/token')
    ? { ok: true, status: 200, json: async () => ({ access_token: 'a', refresh_token: 'refresh-9' }) }
    : { ok: false, status: 402, json: async () => ({ title: 'CreditsDepleted', detail: 'Your account has no credits.' }) });
  const env = { X_CLIENT_ID: 'id', X_CLIENT_SECRET: 'secret', X_REFRESH_TOKEN: 'refresh-1' };
  await assert.rejects(() => postToday({ feed, env, statePath, fetchImpl, log: () => {} }), /402.*no credits/);
  assert.deepEqual(unlockState(readFileSync(statePath, 'utf8'), 'secret'), { refreshToken: 'refresh-9', lastPosted: null, seededFrom: tokenFingerprint('refresh-1') });
  rmSync(`/tmp/x-state-fail-${process.pid}`, { recursive: true, force: true });

  const none = await postToday({ feed, env: {}, statePath: '/tmp/never-written.enc', fetchImpl, log: () => {} });
  assert.equal(none.reason, 'not-set-up');
  assert.equal(existsSync('/tmp/never-written.enc'), false);
});

test('a check renews and saves the sign-in but sends no post', async () => {
  const statePath = `/tmp/x-state-check-${process.pid}/x-token.enc`;
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    return { ok: true, status: 200, json: async () => ({ access_token: 'a', refresh_token: 'refresh-2' }) };
  };
  const env = { X_CLIENT_ID: 'id', X_CLIENT_SECRET: 'secret', X_REFRESH_TOKEN: 'refresh-1' };
  const result = await postToday({ feed, env, statePath, fetchImpl, log: () => {}, checkOnly: true });
  assert.equal(result.reason, 'check-only');
  assert.deepEqual(urls, ['https://api.x.com/2/oauth2/token']);
  assert.deepEqual(unlockState(readFileSync(statePath, 'utf8'), 'secret'), { refreshToken: 'refresh-2', lastPosted: null, seededFrom: tokenFingerprint('refresh-1') });
  rmSync(`/tmp/x-state-check-${process.pid}`, { recursive: true, force: true });
});

// ---- X news reader ----
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';
import { readNews, unlockForReader } from '../src/x/news.js';

test('the news reader renews the sign-in, keeps the last-post date, stays under the cap and locks the digest', async () => {
  const dir = 'test/tmp-news';
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const statePath = `${dir}/x-token.enc`;
  writeFileSync(statePath, lockState({ refreshToken: 'old', lastPosted: '2026-12-08' }, 'sec'));
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const urls = [];
  const fetchImpl = async (url, init) => {
    if (String(url).includes('oauth2/token')) {
      assert.match(init.body, /refresh_token=old/);
      return new Response(JSON.stringify({ access_token: 'a', refresh_token: 'new' }), { status: 200 });
    }
    urls.push(new URL(url));
    return new Response(JSON.stringify({
      data: [{ id: '200', text: 'Paid with gamma on Lium today', author_id: 'u1', created_at: '2026-12-08T10:00:00Z', public_metrics: { like_count: 3 } }],
      includes: { users: [{ id: 'u1', username: 'someone', name: 'Some One', public_metrics: { followers_count: 50 } }] },
      meta: { newest_id: '200' },
    }), { status: 200 });
  };
  const watchlist = [
    { id: 'a', label: 'A', query: 'gamma', max: 10 },
    { id: 'b', label: 'B', query: 'lium', max: 10 },
    { id: 'c', label: 'C', query: 'chutes', max: 10 },
  ];
  const logs = [];
  const result = await readNews({ watchlist, env: { X_CLIENT_ID: 'id', X_CLIENT_SECRET: 'sec' }, statePath, publicKeyPem: publicKey, outPath: `${dir}/d.enc`, hours: 48, capUsd: 0.06, fetchImpl, log: (l) => logs.push(l), now: new Date('2026-12-08T12:00:00Z') });
  assert.equal(urls.length, 1, 'after the first search (one post, one author: $0.015) a second could pass the cap, so it and the third are skipped');
  assert.equal(urls[0].searchParams.get('start_time'), '2026-12-06T12:00:00.000Z');
  assert.equal(result.total, 1);
  const state = unlockState(readFileSync(statePath, 'utf8'), 'sec');
  assert.equal(state.refreshToken, 'new');
  assert.equal(state.lastPosted, '2026-12-08');
  assert.deepEqual(state.newsSinceIds, { a: '200' });
  const locked = readFileSync(`${dir}/d.enc`, 'utf8');
  assert.doesNotMatch(locked, /Lium/);
  const digest = unlockForReader(locked, privateKey);
  assert.match(digest, /@someone \(Some One, 50 followers\)/);
  assert.match(digest, /skipped this run to stay under the spending cap/);
  assert.ok(logs.every((l) => !l.includes('Lium')), 'post text never reaches the log');

  // The next run continues from the newest post already read.
  urls.length = 0;
  await readNews({ watchlist: watchlist.slice(0, 1), env: { X_CLIENT_ID: 'id', X_CLIENT_SECRET: 'sec' }, statePath, publicKeyPem: publicKey, outPath: `${dir}/d.enc`, fetchImpl: async (url, init) => (String(url).includes('oauth2') ? new Response(JSON.stringify({ access_token: 'a', refresh_token: 'newer' }), { status: 200 }) : fetchImpl(url, init)), log: () => {} });
  assert.equal(urls[0].searchParams.get('since_id'), '200');
  assert.equal(urls[0].searchParams.get('start_time'), null);
  rmSync(dir, { recursive: true, force: true });
});

test('a changed X_REFRESH_TOKEN secret replaces the saved sign-in once, then the saved one wins again', () => {
  const seeded = { refreshToken: 'rotated', seededFrom: tokenFingerprint('secret-v1') };
  assert.deepEqual(chooseRefreshToken(seeded, 'secret-v1'), { refreshToken: 'rotated', seededFrom: tokenFingerprint('secret-v1'), replaced: false });
  const swap = chooseRefreshToken(seeded, 'secret-v2');
  assert.equal(swap.refreshToken, 'secret-v2');
  assert.equal(swap.replaced, true);
  assert.deepEqual(chooseRefreshToken({ refreshToken: null }, 'secret-v1').refreshToken, 'secret-v1');
  // Saved before fingerprints existed: keep the saved token (the secret is the stale original) and adopt the secret as its seed.
  assert.deepEqual(chooseRefreshToken({ refreshToken: 'rotated', lastPosted: null }, 'secret-v1'), { refreshToken: 'rotated', seededFrom: tokenFingerprint('secret-v1'), replaced: false });
  assert.deepEqual(chooseRefreshToken({ refreshToken: 'rotated', seededFrom: 'x' }, undefined).refreshToken, 'rotated');
  assert.equal(chooseRefreshToken({ refreshToken: null }, ' secret-v3\n').refreshToken, 'secret-v3');
});

import { readMessages } from '../src/x/dm.js';

test('the message reader flags only new messages from other people, locks them and keeps the log to counts', async () => {
  const dir = 'test/tmp-dm';
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const statePath = `${dir}/x-token.enc`;
  writeFileSync(statePath, lockState({ refreshToken: 'old', lastPosted: '2026-12-12', seededFrom: tokenFingerprint('seed') }, 'sec'));
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const events = [
    { id: '2', event_type: 'MessageCreate', text: 'Thanks, happy to look', sender_id: 'u2', created_at: '2026-12-12T15:00:00Z', dm_conversation_id: 'u1-u2' },
    { id: '1', event_type: 'MessageCreate', text: 'Hello Blockmachine team', sender_id: 'u1', created_at: '2026-12-12T14:38:00Z', dm_conversation_id: 'u1-u2' },
  ];
  const fetchImpl = async (url, init) => {
    if (String(url).includes('oauth2/token')) return new Response(JSON.stringify({ access_token: 'a', refresh_token: 'new' }), { status: 200 });
    assert.match(String(url), /dm_events\?/);
    assert.equal(init.headers.authorization, 'Bearer a');
    return new Response(JSON.stringify({ data: events, includes: { users: [{ id: 'u1', username: 'subnetledger', name: 'Subnet Ledger' }, { id: 'u2', username: 'blockmachine_io', name: 'Blockmachine' }] } }), { status: 200 });
  };
  const logs = [];
  const env = { X_CLIENT_ID: 'id', X_CLIENT_SECRET: 'sec', X_REFRESH_TOKEN: 'seed' };
  const first = await readMessages({ env, statePath, publicKeyPem: publicKey, outPath: `${dir}/dm.enc`, fetchImpl, log: (l) => logs.push(l), now: new Date('2026-12-12T16:00:00Z') });
  assert.deepEqual([first.fresh, first.fromOthers], [2, 1]);
  const digest = unlockForReader(readFileSync(`${dir}/dm.enc`, 'utf8'), privateKey);
  assert.match(digest, /2 new messages, 1 from other people/);
  assert.match(digest, /from @blockmachine_io \(Blockmachine\)/);
  assert.match(digest, /from you \(@subnetledger\)/);
  assert.ok(logs.every((l) => !/blockmachine|Hello/i.test(l)), 'names and text never reach the log');
  const state = unlockState(readFileSync(statePath, 'utf8'), 'sec');
  assert.deepEqual([state.refreshToken, state.lastPosted, state.me], ['new', '2026-12-12', 'u1']);

  const second = await readMessages({ env, statePath, publicKeyPem: publicKey, outPath: `${dir}/dm.enc`, fetchImpl, log: () => {}, now: new Date('2026-12-12T20:00:00Z') });
  assert.deepEqual([second.fresh, second.fromOthers], [0, 0]);
  assert.match(unlockForReader(readFileSync(`${dir}/dm.enc`, 'utf8'), privateKey), /No new messages/);
  rmSync(dir, { recursive: true, force: true });
});

import { loadState } from '../src/x/client.js';

test('a saved sign-in that cannot be opened is set aside instead of crashing', () => {
  const logs = [];
  const files = { 'ok.enc': lockState({ refreshToken: 'r', lastPosted: null }, 'sec'), 'bad.enc': 'not-a-real-file' };
  const fs = { existsSync: (p) => p in files, readFileSync: (p) => files[p] };
  assert.deepEqual(loadState('ok.enc', 'sec', fs, (l) => logs.push(l)), { refreshToken: 'r', lastPosted: null });
  assert.deepEqual(loadState('ok.enc', 'other-secret', fs, (l) => logs.push(l)), { refreshToken: null, lastPosted: null });
  assert.deepEqual(loadState('bad.enc', 'sec', fs, (l) => logs.push(l)), { refreshToken: null, lastPosted: null });
  assert.deepEqual(loadState('missing.enc', 'sec', fs), { refreshToken: null, lastPosted: null });
  assert.equal(logs.length, 2);
});

import { refreshAccess } from '../src/x/client.js';

test('pasted app keys with stray spaces or line breaks are trimmed before X sees them', async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = init; return new Response(JSON.stringify({ access_token: 'a', refresh_token: 'b' }), { status: 200 }); };
  await refreshAccess('r', { clientId: ' my-id\n', clientSecret: 'my-secret \n', fetchImpl });
  assert.equal(seen.headers.authorization, `Basic ${Buffer.from('my-id:my-secret').toString('base64')}`);
  assert.match(seen.body, /client_id=my-id(&|$)/);
});

import { postText } from '../src/x/cli.js';

test('a one-off post can carry an image and be a reply', async () => {
  const dir = 'test/tmp-say';
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/pic.png`, Buffer.from('89504e47', 'hex'));
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('oauth2/token')) return new Response(JSON.stringify({ access_token: 'a', refresh_token: 'b' }), { status: 200 });
    if (String(url).includes('media/upload')) return new Response(JSON.stringify({ data: { id: 'm1' } }), { status: 200 });
    return new Response(JSON.stringify({ data: { id: '777' } }), { status: 201 });
  };
  const id = await postText({ text: 'hello', imagePath: `${dir}/pic.png`, replyTo: '555', env: { X_CLIENT_ID: 'i', X_CLIENT_SECRET: 's', X_REFRESH_TOKEN: 'r' }, statePath: `${dir}/x.enc`, fetchImpl, log: () => {} });
  assert.equal(id, '777');
  const upload = calls.find((c) => c.url.includes('media/upload'));
  assert.ok(upload.init.body instanceof FormData);
  assert.equal(upload.init.body.get('media_category'), 'tweet_image');
  const post = JSON.parse(calls.at(-1).init.body);
  assert.deepEqual(post, { text: 'hello', media: { media_ids: ['m1'] }, reply: { in_reply_to_tweet_id: '555' } });
  rmSync(dir, { recursive: true, force: true });
});

import { composeCard, composeCards, nextState } from '../src/x/card.js';
import { cardHtml } from '../src/x/render.js';
import { postCard } from '../src/x/cli.js';

const richFeed = { ...feed, totals: { ...feed.totals, outsideSpentUsd: 60000, emissionSpentUsd: 113127 }, subnets: feed.subnets.map((s) => ({ ...s, outsideSpentUsd: s.spentUsd / 2, emissionSpentUsd: s.spentUsd / 2, emissionShare: 0.5, unspentUsd: 100 })), trend: Array.from({ length: 10 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, spentUsd: 100000 + i * 5000 })) };
const receipts = [
  { publish: true, general: true, date: '2026-12-11', service: 'Small buys lose more', rail: 'Gamma', finding: 'Each purchase pays a fee of about $0.11. On $1 that is 11%. Buy larger amounts.' },
  { publish: true, date: '2026-12-09', service: 'Chutes', netuid: 64, rail: 'Gamma', paidUsd: 2.11, arrived: true, chargeMatched: true, finding: 'Worked with no sign-up.' },
  { publish: false, date: '2026-12-10', service: 'Secret', rail: 'Gamma', finding: 'not yet' },
];

test('a day with nothing new has no picture post, and the state remembers the subnets seen', () => {
  const tuesday = new Date(Date.UTC(2026, 11, 15, 6, 20));
  const state = { postedReceipts: ['2026-12-11|Small buys lose more', '2026-12-09|Chutes'], subnetsWithSpend: [51, 80, 24] };
  assert.equal(composeCard(richFeed, tuesday, { receipts, state }), null);
  assert.deepEqual(nextState(richFeed, state, null).subnetsWithSpend, [51, 80, 24]);
});

test('an unposted purchase finding comes first, oldest first, with no link reply', () => {
  const card = composeCard(richFeed, new Date(Date.UTC(2026, 11, 14, 6, 20)), { receipts, state: {} });
  assert.equal(card.kind, 'purchase');
  assert.match(card.text, /^We paid Chutes \(SN64\) \$2.11 with Gamma\. Worked/);
  assert.equal(card.reply, '', 'no link reply (Dec 21)');
  assert.equal(nextState(richFeed, {}, card).postedReceipts[0], '2026-12-09|Chutes');
  const general = composeCard(richFeed, new Date(Date.UTC(2026, 11, 15, 6, 20)), { receipts, state: { postedReceipts: ['2026-12-09|Chutes'], subnetsWithSpend: [51, 80, 24] } });
  assert.equal(general.kind, 'purchase');
  assert.equal(general.body, receipts[0].finding);
  assert.doesNotMatch(cardHtml(general), /Secret/);
});

test('Mondays get the week; nothing gets a link reply', () => {
  const done = ['2026-12-11|Small buys lose more', '2026-12-09|Chutes'];
  const monday = composeCard(richFeed, new Date(Date.UTC(2026, 11, 14, 6, 20)), { receipts, state: { postedReceipts: done, subnetsWithSpend: [51, 80, 24] } });
  assert.equal(monday.kind, 'weekly');
  assert.match(monday.headline.join(' '), /with Gamma/);
  assert.match(monday.text, /outside money/);
  assert.equal(monday.reply, '', 'no link reply (Dec 21)');
  const first = composeCard(richFeed, new Date(Date.UTC(2026, 11, 15, 6, 20)), { receipts, state: { postedReceipts: done, subnetsWithSpend: [51, 24] } });
  assert.equal(first.kind, 'first-sale');
  assert.match(first.text, /OpenRoboto \(SN80\) took its first payment with Gamma/);
  assert.equal(first.reply, '');
  const jump = { ...richFeed, trend: [...richFeed.trend, { date: '2026-12-11', spentUsd: 200000 }] };
  const record = composeCard(jump, new Date(Date.UTC(2026, 11, 15, 6, 20)), { receipts, state: { postedReceipts: done, subnetsWithSpend: [51, 80, 24] } });
  assert.equal(record.kind, 'record-day');
  assert.match(record.text, /\$55,000 was spent on Bittensor services with Gamma in the past day, the most/);
  for (const c of [monday, first, record]) {
    assert.ok(c.text.length <= 280);
    assert.doesNotMatch(c.text, /subnetledger\.com|undefined|NaN|null/);
    assert.doesNotMatch(cardHtml(c), /undefined/);
  }
});

test('cardHtml escapes text', () => {
  const card = { eyebrow: 'a<b', headline: ['x & y'], accent: null, tiles: [{ heading: '<h>', rows: [['k<', '>v']], big: { label: 'l', value: '"q"', tone: 'good' } }], footer: 'f' };
  const html = cardHtml(card);
  assert.doesNotMatch(html, /a<b|<h>|"q"/);
  assert.match(html, /a&lt;b/);
});

test('post-card sends the picture, then the reply, and posts at most once a day', async () => {
  const dir = 'test/tmp-card';
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/post.txt`, 'the finding\n');
  writeFileSync(`${dir}/reply.txt`, 'the link subnetledger.com\n');
  writeFileSync(`${dir}/card.png`, Buffer.from('89504e47', 'hex'));
  const statePath = `${dir}/x.enc`;
  const posts = [];
  const fetchImpl = async (url, init) => {
    if (String(url).includes('oauth2/token')) return new Response(JSON.stringify({ access_token: 'a', refresh_token: 'b' }), { status: 200 });
    if (String(url).includes('media/upload')) return new Response(JSON.stringify({ data: { id: 'm1' } }), { status: 200 });
    posts.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ data: { id: String(100 + posts.length) } }), { status: 201 });
  };
  const env = { X_CLIENT_ID: 'i', X_CLIENT_SECRET: 's', X_REFRESH_TOKEN: 'r' };
  const now = new Date('2026-12-13T06:30:00Z');
  const first = await postCard({ dir, env, statePath, now, fetchImpl, log: () => {} });
  assert.deepEqual(first, { posted: true, id: '101', replyId: '102' });
  assert.deepEqual(posts[0], { text: 'the finding', media: { media_ids: ['m1'] } });
  assert.deepEqual(posts[1], { text: 'the link subnetledger.com', reply: { in_reply_to_tweet_id: '101' } });
  const again = await postCard({ dir, env, statePath, now, fetchImpl, log: () => {} });
  assert.equal(again.reason, 'already-posted');
  assert.equal(posts.length, 2);
  assert.equal(unlockState(readFileSync(statePath, 'utf8'), 's').lastPosted, '2026-12-13');
  rmSync(dir, { recursive: true, force: true });
});

import { replyOpportunities, renderDigest } from '../src/x/news.js';

test('reply opportunities are fresh posts from sizable accounts on our topics, best first', () => {
  const now = new Date('2026-12-13T14:00:00Z');
  const users = [
    { id: 'big', username: 'JesusMartinez', name: 'Jesus', public_metrics: { followers_count: 325000 } },
    { id: 'small', username: 'tiny', name: 'Tiny', public_metrics: { followers_count: 200 } },
    { id: 'me', username: 'subnetledger', name: 'SL', public_metrics: { followers_count: 1 } },
  ];
  const results = [{ id: 'a', users, posts: [
    { id: '1', author_id: 'big', text: 'Buybacks do not offset emissions yet', created_at: '2026-12-13T09:00:00Z', public_metrics: { like_count: 50 } },
    { id: '2', author_id: 'big', text: 'Good morning', created_at: '2026-12-13T12:00:00Z', public_metrics: { like_count: 500 } },
    { id: '3', author_id: 'big', text: 'subnet revenue is up', created_at: '2026-12-10T09:00:00Z', public_metrics: { like_count: 900 } },
    { id: '4', author_id: 'small', text: 'subnet revenue is up', created_at: '2026-12-13T12:00:00Z', public_metrics: { like_count: 5 } },
    { id: '5', author_id: 'me', text: 'our own gamma post', created_at: '2026-12-13T12:00:00Z', public_metrics: { like_count: 5 } },
    { id: '6', author_id: 'big', text: '@someone root is fine', created_at: '2026-12-13T12:00:00Z', public_metrics: { like_count: 5 } },
    { id: '7', author_id: 'big', text: 'root emissions, replies limited', created_at: '2026-12-13T12:00:00Z', public_metrics: { like_count: 999 }, reply_settings: 'following' },
  ] }, { id: 'b', users, posts: [{ id: '1', author_id: 'big', text: 'Buybacks do not offset emissions yet', created_at: '2026-12-13T09:00:00Z', public_metrics: { like_count: 50 } }] }];
  const found = replyOpportunities(results, now, { minFollowers: 10000, maxAgeHours: 24, topics: ['revenue', 'emission', 'root'], max: 3 });
  assert.deepEqual(found.map((o) => o.post.id), ['1'], 'off-topic, stale, small, own, @-reply and reply-limited posts are left out; duplicates once');
  const digest = renderDigest({ results, ranAt: now, hours: null, estimatedUsd: 0.1, opportunities: found });
  assert.match(digest, /## Reply opportunities\n\n- 5h ago · @JesusMartinez \(Jesus, 325,000 followers\)/);
  assert.match(digest, /replies limited\n  https:\/\/x\.com\/JesusMartinez\/status\/7/);
  assert.match(digest, /999 reposts|999 likes, 0 reposts, 0 replies · REPLIES LIMITED/);
  assert.match(renderDigest({ results, ranAt: now, hours: null, estimatedUsd: 0, opportunities: [] }), /None today/);
});

import { collectQuestions, renderQuestions } from '../src/x/news.js';

test('questions list keeps questions and numeric claims from sizable accounts, newest first, and shows our review', () => {
  const now = new Date('2026-12-13T14:00:00Z');
  const users = [
    { id: 'big', username: 'JesusMartinez', name: 'Jesus', public_metrics: { followers_count: 325000 } },
    { id: 'small', username: 'tiny', name: 'Tiny', public_metrics: { followers_count: 20 } },
    { id: 'mid', username: 'holacreq', name: 'Hola', public_metrics: { followers_count: 1852 } },
  ];
  const results = [{ id: 'a', users, posts: [
    { id: '1', author_id: 'big', text: 'Subnet buybacks are 3.8x short of subsidies', created_at: '2026-12-12T09:00:00Z' },
    { id: '2', author_id: 'big', text: 'Which subnet has real revenue?', created_at: '2026-12-13T09:00:00Z' },
    { id: '3', author_id: 'big', text: 'subnet revenue is up', created_at: '2026-12-13T10:00:00Z' },
    { id: '4', author_id: 'small', text: 'is root dead?', created_at: '2026-12-13T10:00:00Z' },
    { id: '5', author_id: 'big', text: 'Which subnet has real revenue?', created_at: '2026-12-13T11:00:00Z' },
    { id: '6', author_id: 'mid', text: '@green_compute_ so how do we get gamma?', created_at: '2026-12-13T11:30:00Z' },
  ] }];
  const existing = [
    { id: '0', date: '2026-10-01T00:00:00Z', username: 'old', name: 'Old', followers: 9000, text: 'old question?' },
    { id: '1', date: '2026-12-12T09:00:00Z', username: 'JesusMartinez', name: 'Jesus', followers: 325000, text: 'Subnet buybacks are 3.8x short of subsidies' },
  ];
  const list = collectQuestions(results, now, existing, { minFollowers: 5000, topics: ['revenue', 'root', 'subsid'], keepDays: 60, max: 80 });
  assert.deepEqual(list.map((q) => q.id), ['2', '1'], 'statements without a number, small accounts, replies, repeats and old entries are left out');
  const withReplies = collectQuestions(results, now, [], { minFollowers: 1000, topics: ['revenue', 'root', 'gamma'], includeReplies: true });
  assert.deepEqual(withReplies.map((q) => q.id), ['6', '2'], 'replies from smaller accounts count when asked for; the leading @mentions are dropped');
  assert.equal(withReplies[0].text, 'so how do we get gamma?');
  const text = renderQuestions(list, { 1: { site: 'no', note: 'we do not track buybacks' }, manual: [{ date: '2026-12-11', username: 'someone', text: 'Our own paraphrase?', site: 'partly' }] });
  assert.match(text, /- 2026-12-13 · @JesusMartinez \(325,000 followers\) · site answers it: not reviewed\n  Which subnet has real revenue\?\n  https:\/\/x.com\/JesusMartinez\/status\/2/);
  assert.match(text, /site answers it: no \(we do not track buybacks\)/);
  assert.match(text, /2026-12-11 · @someone · site answers it: partly\n  Our own paraphrase\?\n$/);
});

test('a long purchase finding is cut at a sentence so the card tile does not overflow', () => {
  const finding = 'A'.repeat(100) + '. ' + 'B'.repeat(150) + '. ' + 'C'.repeat(150) + '. ' + 'D'.repeat(100) + '.';
  const receipts = [{ publish: true, date: '2026-12-10', service: 'Engy', netuid: 53, rail: 'Gamma', paidUsd: 1.11, arrived: true, chargeMatched: true, finding }];
  const card = composeCard({ totals: {}, subnets: [], trend: [] }, new Date('2026-12-16T06:20:00Z'), { receipts, state: {} });
  assert.equal(card.kind, 'purchase');
  assert.ok(card.tiles[1].body.length <= 320, `tile body is ${card.tiles[1].body.length} characters`);
  assert.match(card.tiles[1].body, /\.$/);
});

import { watchAccounts, watchQuery, topicsIn } from '../src/x/watch.js';

test('the account watch reads only newer posts, marks the ones on our topics and keeps the log to counts', async () => {
  const dir = 'test/tmp-watch';
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const statePath = `${dir}/x-token.enc`;
  writeFileSync(statePath, lockState({ refreshToken: 'old', seededFrom: tokenFingerprint('seed') }, 'sec'));
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  assert.equal(watchQuery(['@JesusMartinez', 'TaoPortal']), '(from:JesusMartinez OR from:TaoPortal) -is:retweet -is:reply');
  assert.deepEqual(topicsIn('Root vs subnets: buybacks are tiny', ['root', 'buyback', 'kraken']), ['root', 'buyback']);
  const calls = [];
  const fetchImpl = async (url) => {
    if (String(url).includes('oauth2/token')) return new Response(JSON.stringify({ access_token: 'a', refresh_token: 'new' }), { status: 200 });
    calls.push(new URL(String(url)));
    if (calls.length > 1) return new Response(JSON.stringify({ data: [], meta: {} }), { status: 200 });
    return new Response(JSON.stringify({
      data: [
        { id: '9', author_id: 'j', created_at: '2026-12-16T12:00:00Z', text: 'Subnet buybacks are 3.8x short of emissions', public_metrics: { like_count: 40, reply_count: 5 } },
        { id: '8', author_id: 'j', created_at: '2026-12-16T11:00:00Z', text: 'gm everyone', public_metrics: {} },
      ],
      includes: { users: [{ id: 'j', username: 'JesusMartinez', name: 'Jesus' }] },
      meta: { newest_id: '9' },
    }), { status: 200 });
  };
  const logs = [];
  const env = { X_CLIENT_ID: 'id', X_CLIENT_SECRET: 'sec', X_REFRESH_TOKEN: 'seed' };
  const first = await watchAccounts({ accounts: ['JesusMartinez'], topics: ['buyback', 'emission'], env, statePath, publicKeyPem: publicKey, outPath: `${dir}/watch.enc`, fetchImpl, log: (l) => logs.push(l), now: new Date('2026-12-16T12:30:00Z') });
  assert.deepEqual([first.total, first.fits], [2, 1]);
  assert.equal(calls[0].searchParams.get('query'), '(from:JesusMartinez) -is:retweet -is:reply');
  assert.ok(calls[0].searchParams.get('start_time'));
  const digest = unlockForReader(readFileSync(`${dir}/watch.enc`, 'utf8'), privateKey);
  assert.match(digest, /2 new posts, 1 on our topics/);
  assert.match(digest, /https:\/\/x\.com\/JesusMartinez\/status\/9 · FITS \(buyback, emission\) · 40 likes/);
  assert.match(digest, /status\/8 · skip/);
  assert.ok(logs.every((l) => !/JesusMartinez|buybacks/i.test(l)), 'names and text never reach the log');
  const state = unlockState(readFileSync(statePath, 'utf8'), 'sec');
  assert.deepEqual([state.refreshToken, state.watchSinceIds], ['new', { jesusmartinez: '9' }]);

  const second = await watchAccounts({ accounts: ['JesusMartinez'], env, statePath, publicKeyPem: publicKey, outPath: `${dir}/watch.enc`, fetchImpl, log: () => {}, now: new Date('2026-12-16T13:30:00Z') });
  assert.equal(second.total, 0);
  assert.equal(calls[1].searchParams.get('since_id'), '9');
  assert.equal(calls[1].searchParams.get('start_time'), null);
  assert.match(unlockForReader(readFileSync(`${dir}/watch.enc`, 'utf8'), privateKey), /No new posts/);
  rmSync(dir, { recursive: true, force: true });
});

test('without a preview, a post that names a team is held and the next post that names none goes out', () => {
  const monday = new Date(Date.UTC(2026, 11, 14, 6, 20));
  const tuesday = new Date(Date.UTC(2026, 11, 15, 6, 20));
  const seen = [51, 80, 24];
  // A named purchase is held; the general finding behind it goes out.
  const a = composeCards(richFeed, tuesday, { receipts, state: { subnetsWithSpend: seen } });
  assert.equal(a.held.receipt, '2026-12-09|Chutes');
  assert.equal(a.post.receipt, '2026-12-11|Small buys lose more');
  assert.deepEqual(nextState(richFeed, nextState(richFeed, {}, a.held), a.post).postedReceipts, ['2026-12-09|Chutes', '2026-12-11|Small buys lose more']);
  // On a Monday the week still goes out when a named purchase is held.
  const b = composeCards(richFeed, monday, { receipts, state: { postedReceipts: ['2026-12-11|Small buys lose more'], subnetsWithSpend: seen } });
  assert.equal(b.held.kind, 'purchase');
  assert.equal(b.post.kind, 'weekly');
  // A first sale names a team: held, and nothing else goes out on an ordinary day.
  const done = ['2026-12-11|Small buys lose more', '2026-12-09|Chutes'];
  const c = composeCards(richFeed, tuesday, { receipts, state: { postedReceipts: done, subnetsWithSpend: [51, 24] } });
  assert.equal(c.held.kind, 'first-sale');
  assert.equal(c.post, null);
  // The week and a finding that names no team are never held.
  const d = composeCards(richFeed, monday, { receipts, state: { postedReceipts: done, subnetsWithSpend: seen } });
  assert.equal(d.held, null);
  assert.equal(d.post.kind, 'weekly');
  const e = composeCards(richFeed, tuesday, { receipts, state: { postedReceipts: ['2026-12-09|Chutes'], subnetsWithSpend: seen } });
  assert.equal(e.held, null);
  assert.equal(e.post.kind, 'purchase');
});

test('the weekly post never shows the outside share without the largest-wallet caveat when one wallet is a large part of it', () => {
  const monday = new Date(Date.UTC(2026, 11, 14, 6, 20));
  const done = { postedReceipts: ['2026-12-11|Small buys lose more', '2026-12-09|Chutes'], subnetsWithSpend: [51, 80, 24] };
  const skewed = { ...richFeed, demandSignals: { outsideTopWallet: { outsideShareWithout: 0.2 } } };
  const card = composeCard(skewed, monday, { receipts, state: done });
  assert.match(card.text, /35% was outside money \(20% without the one largest wallet\)/);
  assert.ok(card.text.length <= 280);
  assert.deepEqual(card.tiles[1].rows[2], ['Outside share without the largest wallet', '20%']);
  assert.doesNotMatch(composeCard(richFeed, monday, { receipts, state: done }).text, /largest wallet/);
});

test('one wallet cannot make a record day, and a week it dominates says how much came from it', () => {
  const tuesday = new Date(Date.UTC(2026, 11, 15, 6, 20));
  const monday = new Date(Date.UTC(2026, 11, 14, 6, 20));
  const done = { postedReceipts: ['2026-12-11|Small buys lose more', '2026-12-09|Chutes'], subnetsWithSpend: [51, 80, 24] };
  const trend = richFeed.trend.map((d, i) => (i === 9 ? { ...d, spentUsd: d.spentUsd + 120000 } : d)); // last day: $125,000, earlier days $5,000
  const jump = { from: '2026-12-09T06:17:00.000Z', to: '2026-12-10T06:17:00.000Z' };
  // Without the wallet's $121,000 the day is $4,000: not a record, so nothing is posted.
  const skewed = { ...richFeed, trend, demandSignals: { outsideTopWallet: { usd: 121000, outsideShareWithout: 0.2, mostlyBetween: jump }, outsideTopWalletWeek: { usd: 121000 } } };
  assert.equal(composeCard(skewed, tuesday, { receipts, state: done }), null);
  // Still a record without it ($125,000 - $50,000): posted, with the figure without the wallet.
  const still = composeCard({ ...skewed, demandSignals: { outsideTopWallet: { usd: 50000, mostlyBetween: jump } } }, tuesday, { receipts, state: done });
  assert.equal(still.kind, 'record-day');
  assert.match(still.text, /Without the one largest wallet the day was \$75,000\./);
  assert.deepEqual(still.tiles[0].rows[0], ['Without the one largest wallet', '$75,000']);
  assert.ok(still.text.length <= 280);
  // The wallet's spending came on an earlier day: the record stands as before.
  const earlier = composeCard({ ...skewed, demandSignals: { outsideTopWallet: { usd: 121000, mostlyBetween: { from: '2026-12-03T06:17:00.000Z', to: '2026-12-04T06:17:00.000Z' } } } }, tuesday, { receipts, state: done });
  assert.equal(earlier.kind, 'record-day');
  assert.doesNotMatch(earlier.text, /largest wallet/);
  // The week: $155,000, of which $121,000 from one wallet.
  const week = composeCard(skewed, monday, { receipts, state: done });
  assert.equal(week.kind, 'weekly');
  assert.match(week.text, /^\$155,000 was spent on Bittensor services with Gamma in the past 7 days, \$121,000 of it from one wallet\./);
  assert.deepEqual(week.tiles[0].rows[1], ['Of that, from the one largest wallet', '$121,000']);
  assert.ok(week.text.length <= 280, `${week.text.length} characters`);
});

test("automatic posts keep a team's own buyback apart, without naming the team", () => {
  const monday = new Date(Date.UTC(2026, 11, 14, 6, 20));
  const tuesday = new Date(Date.UTC(2026, 11, 15, 6, 20));
  const done = { postedReceipts: ['2026-12-11|Small buys lose more', '2026-12-09|Chutes'], subnetsWithSpend: [51, 80, 24] };
  // The last day: $125,000 in all, $120,000 of it a team's own buyback. Earlier days $5,000.
  const trend = richFeed.trend.map((d, i) => (i === 9 ? { ...d, spentUsd: d.spentUsd + 120000, buybackSpentUsd: 120000 } : d));
  const own = { ...richFeed, trend, totals: { ...richFeed.totals, spentUsd: 293127, outsideSpentUsd: 60000, emissionSpentUsd: 113127, buybackSpentUsd: 120000 }, demandSignals: { buybackUsd: 120000, buybackWeekUsd: 120000 } };
  const week = composeCard(own, monday, { receipts, state: done });
  assert.match(week.text, /^\$155,000 was spent on Bittensor services with Gamma in the past 7 days, \$120,000 of it a subnet team buying its own service\. Of everything spent since Nov 19, 20% was outside money/);
  assert.ok(week.text.length <= 280, `${week.text.length} characters`);
  assert.doesNotMatch(JSON.stringify(week), /Engy/);
  assert.deepEqual(week.tiles[0].rows[1], ['Of that, a team buying its own service', '$120,000']);
  assert.deepEqual(week.tiles[1].rows[2], ["Teams' own buybacks", '$120,000']);
  // The day without the buyback is $5,000, like every other day: no record.
  assert.equal(composeCard(own, tuesday, { receipts, state: done }), null);
  // A real record on the same day as a buyback is posted, and says what was left out.
  const both = { ...own, trend: trend.map((d, i) => (i === 9 ? { ...d, spentUsd: d.spentUsd + 30000 } : d)) };
  const record = composeCard(both, tuesday, { receipts, state: done });
  assert.equal(record.kind, 'record-day');
  assert.match(record.text, /^\$35,000 was spent .* Not counted: \$120,000 a subnet team spent on its own service\.$/);
  assert.ok(record.text.length <= 280, `${record.text.length} characters`);
});

test('the weekly post leads with outside money when the reading has it, and keeps every caveat', () => {
  const monday = new Date(Date.UTC(2026, 11, 14, 6, 20));
  const done = { postedReceipts: ['2026-12-11|Small buys lose more', '2026-12-09|Chutes'], subnetsWithSpend: [51, 80, 24] };
  const plain = composeCard({ ...richFeed, demandSignals: { outsideWeekUsd: 14000 } }, monday, { receipts, state: done });
  assert.equal(plain.kind, 'weekly');
  assert.match(plain.text, /^\$14,000 of outside money was spent on Bittensor services with Gamma in the past 7 days\. All Gamma spending that week: \$35,000\. Since Nov 19, 35% has been outside money\.$/);
  assert.deepEqual(plain.tiles[0].big, { label: 'Outside money', value: '$14,000', tone: 'good' });
  assert.deepEqual(plain.tiles[0].rows, [['All Gamma spent', '$35,000'], ['Paid by other subnets from emissions', '$21,000']]);
  assert.ok(plain.tiles.every((t) => t.rows.length === 2));
  // One wallet is a fifth or more of the week's outside money, and it moves the all-time share: both are said.
  const skewed = composeCard({ ...richFeed, demandSignals: { outsideWeekUsd: 14000, outsideTopWallet: { outsideShareWithout: 0.2 }, outsideTopWalletWeek: { usd: 7000 } } }, monday, { receipts, state: done });
  assert.match(skewed.text, /\$7,000 of it from one wallet\./);
  assert.match(skewed.text, /35% has been outside money \(20% without the one largest wallet\)/);
  assert.deepEqual(skewed.tiles[0].rows[1], ['Outside money from the one largest wallet', '$7,000']);
  assert.deepEqual(skewed.tiles[1].rows[1], ['Share without the one largest wallet', '20%']);
  assert.ok(skewed.text.length <= 280, `${skewed.text.length} characters`);
});

test('a picture with two rows a panel uses the large type, and one with more keeps the small type', () => {
  const tile = (rows) => ({ heading: 'h', rows, big: { label: 'l', value: 'v', tone: 'good' } });
  const base = { eyebrow: 'e', headline: ['x'], accent: null, footer: 'f' };
  assert.match(cardHtml({ ...base, tiles: [tile([['a', '1'], ['b', '2']])] }), /class="card roomy"/);
  assert.match(cardHtml({ ...base, tiles: [tile([['a', '1'], ['b', '2'], ['c', '3']])] }), /class="card"/);
  assert.match(cardHtml({ ...base, tiles: [] }), /@font-face\{font-family:"Inter"/);
});
