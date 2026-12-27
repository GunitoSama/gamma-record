// Command line for Subnet Ledger.
//
//   npm run litmus -- snapshot              read today's Gamma totals from the chain and save them
//   npm run litmus -- history               take one reading per day since Gamma launched (a few minutes; safe to rerun)
//   npm run litmus -- report                print the scoreboard from what is saved
//   npm run litmus -- report --json         the same, as data
//   npm run litmus -- page                  build the public site (page, feed and AI guide) into the site/ folder
//   npm run litmus -- probe                 show the raw chain data, for troubleshooting
import { ENDPOINTS, connect, eventsAt, finalizedBlock, scanEvents, snapshot, withRetry } from './chain.js';
import { computeMetrics, dailySeries, formatReport, withoutWallets } from './metrics.js';
import { BLOCKS_PER_DAY, gammaToUsd } from './units.js';
import { openLitmusStore } from './store.js';
import { OWN_WALLETS, buildSite, unusableReceipts } from './page.js';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Gamma was switched on around this block (Nov 9-11, 2026). History before it has nothing to find.
export const GAMMA_START_BLOCK = 9_460_000;

function option(args, name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
}

const jsonSafe = (value) => JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2);

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const currentReport = (store) => computeMetrics(store.latestSnapshot(), store.events(), dailySeries(store.allSnapshots()));

