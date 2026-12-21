// Reads new messages from Anthony's own Discord server and writes them, locked, for the project.
//
// The server holds copies of announcement channels he pressed "Follow" on (for example #announce in the
// Bittensor server), so the record never reads his user account or anyone else's server: a bot he owns reads
// his own server, which Discord's terms allow. Used by the "Discord watch" job about once an hour.
// Each run reads only messages newer than the last one seen per channel (kept as ids on the news branch;
// ids say nothing about content). The job log shows counts only.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { lockForReader } from '../x/news.js';

export const DISCORD_API = 'https://discord.com/api/v10';
const TEXT = 0;
const ANNOUNCEMENT = 5;

export function loadWatchState(path) {
  if (!existsSync(path)) return { lastIds: {} };
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return { lastIds: {}, ...parsed };
  } catch {
    return { lastIds: {} };
  }
}

async function get(path, token, fetchImpl) {
  const response = await fetchImpl(`${DISCORD_API}${path}`, { headers: { authorization: `Bot ${token}`, 'user-agent': 'DiscordBot (subnetledger.com, 1.0)' } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`Discord read failed (${response.status}): ${body.message ?? JSON.stringify(body).slice(0, 200)}`);
    error.status = response.status;
    throw error;
  }
  return body;
}

// Every text or announcement channel in every server the bot is in (it should be in exactly one: Anthony's).
export async function listChannels(token, fetchImpl) {
  const guilds = await get('/users/@me/guilds', token, fetchImpl);
  const channels = [];
  for (const guild of guilds) {
    const all = await get(`/guilds/${guild.id}/channels`, token, fetchImpl);
    for (const c of all) if (c.type === TEXT || c.type === ANNOUNCEMENT) channels.push({ id: c.id, name: c.name, guild: guild.name });
  }
  return channels;
}

// Followed channels arrive as webhook messages; the original source channel is in message_reference.
export function messageText(m) {
  const parts = [m.content ?? ''];
  for (const e of m.embeds ?? []) parts.push([e.title, e.description].filter(Boolean).join(': '));
  for (const a of m.attachments ?? []) parts.push(`[file: ${a.filename}]`);
  return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

export function renderDiscordWatch({ messages, ranAt }) {
  const stamp = ranAt.toISOString().slice(0, 16).replace('T', ' ');
  const lines = [`# Discord watch, ${stamp} UTC`, ''];
  if (!messages.length) return [...lines, 'No new messages.', ''].join('\n');
  lines.push(`${messages.length} new message${messages.length === 1 ? '' : 's'}. Newest first. Written by the authors, not checked.`, '');
  for (const m of messages) {
    const who = m.author?.username ?? 'unknown';
    lines.push(`- ${m.timestamp?.slice(0, 16).replace('T', ' ')} · #${m.channelName} · ${who}${m.webhook_id ? ' (followed channel)' : ''} · ${m.id}`);
    lines.push(`  ${messageText(m) || '(no text)'}`);
  }
  lines.push('');
  return lines.join('\n');
}

export async function watchDiscord({ env, statePath, publicKeyPem, outPath, maxPerChannel = 50, firstRunHours = 6, now = new Date(), fetchImpl = fetch, log = console.log }) {
  const token = env.DISCORD_BOT_TOKEN;
  if (!token) {
    log('Discord watching is not set up (no bot token), so nothing was read.');
    return { read: false, reason: 'not-set-up' };
  }
  const state = loadWatchState(statePath);
  const channels = await listChannels(token, fetchImpl);
  if (!channels.length) {
    log('The bot is not in any server yet, so nothing was read.');
    return { read: false, reason: 'no-server' };
  }
  // Discord ids carry their creation time (snowflakes): a cutoff id stands for "newer than this time".
  const cutoff = (BigInt(now.getTime() - firstRunHours * 3_600_000 - 1_420_070_400_000) << 22n).toString();
  const messages = [];
  const lastIds = { ...state.lastIds };
  for (const c of channels) {
    const after = lastIds[c.id] ?? cutoff;
    let batch;
    try {
      batch = await get(`/channels/${c.id}/messages?after=${after}&limit=${Math.min(100, maxPerChannel)}`, token, fetchImpl);
    } catch (error) {
      if (error.status === 403) continue; // a channel the bot may not read
      throw error;
    }
    for (const m of batch) messages.push({ ...m, channelName: c.name });
    const newest = batch.map((m) => BigInt(m.id)).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))[0];
    if (newest !== undefined) lastIds[c.id] = newest.toString();
  }
  messages.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? 1 : -1));
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, lockForReader(renderDiscordWatch({ messages, ranAt: now }), publicKeyPem));
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, `${JSON.stringify({ lastIds, runs: (state.runs ?? 0) + 1, lastRun: now.toISOString() }, null, 2)}\n`);
  log(`Read ${messages.length} new message${messages.length === 1 ? '' : 's'} from ${channels.length} channel${channels.length === 1 ? '' : 's'}.`);
  return { read: true, total: messages.length, channels: channels.length };
}
