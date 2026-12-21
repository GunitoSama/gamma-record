// Posting to X.
//
//   npm run x -- preview     show the post that would go out today (sends nothing)
//   npm run x -- connect     one-time: link the X account from your own computer
//   npm run x -- post        send today's post (used by the daily job)
//   npm run x -- check       confirm the sign-in works and renew it, without posting
//   npm run x -- post-card   send the picture post built by "card" (--dir), then the reply with the link; once a day at most
//   npm run x -- card        build today's picture post into a folder (--out): card.png, post.txt, reply.txt, card.json. Posts nothing
//   npm run x -- say         send one post from a text file (--file); --image <png> attaches a picture, --reply-to <id> makes it a reply,
//                            --delete <id> first removes an earlier post. The daily post is unaffected
//   npm run x -- profile     print the linked account's public profile (name, bio, link, banner), posting nothing; --recent N lists its latest N posts
//   npm run x -- watch       read new posts from the accounts in news/watch.json and write them, locked (used by the watch job)
//   npm run x -- dm          read new direct messages and write them, locked, for the project (used by the DM job)
//   npm run x -- news        search X for the watchlist and write a locked digest (used by the news job)
//   npm run x -- read-news   unlock a digest with the private key: --file <digest> --key <private key file>
//
// Keys are read from the environment and never printed:
//   X_CLIENT_ID, X_CLIENT_SECRET   from the X developer console
//   X_REFRESH_TOKEN                printed once by "connect"; only needed for the very first post
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { composePost } from './compose.js';
import { readNews, unlockForReader } from './news.js';
import { composeCard, composeCards, nextState } from './card.js';
import { renderCardPng } from './render.js';
import { X_AUTHORIZE_URL, X_SCOPES, chooseRefreshToken, createPost, loadState, deletePost, exchangeCode, uploadImage, lockState, pkcePair, refreshAccess, unlockState } from './client.js';
import { readMessages } from './dm.js';
import { watchAccounts } from './watch.js';

const CALLBACK = 'http://127.0.0.1:8765/callback';

function option(args, name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
}

export async function postToday({ feed, env, statePath, now = new Date(), fetchImpl = fetch, log = console.log, checkOnly = false }) {
  const creds = { clientId: env.X_CLIENT_ID, clientSecret: env.X_CLIENT_SECRET, fetchImpl };
  if (!creds.clientId || !creds.clientSecret) {
    log('Posting to X is not set up yet (no keys), so nothing was sent.');
    return { posted: false, reason: 'not-set-up' };
  }
  let state = loadState(statePath, creds.clientSecret, { existsSync, readFileSync }, log);
  const today = now.toISOString().slice(0, 10);
  if (!checkOnly && state.lastPosted === today) {
    log(`Already posted today (${today}), so nothing was sent.`);
    return { posted: false, reason: 'already-posted' };
  }
  const { refreshToken, seededFrom, replaced } = chooseRefreshToken(state, env.X_REFRESH_TOKEN);
  if (!refreshToken) {
    log('The X account is not linked yet (run "npm run x -- connect" once), so nothing was sent.');
    return { posted: false, reason: 'not-linked' };
  }
  if (replaced) log('A new X sign-in was found in the secrets and replaces the saved one.');

  const save = (next) => {
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(statePath, `${lockState(next, creds.clientSecret)}\n`);
  };
  const tokens = await refreshAccess(refreshToken, creds);
  // Save the new refresh token before posting: if X replaced it, the old one no longer works.
  state = { ...state, refreshToken: tokens.refreshToken ?? refreshToken, seededFrom };
  save(state);

  const post = composePost(feed, now);
  if (checkOnly) {
    log(`The X sign-in works${tokens.refreshToken ? ' and the renewed sign-in was saved' : ''}. Nothing was posted. Today's post would be:`);
    log(post.text);
    return { posted: false, reason: 'check-only', text: post.text };
  }
  const id = await createPost(post.text, tokens.accessToken, { fetchImpl });
  save({ ...state, lastPosted: today });
  log(`Posted (${post.kind}${post.hasLink ? ', with link' : ''}): ${post.text}`);
  return { posted: true, id, text: post.text };
}