export async function run(args, { log = console.log, connectImpl = connect, dbPath = process.env.LITMUS_DB ?? 'data/litmus.db', sleep = realSleep } = {}) {
  const command = args[0] ?? 'help';
  const store = openLitmusStore(dbPath);
  let api = null;
  try {
    if (command === 'snapshot') {
      api = await connectImpl(option(args, 'endpoint', ENDPOINTS.finney));
      const snap = await snapshot(api);
      store.saveSnapshot(snap);
      log(`Saved block ${snap.block}: ${snap.deposits.length} deposits, ${snap.spent.length} spending records, ${snap.enabled.length} subnets accept Gamma.`);
      log('');
      log(formatReport(currentReport(store)));
    } else if (command === 'history') {
      api = await connectImpl(option(args, 'endpoint', ENDPOINTS.archive));
      const head = await finalizedBlock(api);
      const saved = new Set(store.snapshotBlocks());
      const wanted = [];
      for (let block = GAMMA_START_BLOCK; block < head; block += BLOCKS_PER_DAY) wanted.push(block);
      const todo = wanted.filter((block) => !saved.has(block));
      log(`Taking one reading per day since Gamma launched: ${todo.length} to load, ${wanted.length - todo.length} already saved.`);
      let n = 0;
      for (const block of todo) {
        n += 1;
        const snap = await withRetry(() => snapshot(api, { block }), {
          sleep,
          onWait: (ms) => log(`  The public node asked us to slow down. Waiting ${Math.round(ms / 1000)} seconds, then continuing.`),
        });
        if (!snap) {
          log(`  ${n}/${todo.length} · block ${block} · before Gamma existed, skipped`);
        } else {
          store.saveSnapshot(snap);
          const spentUsd = snap.spent.reduce((total, row) => total + gammaToUsd(row.amount), 0);
          log(`  ${n}/${todo.length} · ${new Date(snap.ts).toISOString().slice(0, 10)} · ${snap.deposits.length} deposits · $${Math.round(spentUsd).toLocaleString('en-US')} spent to date`);
        }
        await sleep(1500); // be polite to the public node
      }
      if (!store.latestSnapshot()) {
        log('No readings could be saved.');
      } else {
        log('');
        log(formatReport(currentReport(store)));
      }
    } else if (command === 'events') {
      // Advanced and very slow on public nodes: walks every block for individual mints and spends.
      api = await connectImpl(option(args, 'endpoint', ENDPOINTS.archive));
      const done = store.eventRange();
      const from = Number(option(args, 'from', done ? done.to + 1 : GAMMA_START_BLOCK));
      const to = Number(option(args, 'to', await finalizedBlock(api)));
      let found = 0;
      await scanEvents(api, {
        from,
        to,
        readBlock: (node, block) => withRetry(() => eventsAt(node, block), { sleep, onWait: (ms) => log(`  Waiting ${Math.round(ms / 1000)} seconds for the public node.`) }),
        onBatch: async (batch) => {
          store.saveEvents(batch);
          found += batch.rows.length;
          log(`  block ${batch.to} of ${to} · ${found} Gamma events so far`);
        },
      });
      log(`Done. ${found} Gamma events saved.`);
    } else if (command === 'report') {
      const snap = store.latestSnapshot();
      if (!snap) {
        log('Nothing saved yet. Run: npm run litmus -- snapshot');
      } else {
        const report = currentReport(store);
        log(args.includes('--json') ? jsonSafe(report) : formatReport(report));
      }
    } else if (command === 'page') {
      if (!store.latestSnapshot()) {
        log('Nothing saved yet. Run: npm run litmus -- snapshot');
      } else {
        const out = option(args, 'out', 'site');
        // Subnet Ledger's own buyer wallet is public (OWN_WALLETS) and always left out of the published numbers.
        // Further addresses to leave out can be given in OWN_WALLET_KEYS (separated by commas); those are not shown.
        const ownKeys = [...OWN_WALLETS, ...(process.env.OWN_WALLET_KEYS ?? '').split(/[\s,]+/).filter(Boolean)];
        const mine = withoutWallets(ownKeys, store.latestSnapshot(), store.events(), dailySeries(store.allSnapshots()));
        const series = mine.series;
        if (ownKeys.length > 0) log('Our own test-purchase wallet is left out of the numbers.');
        // Hand-written receipts from test purchases. Only entries marked "publish": true appear on the site.
        // A slip in that file must never stop the daily update, so a file that cannot be read is skipped with a warning.
        let receipts = [];
        try {
          if (existsSync('receipts/receipts.json')) receipts = JSON.parse(readFileSync('receipts/receipts.json', 'utf8'));
          if (!Array.isArray(receipts)) throw new Error('it should be a list, starting with [ and ending with ]');
        } catch (error) {
          receipts = [];
          log(`Warning: receipts/receipts.json could not be read, so no purchases are shown (${error.message}).`);
        }
        // Repeat-check counts, written by hand. A file that cannot be read only hides that table.
        let checks = null;
        try {
          if (existsSync('receipts/checks.json')) checks = JSON.parse(readFileSync('receipts/checks.json', 'utf8'));
        } catch (error) {
          checks = null;
          log(`Warning: receipts/checks.json could not be read, so no repeat checks are shown (${error.message}).`);
        }
        const bad = unusableReceipts(receipts);
        if (bad.length > 0) log(`Warning: ${bad.length} purchase${bad.length === 1 ? '' : 's'} marked to publish ${bad.length === 1 ? 'is' : 'are'} left out because the service name or the date (like 2026-12-09) is missing.`);
        const files = buildSite(computeMetrics(mine.snapshot, mine.events, series), series, { baseUrl: option(args, 'url', ''), receipts, checks, ownExcluded: ownKeys.length > 0, ownWallets: OWN_WALLETS });
        mkdirSync(out, { recursive: true });
        for (const [name, content] of Object.entries(files)) {
          mkdirSync(dirname(join(out, name)), { recursive: true });
          writeFileSync(join(out, name), content);
        }
        if (existsSync('assets')) cpSync('assets', out, { recursive: true });
        log(`Built ${Object.keys(files).length} files in ${out}/ (page, feed, AI guide and one page per subnet). Open ${out}/index.html in a browser to see it.`);
      }
    } else if (command === 'probe') {
      api = await connectImpl(option(args, 'endpoint', ENDPOINTS.finney));
      const snap = await snapshot(api);
      log(jsonSafe({ block: snap.block, enabled: snap.enabled, deposits: snap.deposits.length, spent: snap.spent.length, firstDeposits: snap.deposits.slice(0, 3), firstSpent: snap.spent.slice(0, 3) }));
    } else {
      log('Commands: snapshot | history | report [--json] | page | probe | events');
    }
  } finally {
    store.close();
    if (api) await api.disconnect();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run(process.argv.slice(2)).catch((error) => {
    console.error(`Subnet Ledger could not finish: ${error.message}`);
    process.exitCode = 1;
  });
}
