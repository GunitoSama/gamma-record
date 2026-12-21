import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import test from 'node:test';
import { messageText, renderDiscordWatch, watchDiscord } from '../src/discord/watch.js';
import { unlockForReader } from '../src/x/news.js';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });

function fakeDiscord(messages) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), auth: init.headers.authorization });
    const path = String(url).replace('https://discord.com/api/v10', '');
    const ok = (body) => new Response(JSON.stringify(body), { status: 200 });
    if (path === '/users/@me/guilds') return ok([{ id: 'g1', name: 'Subnet Ledger feed' }]);
    if (path === '/guilds/g1/channels') return ok([{ id: 'c1', name: 'announce', type: 0 }, { id: 'v1', name: 'voice', type: 2 }, { id: 'c2', name: 'private', type: 0 }]);
    if (path.startsWith('/channels/c2/')) return new Response(JSON.stringify({ message: 'Missing Access' }), { status: 403 });
    if (path.startsWith('/channels/c1/messages')) {
      const after = BigInt(new URL(String(url)).searchParams.get('after'));
      return ok(messages.filter((m) => BigInt(m.id) > after));
    }
    return new Response('{}', { status: 404 });
  };
  return { fetchImpl, calls };
}

test('the Discord watch reads only newer messages from readable channels, locks them and logs counts only', async () => {
  const dir = 'test/tmp-discord';
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const messages = [
    { id: '1584540942336000000', timestamp: '2026-12-21T12:00:00Z', author: { username: 'Subtensor' }, webhook_id: 'w', content: 'Subnet 67 gamma: disabled -> enabled', embeds: [] },
    { id: '1584548492083200000', timestamp: '2026-12-21T12:30:00Z', author: { username: 'const' }, content: '', embeds: [{ title: 'Release 9.9', description: 'gated flow' }] },
  ];
  const { fetchImpl, calls } = fakeDiscord(messages);
  const logs = [];
  const statePath = `${dir}/state.json`;
  const result = await watchDiscord({ env: { DISCORD_BOT_TOKEN: 'tok' }, statePath, publicKeyPem: publicKey, outPath: `${dir}/d.enc`, fetchImpl, now: new Date('2026-12-21T13:00:00Z'), log: (l) => logs.push(l) });
  assert.equal(result.total, 2);
  assert.ok(calls.every((c) => c.auth === 'Bot tok'));
  const digest = unlockForReader(readFileSync(`${dir}/d.enc`, 'utf8'), privateKey);
  assert.match(digest, /2 new messages/);
  assert.match(digest, /#announce · Subtensor \(followed channel\)/);
  assert.match(digest, /Release 9.9: gated flow/);
  assert.ok(digest.indexOf('Release 9.9') < digest.indexOf('Subnet 67'), 'newest first');
  assert.ok(!logs.join('\n').includes('gated flow'), 'log shows no content');
  assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).lastIds.c1, '1584548492083200000');

  const again = await watchDiscord({ env: { DISCORD_BOT_TOKEN: 'tok' }, statePath, publicKeyPem: publicKey, outPath: `${dir}/d.enc`, fetchImpl, log: () => {} });
  assert.equal(again.total, 0);
  assert.match(unlockForReader(readFileSync(`${dir}/d.enc`, 'utf8'), privateKey), /No new messages/);
  rmSync(dir, { recursive: true, force: true });
});

test('without a bot token the Discord watch reads nothing and writes nothing', async () => {
  const result = await watchDiscord({ env: {}, statePath: 'test/none.json', publicKeyPem: publicKey, outPath: 'test/none.enc', fetchImpl: async () => { throw new Error('must not be called'); }, log: () => {} });
  assert.equal(result.read, false);
  assert.ok(!existsSync('test/none.enc'));
});

test('message text joins content, embeds and attachments', () => {
  assert.equal(messageText({ content: 'hi', embeds: [{ title: 'T', description: 'D' }], attachments: [{ filename: 'a.png' }] }), 'hi T: D [file: a.png]');
  assert.match(renderDiscordWatch({ messages: [], ranAt: new Date('2026-12-21T13:00:00Z') }), /No new messages/);
});