// One-time: opens X's approval page, waits for the answer on this computer, and prints the token to store.
async function connect(env, log) {
  const clientId = env.X_CLIENT_ID;
  const clientSecret = env.X_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error('Set X_CLIENT_ID and X_CLIENT_SECRET first.');
  const { verifier, challenge } = pkcePair();
  const stateValue = pkcePair().verifier.slice(0, 24);
  const url = `${X_AUTHORIZE_URL}?${new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, scope: X_SCOPES, state: stateValue, code_challenge: challenge, code_challenge_method: 'S256' })}`;
  const code = await new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const got = new URL(req.url, CALLBACK);
      if (got.pathname !== '/callback') return res.writeHead(404).end();
      const ok = got.searchParams.get('state') === stateValue && got.searchParams.get('code');
      res.writeHead(200, { 'content-type': 'text/html' }).end(`<h2>${ok ? 'Linked. You can close this tab and go back to the Terminal.' : 'That did not work. Go back to the Terminal.'}</h2>`);
      server.close();
      return ok ? resolve(got.searchParams.get('code')) : reject(new Error(got.searchParams.get('error') ?? 'X sent back an unexpected answer.'));
    });
    server.listen(8765, '127.0.0.1', () => {
      log('Open this address in the browser where you are signed in to the X account that should post:');
      log('');
      log(url);
      log('');
      log('Then click "Authorize app". Waiting...');
    });
  });
  const tokens = await exchangeCode(code, verifier, CALLBACK, { clientId, clientSecret });
  if (!tokens.refreshToken) throw new Error('X did not return a refresh token. Check that the app is a "Web App, Automated App or Bot".');
  log('');
  log('Linked. Save the line below as the GitHub secret named X_REFRESH_TOKEN. Do not share it anywhere else.');
  log('');
  log(tokens.refreshToken);
}

// Prints the linked account's own public profile. Renews and saves the sign-in like the other commands.
// Sends one post with the given text. Renews and saves the sign-in; leaves the daily post's own record alone.
export async function postText({ text, deleteId = null, imagePath = null, replyTo = null, env, statePath, fetchImpl = fetch, log = console.log }) {
  const clean = (text ?? '').replace(/\r/g, '').trim();
  if (!clean && !deleteId) throw new Error('The post is empty.');
  if (clean.length > 280) throw new Error(`The post is ${clean.length} characters, over X's 280.`);
  const creds = { clientId: env.X_CLIENT_ID, clientSecret: env.X_CLIENT_SECRET, fetchImpl };
  if (!creds.clientId || !creds.clientSecret) throw new Error('No X keys, so nothing was sent.');
  let state = loadState(statePath, creds.clientSecret, { existsSync, readFileSync }, log);
  const { refreshToken, seededFrom } = chooseRefreshToken(state, env.X_REFRESH_TOKEN);
  if (!refreshToken) throw new Error('The X account is not linked yet.');
  const tokens = await refreshAccess(refreshToken, creds);
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, `${lockState({ ...state, refreshToken: tokens.refreshToken ?? refreshToken, seededFrom }, creds.clientSecret)}\n`);
  if (deleteId) {
    await deletePost(deleteId, tokens.accessToken, { fetchImpl });
    log(`Deleted post ${deleteId}.`);
    if (!clean) return null;
  }
  const mediaIds = [];
  if (imagePath) {
    mediaIds.push(await uploadImage(readFileSync(imagePath), imagePath.split('/').pop(), tokens.accessToken, { fetchImpl }));
    log('Image uploaded.');
  }
  const id = await createPost(clean, tokens.accessToken, { fetchImpl, mediaIds, replyTo });
  log(`Posted${replyTo ? ' (as a reply)' : ''}: https://x.com/i/status/${id}`);
  return id;
}

