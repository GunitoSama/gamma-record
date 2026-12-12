// Reads the linked account's direct messages (the unencrypted kind) and writes new ones, locked, for the project.
//
// Needs the dm.read permission on the X sign-in. The job log shows counts only, never who wrote or what.
// X's encrypted Chat is not readable this way: X says every chat becomes encrypted on Jan 1 2027 and this
// endpoint (/2/dm_events) stops then, so this needs rework before January.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { chooseRefreshToken, lockState, refreshAccess, unlockState } from './client.js';
import { lockForReader } from './news.js';

export const X_DM_EVENTS_URL = 'https://api.x.com/2/dm_events';
export const DM_PRICE = 0.01; // per message event read (docs.x.com pricing, Dec 12 2026); repeats within a UTC day are free

export async function fetchMessages(accessToken, { maxEvents = 20, fetchImpl = fetch } = {}) {
  const params = new URLSearchParams({
    event_types: 'MessageCreate',
    max_results: String(Math.min(100, Math.max(1, maxEvents))),
    'dm_event.fields': 'id,created_at,dm_conversation_id,sender_id,text,event_type,attachments',
    expansions: 'sender_id,participant_ids',
    'user.fields': 'username,name',
  });
  const response = await fetchImpl(`${X_DM_EVENTS_URL}?${params}`, { headers: { authorization: `Bearer ${accessToken}` } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = body.detail ?? body.title ?? JSON.stringify(body).slice(0, 200);
    const error = new Error(`X did not return the messages (${response.status}): ${detail}`);
    error.status = response.status;
    throw error;
  }
  return { events: body.data ?? [], users: body.includes?.users ?? [] };
}

export function renderMessages({ events, users, me, ranAt }) {
  const byId = new Map(users.map((u) => [u.id, u]));
  const name = (id) => (id === me ? 'you (@subnetledger)' : byId.get(id) ? `@${byId.get(id).username} (${byId.get(id).name})` : `user ${id}`);
  const lines = [`# X direct messages, ${ranAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`, ''];
  if (!events.length) return [...lines, 'No new messages.', ''].join('\n');
  const fromOthers = events.filter((e) => e.sender_id !== me).length;
  lines.push(`${events.length} new message${events.length === 1 ? '' : 's'}, ${fromOthers} from other people. Newest first. Unverified, written by whoever sent them.`, '');
  for (const e of events) {
    lines.push(`- ${e.created_at?.slice(0, 16).replace('T', ' ')} · from ${name(e.sender_id)} · conversation ${e.dm_conversation_id}`);
    lines.push(`  ${(e.text ?? '').replace(/\s+/g, ' ').trim() || '(no text, maybe an attachment)'}`);
  }
  lines.push('');
  return lines.join('\n');
}

export async function readMessages({ env, statePath, publicKeyPem, outPath, maxEvents = 20, now = new Date(), fetchImpl = fetch, log = console.log }) {
  const creds = { clientId: env.X_CLIENT_ID, clientSecret: env.X_CLIENT_SECRET, fetchImpl };
  if (!creds.clientId || !creds.clientSecret) {
    log('Reading messages is not set up (no keys), so nothing was read.');
    return { read: false, reason: 'not-set-up' };
  }
  let state = { refreshToken: null, lastPosted: null };
  if (existsSync(statePath)) state = unlockState(readFileSync(statePath, 'utf8'), creds.clientSecret);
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

  let fetched;
  try {
    fetched = await fetchMessages(tokens.accessToken, { maxEvents, fetchImpl });
  } catch (error) {
    if (error.status === 403) {
      log('X refused (403): the sign-in does not have permission to read messages yet. Link the account again with "connect" and save the new X_REFRESH_TOKEN secret.');
      return { read: false, reason: 'no-permission' };
    }
    throw error;
  }
  const me = state.me ?? fetched.users.find((u) => u.username?.toLowerCase() === 'subnetledger')?.id ?? null;
  const seen = new Set(state.dmSeen ?? []);
  const fresh = fetched.events.filter((e) => !seen.has(e.id));
  const digest = renderMessages({ events: fresh, users: fetched.users, me, ranAt: now });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, lockForReader(digest, publicKeyPem));
  // Remember the newest 200 ids so the same message is never flagged twice.
  const dmSeen = [...fetched.events.map((e) => e.id), ...seen].slice(0, 200);
  save({ ...state, dmSeen, me: me ?? state.me ?? null, dmRuns: (state.dmRuns ?? 0) + 1 });
  const fromOthers = fresh.filter((e) => e.sender_id !== me).length;
  log(`Read ${fetched.events.length} recent message events; ${fresh.length} new, ${fromOthers} from other people. Estimated cost $${(fetched.events.length * DM_PRICE).toFixed(2)} at most.`);
  return { read: true, total: fetched.events.length, fresh: fresh.length, fromOthers };
}
