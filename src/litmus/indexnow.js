// Tells Bing (and the other IndexNow search engines: Yandex, Seznam, Naver) which pages changed,
// so they re-read them within hours instead of days. Bing's index also feeds ChatGPT search and Copilot.
//
//   node src/litmus/indexnow.js <new site folder> <previous site folder>
//
// The key is public by design: the search engine checks that https://subnetledger.com/<key>.txt holds it,
// which proves the ping came from whoever controls the site. It is not a password.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const INDEXNOW_KEY = '370a3799caa04f5ea7a6301e347efb53';
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';

// Pages listed in the sitemap (plus the AI guide) whose content differs from the previous build.
export function changedUrls(newDir, oldDir) {
  const sitemap = readFileSync(join(newDir, 'sitemap.xml'), 'utf8');
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  if (urls.length === 0) return [];
  const origin = new URL(urls[0]).origin;
  const fileOf = (url) => {
    const path = new URL(url).pathname.replace(/^\//, '');
    return path === '' ? 'index.html' : path;
  };
  const candidates = [...urls, `${origin}/llms.txt`];
  return candidates.filter((url) => {
    const file = fileOf(url);
    const now = join(newDir, file);
    if (!existsSync(now)) return false;
    const before = join(oldDir, file);
    return !existsSync(before) || readFileSync(before, 'utf8') !== readFileSync(now, 'utf8');
  });
}

export function pingBody(urls, key = INDEXNOW_KEY) {
  const { host, origin } = new URL(urls[0]);
  return { host, key, keyLocation: `${origin}/${key}.txt`, urlList: urls };
}

const MEANING = {
  200: 'received',
  202: 'received; the key is still being checked (normal the first time)',
  400: 'the request was malformed',
  403: 'the key file was not found or does not match',
  422: 'a link does not belong to the site',
  429: 'too many pings; they will be accepted again later',
};

export async function ping(urls, { fetchImpl = fetch, log = console.log } = {}) {
  if (urls.length === 0) {
    log('IndexNow: no page changed, nothing to send.');
    return 0;
  }
  const res = await fetchImpl(INDEXNOW_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(pingBody(urls)),
  });
  log(`IndexNow: told search engines about ${urls.length} changed page${urls.length === 1 ? '' : 's'}: ${res.status} ${MEANING[res.status] ?? ''}`.trim());
  return res.status;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [newDir = 'site', oldDir = 'before'] = process.argv.slice(2);
  // A failed ping must never fail the daily update: report it and stop.
  Promise.resolve()
    .then(() => ping(changedUrls(newDir, oldDir)))
    .catch((error) => console.log(`IndexNow: ping not sent (${error.message}).`));
}