// Sends the picture post that "card" built: the picture with the short text, then the reply that carries
// the link. Keeps the same once-a-day guard as the plain daily post.
export async function postCard({ dir, env, statePath, now = new Date(), fetchImpl = fetch, log = console.log }) {
  const today = now.toISOString().slice(0, 10);
  const creds = { clientId: env.X_CLIENT_ID, clientSecret: env.X_CLIENT_SECRET, fetchImpl };
  if (!creds.clientId || !creds.clientSecret) throw new Error('No X keys, so nothing was sent.');
  const state = loadState(statePath, creds.clientSecret, { existsSync, readFileSync }, log);
  if (state.lastPosted === today) {
    log(`Already posted today (${today}), so nothing was sent.`);
    return { posted: false, reason: 'already-posted' };
  }
  if (!existsSync(`${dir}/post.txt`)) {
    log('No picture post was built for today, so nothing was sent.');
    return { posted: false, reason: 'nothing-built' };
  }
  const text = readFileSync(`${dir}/post.txt`, 'utf8');
  const reply = existsSync(`${dir}/reply.txt`) ? readFileSync(`${dir}/reply.txt`, 'utf8').trim() : '';
  const id = await postText({ text, imagePath: `${dir}/card.png`, env, statePath, fetchImpl, log });
  const after = loadState(statePath, creds.clientSecret, { existsSync, readFileSync }, log);
  writeFileSync(statePath, `${lockState({ ...after, lastPosted: today }, creds.clientSecret)}\n`);
  let replyId = null;
  if (reply) replyId = await postText({ text: reply, replyTo: id, env, statePath, fetchImpl, log });
  return { posted: true, id, replyId };
}

export async function showProfile({ env, statePath, recent = 0, fetchImpl = fetch, log = console.log }) {
  const creds = { clientId: env.X_CLIENT_ID, clientSecret: env.X_CLIENT_SECRET, fetchImpl };
  if (!creds.clientId || !creds.clientSecret) throw new Error('No X keys, so nothing was read.');
  let state = loadState(statePath, creds.clientSecret, { existsSync, readFileSync }, log);
  const { refreshToken, seededFrom } = chooseRefreshToken(state, env.X_REFRESH_TOKEN);
  if (!refreshToken) throw new Error('The X account is not linked yet.');
  const tokens = await refreshAccess(refreshToken, creds);
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, `${lockState({ ...state, refreshToken: tokens.refreshToken ?? refreshToken, seededFrom }, creds.clientSecret)}\n`);
  const fields = 'name,username,description,url,location,profile_banner_url,profile_image_url,verified,verified_type,entities,created_at,public_metrics,pinned_tweet_id';
  const response = await fetchImpl(`https://api.x.com/2/users/me?user.fields=${fields}`, { headers: { authorization: `Bearer ${tokens.accessToken}` } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`X did not return the profile (${response.status}): ${body.detail ?? body.title ?? ''}`);
  log(JSON.stringify(body.data, null, 2));
  if (recent > 0) {
    // The account's own latest posts and replies (public), to confirm what went out by hand. About $0.005 a post.
    const q = `max_results=${Math.min(Math.max(recent, 5), 100)}&tweet.fields=created_at,referenced_tweets,in_reply_to_user_id,public_metrics,conversation_id`;
    const posts = await fetchImpl(`https://api.x.com/2/users/${body.data.id}/tweets?${q}`, { headers: { authorization: `Bearer ${tokens.accessToken}` } });
    const list = await posts.json().catch(() => ({}));
    if (!posts.ok) throw new Error(`X did not return the posts (${posts.status}): ${list.detail ?? list.title ?? ''}`);
    log(`Latest ${list.data?.length ?? 0} posts:`);
    for (const p of list.data ?? []) {
      const replyTo = (p.referenced_tweets ?? []).find((r) => r.type === 'replied_to')?.id;
      const m = p.public_metrics ?? {};
      log(`- ${p.created_at} ${p.id}${replyTo ? ` (reply to ${replyTo})` : ''} · ${m.impression_count ?? '?'} views, ${m.like_count ?? 0} likes, ${m.reply_count ?? 0} replies, ${(m.retweet_count ?? 0) + (m.quote_count ?? 0)} reposts, ${m.bookmark_count ?? 0} bookmarks`);
      log(`  ${p.text.replace(/\s+/g, ' ')}`);
    }
  }
  return body.data;
}

