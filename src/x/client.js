// Talks to X. Uses OAuth 2.0, the only method X allows for newly created apps.
//
// X hands out a short-lived pass (two hours) and a longer-lived "refresh token" that is swapped
// for a new pass before each post. The swap can also replace the refresh token itself, so the
// newest one is always saved, locked with a key derived from the app's secret.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export const X_AUTHORIZE_URL = 'https://x.com/i/oauth2/authorize';
export const X_TOKEN_URL = 'https://api.x.com/2/oauth2/token';
export const X_POST_URL = 'https://api.x.com/2/tweets';
export const X_SCOPES = 'tweet.read tweet.write users.read dm.read media offline.access';
export const X_MEDIA_URL = 'https://api.x.com/2/media/upload';

// Keys are trimmed so that a secret pasted with a stray space or line break still works.
const basicAuth = (id, secret) => `Basic ${Buffer.from(`${encodeURIComponent(id.trim())}:${encodeURIComponent(secret.trim())}`).toString('base64')}`;

async function tokenRequest(params, { clientId, clientSecret, fetchImpl = fetch }) {
  const response = await fetchImpl(X_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basicAuth(clientId, clientSecret) },
    body: new URLSearchParams({ ...params, client_id: clientId.trim() }).toString(),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) {
    throw new Error(`X did not accept the sign-in (${response.status}): ${body.error_description ?? body.error ?? 'no details given'}`);
  }
  return { accessToken: body.access_token, refreshToken: body.refresh_token ?? null };
}

export const exchangeCode = (code, verifier, redirectUri, creds) => tokenRequest({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri }, creds);

export const refreshAccess = (refreshToken, creds) => tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken }, creds);

export async function createPost(text, accessToken, { fetchImpl = fetch, mediaIds = [], replyTo = null } = {}) {
  const post = { text };
  if (mediaIds.length) post.media = { media_ids: mediaIds };
  if (replyTo) post.reply = { in_reply_to_tweet_id: replyTo };
  const response = await fetchImpl(X_POST_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(post),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.data?.id) {
    throw new Error(`X did not accept the post (${response.status}): ${body.detail ?? body.title ?? JSON.stringify(body).slice(0, 200)}`);
  }
  return body.data.id;
}

// Uploads one image (PNG/JPEG) and returns its media id. Needs the "media" permission on the sign-in.
export async function uploadImage(bytes, filename, accessToken, { fetchImpl = fetch } = {}) {
  const form = new FormData();
  form.append('media', new Blob([bytes], { type: filename.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg' }), filename);
  form.append('media_category', 'tweet_image');
  const response = await fetchImpl(X_MEDIA_URL, { method: 'POST', headers: { authorization: `Bearer ${accessToken}` }, body: form });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.data?.id) {
    throw new Error(`X did not accept the image (${response.status}): ${body.detail ?? body.title ?? JSON.stringify(body).slice(0, 200)}`);
  }
  return body.data.id;
}

export async function deletePost(id, accessToken, { fetchImpl = fetch } = {}) {
  const response = await fetchImpl(`${X_POST_URL}/${id}`, { method: 'DELETE', headers: { authorization: `Bearer ${accessToken}` } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.data?.deleted !== true) {
    throw new Error(`X did not delete the post (${response.status}): ${body.detail ?? body.title ?? JSON.stringify(body).slice(0, 200)}`);
  }
  return true;
}

// ---- Saved state (the newest refresh token and the date of the last post), locked ----

const keyFrom = (clientSecret) => createHash('sha256').update(`subnet-ledger-state:${clientSecret}`).digest();

export function lockState(state, clientSecret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(clientSecret), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(state), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

export function unlockState(locked, clientSecret) {
  const raw = Buffer.from(locked.trim(), 'base64');
  const decipher = createDecipheriv('aes-256-gcm', keyFrom(clientSecret), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
}

// Picks which refresh token to use. The saved one normally wins, because X replaces it on each use.
// When the X_REFRESH_TOKEN secret is changed (a fresh sign-in with new permissions), the saved one is
// dropped and the new secret takes over, which is remembered by a fingerprint of the secret.
export const tokenFingerprint = (token) => createHash('sha256').update(`seed:${token}`).digest('hex').slice(0, 16);

export function chooseRefreshToken(state, envTokenRaw) {
  const envToken = envTokenRaw?.trim() || undefined; // a secret pasted with a stray space or line break still works
  const seed = envToken ? tokenFingerprint(envToken) : null;
  // A saved sign-in from before fingerprints were kept is adopted as coming from the current secret.
  if (state.refreshToken && state.seededFrom === undefined) return { refreshToken: state.refreshToken, seededFrom: seed, replaced: false };
  if (envToken && state.seededFrom !== seed) return { refreshToken: envToken, seededFrom: seed, replaced: Boolean(state.refreshToken) };
  return { refreshToken: state.refreshToken ?? envToken ?? null, seededFrom: state.seededFrom ?? seed, replaced: false };
}

// Opens the saved state. If it cannot be opened (the Client Secret changed, or the file is damaged), starts fresh
// so that a newly pasted X_REFRESH_TOKEN secret can take over instead of the job crashing.
export function loadState(statePath, clientSecret, { existsSync, readFileSync }, log = () => {}) {
  const fresh = { refreshToken: null, lastPosted: null };
  if (!existsSync(statePath)) return fresh;
  try {
    return unlockState(readFileSync(statePath, 'utf8'), clientSecret);
  } catch {
    log('The saved X sign-in could not be opened (were the app keys changed?), so the X_REFRESH_TOKEN secret is used instead.');
    return fresh;
  }
}

export function pkcePair() {
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}
