// One-time: links an X account to the daily post. Runs on your own computer and needs nothing installed but Node.
//
//   node connect.mjs
//
// It asks for the app's Client ID and Client Secret, opens X's approval page, and at the end puts
// one token on your clipboard to save as the GitHub secret X_REFRESH_TOKEN.
// Nothing is written to disk and nothing is sent anywhere except to X.
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { spawn } from 'node:child_process';

const CALLBACK = 'http://127.0.0.1:8765/callback';
const SCOPES = 'tweet.read tweet.write users.read dm.read media offline.access';

const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (question) => (await rl.question(question)).trim();

function tryRun(command, args, input) {
  try {
    const child = spawn(command, args, { stdio: [input === undefined ? 'ignore' : 'pipe', 'ignore', 'ignore'] });
    child.on('error', () => {});
    if (input !== undefined) child.stdin.end(input);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  console.log('\nLinking your X account to the daily post.\n');
  const clientId = await ask('Paste the Client ID, then press Return: ');
  const clientSecret = await ask('Paste the Client Secret, then press Return: ');
  if (!clientId || !clientSecret) throw new Error('Both values are needed.');

  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(16).toString('hex');
  const url = `https://x.com/i/oauth2/authorize?${new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, scope: SCOPES, state, code_challenge: challenge, code_challenge_method: 'S256' })}`;

  const code = await new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const got = new URL(req.url, CALLBACK);
      if (got.pathname !== '/callback') return res.writeHead(404).end();
      const ok = got.searchParams.get('state') === state && got.searchParams.get('code');
      res.writeHead(200, { 'content-type': 'text/html' }).end(`<body style="font:20px system-ui;padding:40px">${ok ? 'Linked. Close this tab and go back to the Terminal.' : 'That did not work. Go back to the Terminal.'}</body>`);
      server.close();
      return ok ? resolve(got.searchParams.get('code')) : reject(new Error(got.searchParams.get('error_description') ?? got.searchParams.get('error') ?? 'X sent back an unexpected answer.'));
    });
    server.on('error', (error) => reject(new Error(`Could not listen for the answer from X (${error.code}). Close other Terminal windows and try again.`)));
    server.listen(8765, '127.0.0.1', () => {
      console.log('\nA browser tab is opening. Make sure it shows the account that should post, then click "Authorize app".');
      console.log('If no tab opens, copy this address into your browser:\n');
      console.log(url);
      console.log('\nWaiting for you to click Authorize...');
      if (process.platform === 'darwin') tryRun('open', [url]);
      else if (process.platform === 'win32') tryRun('cmd', ['/c', 'start', '', url]);
      else tryRun('xdg-open', [url]);
    });
  });

  const response = await fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString('base64')}` },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK, client_id: clientId }).toString(),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.refresh_token) {
    throw new Error(`X did not finish the link (${response.status}): ${body.error_description ?? body.error ?? 'no refresh token was returned'}`);
  }

  const copied = process.platform === 'darwin' && tryRun('pbcopy', [], body.refresh_token);
  console.log('\nLinked.');
  if (copied) {
    console.log('The token is now on your clipboard. Paste it into GitHub as the secret named X_REFRESH_TOKEN.');
    console.log('It is not shown here on purpose. If the paste comes out empty, run this again.');
  } else {
    console.log('Save the line below as the GitHub secret named X_REFRESH_TOKEN, and do not share it anywhere else:\n');
    console.log(body.refresh_token);
  }
}

main()
  .catch((error) => {
    console.error(`\nCould not finish: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => rl.close());