export async function run(args, { env = process.env, log = console.log } = {}) {
  const command = args[0] ?? 'help';
  const feedPath = option(args, 'feed', 'site/feed.json');
  if (command === 'preview') {
    const feed = JSON.parse(readFileSync(feedPath, 'utf8'));
    const days = Number(option(args, 'days', 1));
    for (let i = 0; i < days; i += 1) {
      const date = new Date(Date.now() + i * 86_400_000);
      const post = composePost(feed, date);
      log(`${date.toISOString().slice(0, 10)} (${post.kind}, ${post.text.length} characters${post.hasLink ? ', with link' : ''})`);
      log(post.text);
      log('');
    }
  } else if (command === 'post') {
    const feed = JSON.parse(readFileSync(feedPath, 'utf8'));
    await postToday({ feed, env, statePath: option(args, 'state', 'state/x-token.enc'), log });
  } else if (command === 'check') {
    const feed = JSON.parse(readFileSync(feedPath, 'utf8'));
    await postToday({ feed, env, statePath: option(args, 'state', 'state/x-token.enc'), log, checkOnly: true });
  } else if (command === 'post-card') {
    await postCard({ dir: option(args, 'dir', 'preview'), env, statePath: option(args, 'state', 'state/x-token.enc'), log });
  } else if (command === 'card') {
    const feed = JSON.parse(readFileSync(feedPath, 'utf8'));
    const date = option(args, 'date', null);
    const receiptsPath = option(args, 'receipts', 'receipts/receipts.json');
    const statePath = option(args, 'card-state', null);
    const receipts = existsSync(receiptsPath) ? JSON.parse(readFileSync(receiptsPath, 'utf8')) : [];
    // An empty file counts as no state (the workflow creates one when the previews branch has none yet).
    const savedState = statePath && existsSync(statePath) ? readFileSync(statePath, 'utf8').trim() : '';
    const state = savedState ? JSON.parse(savedState) : {};
    // Findings that were posted by hand before this existed are listed in news/x-posting.json.
    const postingPath = option(args, 'posting', 'news/x-posting.json');
    const alreadyPosted = existsSync(postingPath) ? JSON.parse(readFileSync(postingPath, 'utf8')).alreadyPosted ?? [] : [];
    state.postedReceipts = [...new Set([...(state.postedReceipts ?? []), ...alreadyPosted])];
    const when = date ? new Date(`${date}T06:20:00Z`) : new Date();
    // --hold-named (used when posts go out without a preview): a post that names a team is set aside in held/
    // for Anthony's yes, and the next post in line that names no team is built for sending.
    const { post: card, held } = args.includes('--hold-named') ? composeCards(feed, when, { receipts, state }) : { post: composeCard(feed, when, { receipts, state }), held: null };
    const out = option(args, 'out', 'preview');
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    writeFileSync(`${out}/state.json`, `${JSON.stringify(nextState(feed, nextState(feed, state, held), card), null, 2)}\n`);
    const save = async (c, dir) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${dir}/post.txt`, `${c.text}\n`);
      writeFileSync(`${dir}/reply.txt`, `${c.reply}\n`);
      writeFileSync(`${dir}/card.json`, `${JSON.stringify(c, null, 2)}\n`);
      if (!args.includes('--no-image')) await renderCardPng(c, `${dir}/card.png`);
    };
    if (held) {
      await save(held, `${out}/held`);
      log(`Set aside the ${held.kind} picture post in ${out}/held/: it names a team, so it waits for a yes. Nothing was posted.`);
      log(held.text);
    }
    if (!card) {
      writeFileSync(`${out}/skip.txt`, 'Nothing moved enough to post today.\n');
      log(`Nothing ${held ? 'else ' : ''}moved enough to post today (no new purchase finding, not Monday, no first sale, no record day). Nothing was built.`);
      return;
    }
    await save(card, out);
    log(`Built the ${card.kind} picture post in ${out}/ (${card.text.length} characters${card.reply ? ', with a link in the reply' : ', no reply'}). Nothing was posted.`);
    log(card.text);
  } else if (command === 'say') {
    const file = option(args, 'file', 'post-once.txt');
    await postText({ text: existsSync(file) ? readFileSync(file, 'utf8') : '', deleteId: option(args, 'delete', null), imagePath: option(args, 'image', null), replyTo: option(args, 'reply-to', null), env, statePath: option(args, 'state', 'state/x-token.enc'), log });
  } else if (command === 'profile') {
    await showProfile({ env, statePath: option(args, 'state', 'state/x-token.enc'), recent: Number(option(args, 'recent', 0)), log });
  } else if (command === 'dm') {
    await readMessages({
      env,
      statePath: option(args, 'state', 'state/x-token.enc'),
      publicKeyPem: readFileSync(option(args, 'public-key', 'news/reader-public.pem'), 'utf8'),
      outPath: option(args, 'out', 'news-out/dm.enc'),
      maxEvents: Number(option(args, 'max', 20)),
      log,
    });
  } else if (command === 'watch') {
    const conf = JSON.parse(readFileSync(option(args, 'config', 'news/watch.json'), 'utf8'));
    await watchAccounts({
      accounts: option(args, 'accounts', null) ? option(args, 'accounts', '').split(',').map((a) => a.trim()).filter(Boolean) : conf.accounts,
      conversation: option(args, 'thread', null),
      query: option(args, 'query', null),
      topics: conf.topics,
      env,
      statePath: option(args, 'state', 'state/x-token.enc'),
      publicKeyPem: readFileSync(option(args, 'public-key', 'news/reader-public.pem'), 'utf8'),
      outPath: option(args, 'out', 'news-out/watch.enc'),
      maxPosts: Number(option(args, 'max', 20)),
      capUsd: Number(option(args, 'cap', 0.2)),
      log,
    });
  } else if (command === 'news') {
    const watch = JSON.parse(readFileSync(option(args, 'watchlist', 'news/watchlist.json'), 'utf8'));
    await readNews({
      watchlist: watch.searches,
      replyRules: watch.replyOpportunities ?? {},
      questionRules: watch.questions ?? {},
      review: JSON.parse(readFileSync(option(args, 'questions', 'news/questions.json'), 'utf8')),
      env,
      statePath: option(args, 'state', 'state/x-token.enc'),
      publicKeyPem: readFileSync(option(args, 'public-key', 'news/reader-public.pem'), 'utf8'),
      outPath: option(args, 'out', 'news-out/digest.enc'),
      hours: Number(option(args, 'hours', 24)),
      capUsd: Number(option(args, 'cap', 0.3)),
      log,
    });
  } else if (command === 'read-news') {
    log(unlockForReader(readFileSync(option(args, 'file', 'latest.enc'), 'utf8'), readFileSync(option(args, 'key', 'reader-private.pem'), 'utf8')));
  } else if (command === 'connect') {
    await connect(env, log);
  } else {
    log('Commands: preview [--days 7] | connect | check | post | card | post-card | say | profile | dm | watch | news | read-news');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run(process.argv.slice(2)).catch((error) => {
    console.error(`Could not finish: ${error.message}`);
    process.exitCode = 1;
  });
}
