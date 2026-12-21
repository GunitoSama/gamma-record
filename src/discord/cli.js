// Discord reader for the record.
//
//   npm run discord -- watch   read new messages from Anthony's own server and write them, locked (used by the Discord watch job)
//
// Options: --state <file> (ids of the last messages seen, plain), --out <file>, --public-key <file>.
import { readFileSync } from 'node:fs';
import { watchDiscord } from './watch.js';

function option(args, name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
}

const args = process.argv.slice(2);
const command = args[0];
if (command === 'watch') {
  await watchDiscord({
    env: process.env,
    statePath: option(args, 'state', 'state/discord-watch.json'),
    publicKeyPem: readFileSync(option(args, 'public-key', 'news/reader-public.pem'), 'utf8'),
    outPath: option(args, 'out', 'news-out/discord.enc'),
  });
} else {
  console.log('Commands: watch');
  process.exitCode = command ? 1 : 0;
}
